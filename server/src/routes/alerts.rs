use crate::db::{
    query_all_json, row_to_alert_rule, row_to_alert_state, row_to_log, row_to_silence,
    row_to_uptime,
};
use crate::observability::{compute_log_histogram, compute_log_patterns, probe_monitor};
use crate::services::append_audit;
use crate::state::{now_iso, parse_iso, ApiError, AppState};
use axum::{
    extract::{Path, Query, State},
    routing::{delete, get, patch, post},
    Json, Router,
};
use chrono::{Duration as ChronoDuration, Utc};
use rand::Rng;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/alerts", post(create_alert))
        .route("/api/alerts/:rule_id/toggle", patch(toggle_alert))
        .route("/api/alerts/states", get(list_alert_states))
        .route("/api/alerts/:rule_id", delete(delete_alert))
        .route("/api/silences", get(list_silences).post(create_silence))
        .route("/api/silences/:silence_id", delete(delete_silence))
        .route("/api/uptime", get(list_uptime).post(create_uptime))
        .route("/api/uptime/check-all", post(check_all_uptime))
        .route("/api/uptime/:mon_id/check", post(check_one_uptime))
        .route("/api/uptime/:mon_id", delete(delete_uptime))
        .route("/api/logs", get(query_logs))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AlertRuleBody {
    name: String,
    metric: String,
    operator: String,
    threshold: f64,
    duration_min: i64,
    severity: String,
    scope: String,
    #[serde(default = "def_true")]
    enabled: bool,
    #[serde(default = "def_true")]
    ai_auto_investigate: bool,
}
fn def_true() -> bool { true }

async fn create_alert(
    State(state): State<AppState>,
    Json(body): Json<AlertRuleBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let id = format!("AR-{}", rand::thread_rng().gen_range(10..=999));
    conn.execute(
        "INSERT INTO alert_rules (id, name, metric, operator, threshold, durationMin, severity, scope, enabled, aiAutoInvestigate)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            id, body.name, body.metric, body.operator, body.threshold, body.duration_min,
            body.severity, body.scope, body.enabled, body.ai_auto_investigate
        ],
    )?;
    let rule = conn.query_row(
        "SELECT id, name, metric, operator, threshold, durationMin, severity, scope, enabled, aiAutoInvestigate FROM alert_rules WHERE id = ?1",
        params![id],
        row_to_alert_rule,
    )?;
    Ok(Json(rule))
}

#[derive(Deserialize)]
struct ToggleQuery {
    #[serde(default = "def_enabled")]
    field: String,
}
fn def_enabled() -> String { "enabled".to_string() }

async fn toggle_alert(
    State(state): State<AppState>,
    Path(rule_id): Path<String>,
    Query(q): Query<ToggleQuery>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let rule = conn
        .query_row(
            "SELECT id, name, metric, operator, threshold, durationMin, severity, scope, enabled, aiAutoInvestigate FROM alert_rules WHERE id = ?1",
            params![rule_id],
            row_to_alert_rule,
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found("Alert rule not found"))?;

    if q.field == "aiAutoInvestigate" {
        let next = !rule["aiAutoInvestigate"].as_bool().unwrap_or(true);
        conn.execute("UPDATE alert_rules SET aiAutoInvestigate = ?1 WHERE id = ?2", params![next, rule_id])?;
    } else {
        let next = !rule["enabled"].as_bool().unwrap_or(true);
        conn.execute("UPDATE alert_rules SET enabled = ?1 WHERE id = ?2", params![next, rule_id])?;
    }

    let updated = conn.query_row(
        "SELECT id, name, metric, operator, threshold, durationMin, severity, scope, enabled, aiAutoInvestigate FROM alert_rules WHERE id = ?1",
        params![rule_id],
        row_to_alert_rule,
    )?;
    Ok(Json(updated))
}

