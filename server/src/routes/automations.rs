use crate::db::{query_all_json, row_to_automation, AUTOMATION_SELECT};
use crate::notifications::dispatch_alert_notifications;
use crate::policy::match_hard_deny;
use crate::services::{append_audit, execute_automation};
use crate::state::{now_iso, short_hex, ApiError, AppState};
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, patch, post},
    Json, Router,
};
use rand::Rng;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/automations", get(list_automations).post(create_automation))
        .route("/api/automations/validate", post(validate_automation))
        .route("/api/automations/:auto_id", patch(update_automation).delete(delete_automation))
        .route("/api/automations/:auto_id/run", post(run_automation_endpoint))
        .route("/api/automations/:auto_id/webhook", post(webhook_automation_endpoint))
}

async fn list_automations(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let sql = format!("{AUTOMATION_SELECT} ORDER BY createdAt DESC");
    let rows = query_all_json(&conn, &sql, row_to_automation)?;
    Ok(Json(Value::Array(rows)))
}

#[derive(Deserialize)]
struct ValidateBody {
    script: String,
}

async fn validate_automation(Json(body): Json<ValidateBody>) -> Json<Value> {
    let denied = match_hard_deny(Some(&body.script));
    Json(json!({
        "safe": denied.is_none(),
        "blockedReason": denied,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AutomationBody {
    name: String,
    #[serde(default)]
    description: String,
    script: String,
    #[serde(default = "def_target")]
    target_server_id: String,
    #[serde(default = "def_trig")]
    trigger_type: String,
    #[serde(default = "def_int")]
    interval_min: i64,
    alert_rule_id: Option<String>,
    log_pattern: Option<String>,
    #[serde(default = "def_cool")]
    cooldown_min: i64,
    #[serde(default)]
    retry_count: i64,
    #[serde(default = "def_true")]
    enabled: bool,
    #[serde(default = "def_true")]
    notify_on_run: bool,
}
fn def_target() -> String { "all".to_string() }
fn def_trig() -> String { "manual".to_string() }
fn def_int() -> i64 { 60 }
fn def_cool() -> i64 { 15 }
fn def_true() -> bool { true }

async fn create_automation(
    State(state): State<AppState>,
    Json(body): Json<AutomationBody>,
) -> Result<Json<Value>, ApiError> {
    if let Some(denied) = match_hard_deny(Some(&body.script)) {
        return Err(ApiError::bad_request(format!(
            "Blocked by Hard-Deny Guardrail: {} / {}",
            denied["en"].as_str().unwrap_or(""),
            denied["id"].as_str().unwrap_or("")
        )));
    }
    let conn = state.conn()?;
    let trig = match body.trigger_type.as_str() {
        "manual" | "schedule" | "alert" | "log" => body.trigger_type.as_str(),
        _ => "manual",
    };
    let id = format!("AUTO-{}", rand::thread_rng().gen_range(100..=9999));
    let name = if body.name.trim().is_empty() { "Custom Script" } else { body.name.trim() };
    let target = if body.target_server_id.trim().is_empty() { "all" } else { body.target_server_id.trim() };
    let alert_rule_id = if trig == "alert" { body.alert_rule_id.as_deref() } else { None };
    let log_pattern = if trig == "log" {
        body.log_pattern.as_deref().map(str::trim).filter(|s| !s.is_empty())
    } else {
        None
    };
    let wh_tok = format!("hv_wh_{}", short_hex(16));

    conn.execute(
        "INSERT INTO automations (id, name, description, script, targetServerId, triggerType, intervalMin, alertRuleId, logPattern, webhookToken, cooldownMin, retryCount, lastRetryAttempt, enabled, notifyOnRun, lastRunAt, lastStatus, lastJobId, runCount, createdAt)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, ?13, ?14, NULL, NULL, NULL, 0, ?15)",
        params![
            id, name, body.description.trim(), body.script.trim(), target, trig,
            body.interval_min.max(1), alert_rule_id, log_pattern, wh_tok,
            body.cooldown_min.max(1), body.retry_count.clamp(0, 3), body.enabled, body.notify_on_run, now_iso()
        ],
    )?;

    append_audit(
        &conn, "admin", "admin", "automation.create", name, Some("ALLOW"),
        json!({
            "id": format!("Membuat script otomatisasi '{name}' ({trig})"),
            "en": format!("Created script automation '{name}' ({trig})")
        }),
        Some("192.168.1.10"),
    );

    let sql = format!("{AUTOMATION_SELECT} WHERE id = ?1");
    let row = conn.query_row(&sql, params![id], row_to_automation)?;
    Ok(Json(row))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AutomationPatchBody {
    name: Option<String>,
    description: Option<String>,
    script: Option<String>,
    target_server_id: Option<String>,
    trigger_type: Option<String>,
    interval_min: Option<i64>,
    alert_rule_id: Option<Option<String>>,
    log_pattern: Option<Option<String>>,
    cooldown_min: Option<i64>,
    retry_count: Option<i64>,
    enabled: Option<bool>,
    notify_on_run: Option<bool>,
}

async fn update_automation(
    State(state): State<AppState>,
    Path(auto_id): Path<String>,
    Json(body): Json<AutomationPatchBody>,
) -> Result<Json<Value>, ApiError> {
    if let Some(ref script) = body.script {
        if let Some(denied) = match_hard_deny(Some(script)) {
            return Err(ApiError::bad_request(format!(
                "Blocked by Hard-Deny Guardrail: {} / {}",
                denied["en"].as_str().unwrap_or(""),
                denied["id"].as_str().unwrap_or("")
            )));
        }
    }
    let conn = state.conn()?;
    let sql = format!("{AUTOMATION_SELECT} WHERE id = ?1");
    let cur = conn
        .query_row(&sql, params![auto_id], row_to_automation)
        .optional()?
        .ok_or_else(|| ApiError::not_found("Automation not found"))?;

    let name = body.name.unwrap_or_else(|| cur["name"].as_str().unwrap_or("").to_string());
    let desc = body.description.unwrap_or_else(|| cur["description"].as_str().unwrap_or("").to_string());
    let script = body.script.unwrap_or_else(|| cur["script"].as_str().unwrap_or("").to_string());
    let target = body.target_server_id.unwrap_or_else(|| cur["targetServerId"].as_str().unwrap_or("all").to_string());
    let trig = body.trigger_type.unwrap_or_else(|| cur["triggerType"].as_str().unwrap_or("manual").to_string());
    let interval_min = body.interval_min.map(|v| v.max(1)).unwrap_or_else(|| cur["intervalMin"].as_i64().unwrap_or(60));
    let alert_rule_id = match body.alert_rule_id {
        Some(v) => v,
        None => cur["alertRuleId"].as_str().map(ToString::to_string),
    };
    let log_pattern = match body.log_pattern {
        Some(opt) => opt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        None => cur["logPattern"].as_str().map(ToString::to_string),
    };
    let cooldown_min = body.cooldown_min.map(|v| v.max(1)).unwrap_or_else(|| cur["cooldownMin"].as_i64().unwrap_or(15));
    let retry_count = body.retry_count.map(|v| v.clamp(0, 3)).unwrap_or_else(|| cur["retryCount"].as_i64().unwrap_or(0));
    let enabled = body.enabled.unwrap_or_else(|| cur["enabled"].as_bool().unwrap_or(true));
    let notify_on_run = body.notify_on_run.unwrap_or_else(|| cur["notifyOnRun"].as_bool().unwrap_or(true));

    conn.execute(
        "UPDATE automations SET name = ?1, description = ?2, script = ?3, targetServerId = ?4, triggerType = ?5, intervalMin = ?6, alertRuleId = ?7, logPattern = ?8, cooldownMin = ?9, retryCount = ?10, enabled = ?11, notifyOnRun = ?12 WHERE id = ?13",
        params![
            name, desc, script, target, trig, interval_min, alert_rule_id, log_pattern,
            cooldown_min, retry_count, enabled, notify_on_run, auto_id
        ],
    )?;

    let updated = conn.query_row(&sql, params![auto_id], row_to_automation)?;
    Ok(Json(updated))
}

async fn delete_automation(
    State(state): State<AppState>,
    Path(auto_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    if let Some(name) = conn
        .query_row("SELECT name FROM automations WHERE id = ?1", params![auto_id], |r| r.get::<_, String>(0))
        .optional()?
    {
        conn.execute("DELETE FROM automations WHERE id = ?1", params![auto_id])?;
        append_audit(
            &conn, "admin", "admin", "automation.delete", &name, None,
            json!({
                "id": format!("Menghapus script otomatisasi '{name}'"),
                "en": format!("Deleted script automation '{name}'")
            }),
            Some("192.168.1.10"),
        );
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct AutomationRunBody {
    server_id: Option<String>,
}

async fn run_automation_endpoint(
    State(state): State<AppState>,
    Path(auto_id): Path<String>,
    body: Option<Json<AutomationRunBody>>,
) -> Result<Json<Value>, ApiError> {
    let ov_sid = body.and_then(|b| b.0.server_id);
    let (res, notes, updated_auto) = {
        let conn = state.conn()?;
        let sql = format!("{AUTOMATION_SELECT} WHERE id = ?1");
        if conn.query_row(&sql, params![auto_id], row_to_automation).optional()?.is_none() {
            return Err(ApiError::not_found("Automation not found"));
        }
        let (res, notes) = execute_automation(&conn, &auto_id, ov_sid.as_deref(), "admin", false);
        let auto = conn.query_row(&sql, params![auto_id], row_to_automation)?;
        (res, notes, auto)
    };
    for note in notes {
        dispatch_alert_notifications(&state, &note.event, &note.title, &note.message, Some(&note.html), &note.severity).await;
    }
    Ok(Json(json!({
        "ok": res["ok"],
        "decision": res["decision"],
        "reason": res.get("reason"),
        "jobs": res.get("jobs").cloned().unwrap_or_else(|| json!([])),
        "status": res.get("status"),
        "automation": updated_auto,
    })))
}

#[derive(Deserialize)]
struct WebhookQuery {
    #[serde(default)]
    token: String,
}

async fn webhook_automation_endpoint(
    State(state): State<AppState>,
    Path(auto_id): Path<String>,
    Query(q): Query<WebhookQuery>,
    headers: HeaderMap,
    body: Option<Json<AutomationRunBody>>,
) -> Result<Json<Value>, ApiError> {
    let ov_sid = body.and_then(|b| b.0.server_id);
    let (res, notes) = {
        let conn = state.conn()?;
        let sql = format!("{AUTOMATION_SELECT} WHERE id = ?1");
        let auto = conn
            .query_row(&sql, params![auto_id], row_to_automation)
            .optional()?
            .ok_or_else(|| ApiError::not_found("Automation not found"))?;
        let hdr_tok = headers.get("x-webhook-token").and_then(|v| v.to_str().ok()).unwrap_or("");
        let provided = if !hdr_tok.trim().is_empty() { hdr_tok.trim() } else { q.token.trim() };
        let expected = auto["webhookToken"].as_str().unwrap_or("").trim();
        if expected.is_empty() || provided.is_empty() || expected != provided {
            return Err(ApiError::unauthorized("Invalid webhook token"));
        }
        if !auto["enabled"].as_bool().unwrap_or(true) {
            return Err(ApiError::forbidden("Automation is disabled"));
        }
        execute_automation(&conn, &auto_id, ov_sid.as_deref(), "webhook", false)
    };
    for note in notes {
        dispatch_alert_notifications(&state, &note.event, &note.title, &note.message, Some(&note.html), &note.severity).await;
    }
    Ok(Json(json!({
        "ok": res["ok"],
        "decision": res["decision"],
        "reason": res.get("reason"),
        "jobs": res.get("jobs").cloned().unwrap_or_else(|| json!([])),
        "status": res.get("status"),
    })))
}
