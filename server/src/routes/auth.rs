use crate::db::{
    query_all_json, row_to_alert_rule, row_to_alert_state, row_to_approval, row_to_audit,
    row_to_automation, row_to_channel, row_to_chat_session, row_to_incident, row_to_job,
    row_to_policy, row_to_provider_public, row_to_recipe, row_to_report, row_to_server,
    row_to_silence, row_to_uptime, AUTOMATION_SELECT, PROVIDER_SELECT, SERVER_SELECT,
};
use crate::observability::compute_server_forecast;
use crate::security::{create_auth_token, hash_password, verify_password};
use crate::services::{append_audit, get_metric_series};
use crate::state::{ApiError, AppState};
use axum::{
    extract::{Extension, State},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Clone, Debug)]
pub struct AuthUser {
    pub username: String,
    pub role: String,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/auth/login", post(login_endpoint))
        .route("/api/auth/me", get(auth_me))
        .route("/api/auth/change-password", post(change_password_endpoint))
        .route("/api/bootstrap", get(bootstrap))
}

async fn health() -> Json<Value> {
    Json(json!({
        "status": "ok",
        "service": "hyperview-server",
        "version": "0.2.0"
    }))
}

#[derive(Deserialize)]
struct LoginBody {
    username: String,
    password: String,
}