async fn list_alert_states(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let list = query_all_json(
        &conn,
        "SELECT id, ruleId, serverId, state, pendingSince, firedAt, resolvedAt, lastValue, incidentId, updatedAt FROM alert_states ORDER BY updatedAt DESC",
        row_to_alert_state,
    )?;
    Ok(Json(Value::Array(list)))
}

async fn delete_alert(
    State(state): State<AppState>,
    Path(rule_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    conn.execute("DELETE FROM alert_rules WHERE id = ?1", params![rule_id])?;
    conn.execute("DELETE FROM alert_states WHERE ruleId = ?1", params![rule_id])?;
    conn.execute(
        "UPDATE automations SET alertRuleId = NULL, enabled = CASE WHEN triggerType = 'alert' THEN 0 ELSE enabled END WHERE alertRuleId = ?1",
        params![rule_id],
    )?;
    Ok(Json(json!({ "ok": true })))
}

async fn list_silences(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let list = query_all_json(
        &conn,
        "SELECT id, target, targetLabel, reason, startsAt, endsAt, createdBy FROM alert_silences ORDER BY startsAt DESC",
        row_to_silence,
    )?;
    Ok(Json(Value::Array(list)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SilenceBody {
    target: String,
    target_label: String,
    reason: String,
    #[serde(default = "def_dur")]
    duration_min: i64,
}
fn def_dur() -> i64 { 60 }

async fn create_silence(
    State(state): State<AppState>,
    Json(body): Json<SilenceBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let now = Utc::now();
    let id = format!("SIL-{}", rand::thread_rng().gen_range(10..=999));
    let reason = if body.reason.trim().is_empty() {
        "Maintenance window".to_string()
    } else {
        body.reason.trim().to_string()
    };
    let ends_at = (now + ChronoDuration::minutes(body.duration_min.max(5))).to_rfc3339();
    conn.execute(
        "INSERT INTO alert_silences (id, target, targetLabel, reason, startsAt, endsAt, createdBy) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'admin')",
        params![id, body.target, body.target_label, reason, now.to_rfc3339(), ends_at],
    )?;
    append_audit(
        &conn, "admin", "admin", "alert.silence", &body.target_label, None,
        json!({
            "id": format!("Alert dibungkam {}m pada {}: {reason}", body.duration_min, body.target_label),
            "en": format!("Silenced alerts for {}m on {}: {reason}", body.duration_min, body.target_label)
        }),
        Some("192.168.1.10"),
    );
    let row = conn.query_row(
        "SELECT id, target, targetLabel, reason, startsAt, endsAt, createdBy FROM alert_silences WHERE id = ?1",
        params![id],
        row_to_silence,
    )?;
    Ok(Json(row))
}

async fn delete_silence(
    State(state): State<AppState>,
    Path(silence_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    if let Some(label) = conn
        .query_row("SELECT targetLabel FROM alert_silences WHERE id = ?1", params![silence_id], |r| r.get::<_, String>(0))
        .optional()?
    {
        conn.execute("DELETE FROM alert_silences WHERE id = ?1", params![silence_id])?;
        append_audit(
            &conn, "admin", "admin", "alert.unsilence", &label, None,
            json!({
                "id": format!("Silence {silence_id} ({label}) diakhiri"),
                "en": format!("Silence {silence_id} ({label}) expired/removed")
            }),
            Some("192.168.1.10"),
        );
    }
    Ok(Json(json!({ "ok": true })))
}

async fn list_uptime(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let list = query_all_json(
        &conn,
        "SELECT id, name, type, target, intervalSec, status, latencyMs, statusCode, sslDaysLeft, sslIssuer, uptimePct, lastChecked, lastError, history FROM uptime_monitors",
        row_to_uptime,
    )?;
    Ok(Json(Value::Array(list)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UptimeBody {
    name: String,
    #[serde(rename = "type", default = "def_http")]
    mtype: String,
    target: String,
    #[serde(default = "def_dur")]
    interval_sec: i64,
}
fn def_http() -> String { "http".to_string() }

fn save_monitor(conn: &rusqlite::Connection, mon: &Value) -> Result<(), ApiError> {
    conn.execute(
        "UPDATE uptime_monitors SET status = ?1, latencyMs = ?2, statusCode = ?3, sslDaysLeft = ?4, sslIssuer = ?5, uptimePct = ?6, lastChecked = ?7, lastError = ?8, history = ?9 WHERE id = ?10",
        params![
            mon["status"].as_str().unwrap_or("up"),
            mon["latencyMs"].as_i64().unwrap_or(0),
            mon["statusCode"].as_i64(),
            mon["sslDaysLeft"].as_i64(),
            mon["sslIssuer"].as_str(),
            mon["uptimePct"].as_f64().unwrap_or(100.0),
            mon["lastChecked"].as_str().unwrap_or(""),
            mon["lastError"].as_str(),
            mon["history"].to_string(),
            mon["id"].as_str().unwrap_or(""),
        ],
    )?;
    Ok(())
}

async fn create_uptime(
    State(state): State<AppState>,
    Json(body): Json<UptimeBody>,
) -> Result<Json<Value>, ApiError> {
    let id = format!("MON-{}", rand::thread_rng().gen_range(10..=999));
    let mtype = if body.mtype == "tcp" { "tcp" } else { "http" };
    let target = body.target.trim().to_string();
    let name = if body.name.trim().is_empty() { target.clone() } else { body.name.trim().to_string() };
    let mut mon = json!({
        "id": id,
        "name": name,
        "type": mtype,
        "target": target,
        "intervalSec": body.interval_sec.max(10),
        "status": "up",
        "latencyMs": 0,
        "statusCode": null,
        "sslDaysLeft": null,
        "sslIssuer": null,
        "uptimePct": 100.0,
        "lastChecked": now_iso(),
        "lastError": null,
        "history": [],
    });

    probe_monitor(&state.http, &mut mon).await;

    let conn = state.conn()?;
    conn.execute(
        "INSERT INTO uptime_monitors (id, name, type, target, intervalSec, status, latencyMs, statusCode, sslDaysLeft, sslIssuer, uptimePct, lastChecked, lastError, history)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            id,
            name,
            mtype,
            target,
            mon["intervalSec"].as_i64().unwrap_or(60),
            mon["status"].as_str().unwrap_or("up"),
            mon["latencyMs"].as_i64().unwrap_or(0),
            mon["statusCode"].as_i64(),
            mon["sslDaysLeft"].as_i64(),
            mon["sslIssuer"].as_str(),
            mon["uptimePct"].as_f64().unwrap_or(100.0),
            mon["lastChecked"].as_str().unwrap_or(""),
            mon["lastError"].as_str(),
            mon["history"].to_string(),
        ],
    )?;
    append_audit(
        &conn, "admin", "admin", "uptime.create", &target, None,
        json!({
            "id": format!("Menambahkan monitor uptime {name} ({})", mon["status"].as_str().unwrap_or("up")),
            "en": format!("Added uptime monitor {name} ({})", mon["status"].as_str().unwrap_or("up"))
        }),
        Some("192.168.1.10"),
    );
    Ok(Json(mon))
}

async fn check_all_uptime(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let mut monitors = {
        let conn = state.conn()?;
        query_all_json(
            &conn,
            "SELECT id, name, type, target, intervalSec, status, latencyMs, statusCode, sslDaysLeft, sslIssuer, uptimePct, lastChecked, lastError, history FROM uptime_monitors",
            row_to_uptime,
        )?
    };
    for m in &mut monitors {
        probe_monitor(&state.http, m).await;
    }
    let conn = state.conn()?;
    for m in &monitors {
        save_monitor(&conn, m)?;
    }
    Ok(Json(Value::Array(monitors)))
}

async fn check_one_uptime(
    State(state): State<AppState>,
    Path(mon_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let mut mon = {
        let conn = state.conn()?;
        conn.query_row(
            "SELECT id, name, type, target, intervalSec, status, latencyMs, statusCode, sslDaysLeft, sslIssuer, uptimePct, lastChecked, lastError, history FROM uptime_monitors WHERE id = ?1",
            params![mon_id],
            row_to_uptime,
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found("Monitor not found"))?
    };
    probe_monitor(&state.http, &mut mon).await;
    let conn = state.conn()?;
    save_monitor(&conn, &mon)?;
    Ok(Json(mon))
}

async fn delete_uptime(
    State(state): State<AppState>,
    Path(mon_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    conn.execute("DELETE FROM uptime_monitors WHERE id = ?1", params![mon_id])?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LogsQuery {
    #[serde(default)]
    server_id: String,
    #[serde(default)]
    level: String,
    #[serde(default)]
    service: String,
    #[serde(default)]
    q: String,
    #[serde(default = "def_all")]
    range: String,
    #[serde(default = "def_limit")]
    limit: usize,
}
fn def_all() -> String { "all".to_string() }
fn def_limit() -> usize { 250 }

async fn query_logs(
    State(state): State<AppState>,
    Query(q): Query<LogsQuery>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let all_entries = query_all_json(
        &conn,
        "SELECT id, ts, serverId, serverName, service, level, message FROM log_entries ORDER BY ts DESC",
        row_to_log,
    )?;

    let mut services_set = BTreeSet::new();
    for e in &all_entries {
        if let Some(s) = e["service"].as_str() {
            services_set.insert(s.to_string());
        }
    }
    let services: Vec<String> = services_set.into_iter().collect();

    let range_sec: Option<i64> = match q.range.as_str() {
        "15m" => Some(900),
        "1h" => Some(3600),
        "6h" => Some(21600),
        "24h" => Some(86400),
        _ => None,
    };
    let cutoff_dt = range_sec.map(|s| Utc::now() - ChronoDuration::seconds(s));

    let mut q_level = String::new();
    let mut q_service = String::new();
    let mut free_terms = Vec::new();
    for tok in q.q.split_whitespace() {
        let low = tok.to_lowercase();
        if let Some(rest) = low.strip_prefix("level:").filter(|s| !s.is_empty()) {
            q_level = rest.to_string();
        } else if let Some(rest) = low.strip_prefix("service:").filter(|s| !s.is_empty()) {
            q_service = rest.to_string();
        } else {
            free_terms.push(low);
        }
    }

    let eff_level = if !q.level.trim().is_empty() {
        q.level.trim().to_lowercase()
    } else {
        q_level
    };
    let eff_service = if !q.service.trim().is_empty() {
        q.service.trim().to_lowercase()
    } else {
        q_service
    };

    let mut filtered = Vec::new();
    for e in all_entries {
        if let Some(cut) = cutoff_dt {
            if let Some(edt) = parse_iso(e["ts"].as_str()) {
                if edt < cut {
                    continue;
                }
            }
        }
        if !q.server_id.is_empty() && e["serverId"].as_str() != Some(q.server_id.as_str()) {
            continue;
        }
        if !eff_level.is_empty() && e["level"].as_str().unwrap_or("").to_lowercase() != eff_level {
            continue;
        }
        if !eff_service.is_empty() && !e["service"].as_str().unwrap_or("").to_lowercase().contains(&eff_service) {
            continue;
        }
        if !free_terms.is_empty() {
            let hay = format!(
                "{} {} {}",
                e["message"].as_str().unwrap_or(""),
                e["service"].as_str().unwrap_or(""),
                e["serverName"].as_str().unwrap_or(""),
            )
            .to_lowercase();
            if !free_terms.iter().all(|term| hay.contains(term)) {
                continue;
            }
        }
        filtered.push(e);
    }

    let cap = q.limit.clamp(1, 1000);
    let capped: Vec<Value> = filtered.iter().take(cap).cloned().collect();
    let histogram = compute_log_histogram(&filtered, 20, &q.range);
    let patterns = compute_log_patterns(&filtered);

    Ok(Json(json!({
        "entries": capped,
        "histogram": histogram,
        "patterns": patterns,
        "services": services,
    })))
}