async fn login_endpoint(
    State(state): State<AppState>,
    Json(body): Json<LoginBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let uname = body.username.trim().to_string();
    let row: Option<(String, String, String, String)> = conn
        .query_row(
            "SELECT username, email, role, passwordHash FROM users WHERE username = ?1 LIMIT 1",
            params![uname],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;

    let Some((username, email, role, hash)) = row else {
        return Err(ApiError::unauthorized("Invalid username or password"));
    };
    if !verify_password(&body.password, &hash) {
        return Err(ApiError::unauthorized("Invalid username or password"));
    }

    let token = create_auth_token(&username, &role, 7 * 86400);
    append_audit(
        &conn,
        "admin",
        &username,
        "auth.login",
        &username,
        Some("ALLOW"),
        json!({
            "id": format!("Admin {username} masuk ke dashboard"),
            "en": format!("Admin {username} signed in")
        }),
        Some("192.168.1.10"),
    );

    Ok(Json(json!({
        "token": token,
        "user": { "username": username, "email": email, "role": role }
    })))
}

async fn auth_me(
    State(state): State<AppState>,
    Extension(user): Extension<AuthUser>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let row: Option<(String, String, String)> = conn
        .query_row(
            "SELECT username, email, role FROM users WHERE username = ?1 LIMIT 1",
            params![user.username],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((username, email, role)) = row else {
        return Err(ApiError::unauthorized("User not found"));
    };
    Ok(Json(json!({ "username": username, "email": email, "role": role })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangePasswordBody {
    current_password: String,
    new_password: String,
}

async fn change_password_endpoint(
    State(state): State<AppState>,
    Extension(user): Extension<AuthUser>,
    Json(body): Json<ChangePasswordBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let hash: Option<String> = conn
        .query_row(
            "SELECT passwordHash FROM users WHERE username = ?1 LIMIT 1",
            params![user.username],
            |r| r.get(0),
        )
        .optional()?;
    let Some(stored_hash) = hash else {
        return Err(ApiError::bad_request("Current password is incorrect"));
    };
    if !verify_password(&body.current_password, &stored_hash) {
        return Err(ApiError::bad_request("Current password is incorrect"));
    }
    if body.new_password.trim().len() < 6 {
        return Err(ApiError::bad_request("New password must be at least 6 characters"));
    }

    let next_hash = hash_password(body.new_password.trim());
    conn.execute(
        "UPDATE users SET passwordHash = ?1 WHERE username = ?2",
        params![next_hash, user.username],
    )?;
    append_audit(
        &conn,
        "admin",
        &user.username,
        "auth.password_change",
        &user.username,
        Some("ALLOW"),
        json!({
            "id": format!("Password {} diperbarui", user.username),
            "en": format!("Password for {} updated", user.username)
        }),
        Some("192.168.1.10"),
    );
    Ok(Json(json!({ "ok": true })))
}

async fn bootstrap(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let policy = conn
        .query_row(
            "SELECT id, globalMode, envModes, supervisedMatrix, rateLimitPerHour, circuitBreakerFailures, maintenanceWindow, autoSnapshotBeforeHigh, hardDeny, killSwitch FROM policy_settings WHERE id = 'global'",
            [],
            row_to_policy,
        )
        .optional()?;

    let servers = query_all_json(&conn, SERVER_SELECT, row_to_server)?;
    let mut forecasts = serde_json::Map::new();
    let mut fleet_cpu = serde_json::Map::new();
    for s in &servers {
        let sid = s["id"].as_str().unwrap_or("").to_string();
        forecasts.insert(sid.clone(), Value::Array(compute_server_forecast(s)));
        if s["status"].as_str() != Some("offline") {
            fleet_cpu.insert(sid, json!(get_metric_series(Some(&conn), s, "cpu", "1h")));
        }
    }

    let auto_sql = format!("{AUTOMATION_SELECT} ORDER BY createdAt DESC");
    Ok(Json(json!({
        "servers": servers,
        "fleetCpuSeries": fleet_cpu,
        "incidents": query_all_json(&conn, "SELECT id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline FROM incidents ORDER BY startedAt DESC", row_to_incident)?,
        "approvals": query_all_json(&conn, "SELECT id, serverId, incidentId, tool, params, risk, reason, plan, preview, rollback, requestedAt, requestedBy, status, decidedAt FROM approvals ORDER BY requestedAt DESC", row_to_approval)?,
        "jobs": query_all_json(&conn, "SELECT id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log FROM jobs ORDER BY startedAt DESC", row_to_job)?,
        "recipes": query_all_json(&conn, "SELECT id, name, description, category, version, risk, os, params, steps, builtin FROM recipes", row_to_recipe)?,
        "reports": query_all_json(&conn, "SELECT id, type, title, periodStart, periodEnd, createdAt, summary, highlights, content FROM reports ORDER BY createdAt DESC", row_to_report)?,
        "alertRules": query_all_json(&conn, "SELECT id, name, metric, operator, threshold, durationMin, severity, scope, enabled, aiAutoInvestigate FROM alert_rules", row_to_alert_rule)?,
        "alertStates": query_all_json(&conn, "SELECT id, ruleId, serverId, state, pendingSince, firedAt, resolvedAt, lastValue, incidentId, updatedAt FROM alert_states ORDER BY updatedAt DESC", row_to_alert_state)?,
        "alertSilences": query_all_json(&conn, "SELECT id, target, targetLabel, reason, startsAt, endsAt, createdBy FROM alert_silences ORDER BY startsAt DESC", row_to_silence)?,
        "automations": query_all_json(&conn, &auto_sql, row_to_automation)?,
        "uptimeMonitors": query_all_json(&conn, "SELECT id, name, type, target, intervalSec, status, latencyMs, statusCode, sslDaysLeft, sslIssuer, uptimePct, lastChecked, lastError, history FROM uptime_monitors", row_to_uptime)?,
        "forecasts": forecasts,
        "auditLog": query_all_json(&conn, "SELECT id, at, actor, actorName, action, target, decision, detail, ip FROM audit_log ORDER BY at DESC LIMIT 200", row_to_audit)?,
        "aiProviders": query_all_json(&conn, PROVIDER_SELECT, row_to_provider_public)?,
        "notificationChannels": query_all_json(&conn, "SELECT id, type, enabled, available, config, events FROM notification_channels", row_to_channel)?,
        "policy": policy,
        "chatSessions": query_all_json(&conn, "SELECT id, title, createdAt, targetServerId, messages FROM chat_sessions ORDER BY createdAt DESC", row_to_chat_session)?,
    })))
}
