use crate::db::{query_all_json, row_to_server, SERVER_SELECT};
use crate::observability::compute_server_forecast;
use crate::services::{
    append_audit, execute_container_action, execute_quick_command, execute_service_action,
    get_metric_series, get_server_by_id, get_server_logs, get_server_processes,
};
use crate::state::{now_iso, parse_iso, parse_json_str, short_hex, ApiError, AppState};
use chrono::{Duration as ChronoDuration, Utc};
use rand::Rng;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use axum::{
    extract::{Path, Query, State},
    routing::{delete, get, patch, post},
    Json, Router,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/servers/enroll", post(enroll_server))
        .route("/api/servers/tick", post(tick_servers))
        .route("/api/servers/:server_id", delete(delete_server))
        .route("/api/servers/:server_id/mode", patch(set_server_mode))
        .route("/api/servers/:server_id/telemetry", get(server_telemetry))
        .route("/api/servers/:server_id/container", post(container_action))
        .route("/api/servers/:server_id/command", post(quick_command))
        .route("/api/servers/:server_id/service", post(service_action))
}

#[derive(Deserialize)]
struct EnrollServerBody {
    name: String,
    #[serde(default = "def_env")]
    env: String,
    #[serde(default = "def_prov")]
    provider: String,
}
fn def_env() -> String { "lab".to_string() }
fn def_prov() -> String { "virtualbox".to_string() }

async fn enroll_server(
    State(state): State<AppState>,
    Json(body): Json<EnrollServerBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let clean = if body.name.trim().is_empty() { "new-node" } else { body.name.trim() };
    let mut rng = rand::thread_rng();
    let id = format!("srv-{}{}", rng.gen_range(10..=99), short_hex(2));
    let ip = if body.provider == "virtualbox" {
        format!("192.168.56.{}", rng.gen_range(105..=199))
    } else {
        format!("192.168.1.{}", rng.gen_range(40..=140))
    };
    let location = match body.provider.as_str() {
        "virtualbox" => "Laptop · VirtualBox",
        "proxmox" => "Home Lab · Proxmox",
        _ => "Remote VPS",
    };
    let metrics = json!({"cpu": 11, "ram": 34, "disk": 21, "swap": 0, "load1": 0.18, "netIn": 0.7, "netOut": 0.5});
    let tags = json!(["new", body.env]);
    let services = json!([{"name": "ssh", "status": "running", "port": 22}, {"name": "hyperview-agent", "status": "running"}]);
    let ts = now_iso();

    conn.execute(
        "INSERT INTO servers (id, name, hostname, ip, os, provider, env, status, location, agentVersion, uptimeSec, cpuCores, ramTotalGb, diskTotalGb, metrics, tags, lastSeen, modeOverride, services)
         VALUES (?1, ?2, ?3, ?4, 'Ubuntu 24.04 LTS', ?5, ?6, 'online', ?7, '0.2.0-rs', 120, 2, 4, 40, ?8, ?9, ?10, NULL, ?11)",
        params![
            id, clean, format!("{clean}.local"), ip, body.provider, body.env, location,
            metrics.to_string(), tags.to_string(), ts, services.to_string()
        ],
    )?;

    append_audit(
        &conn, "admin", "admin", "agent.enroll", clean, None,
        json!({"id": format!("Agent baru {clean} ({}) terdaftar", body.provider), "en": format!("New agent {clean} ({}) enrolled", body.provider)}),
        Some(&ip),
    );
    let srv = get_server_by_id(&conn, &id).unwrap_or_else(|| json!({"id": id}));
    Ok(Json(srv))
}

async fn tick_servers(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let real_ids: HashSet<String> = {
        let mut st = conn.prepare("SELECT serverId FROM agent_auth WHERE isReal = 1")?;
        let out = st.query_map([], |r| r.get::<_, String>(0))?
            .flatten()
            .collect();
        out
    };
    let servers = query_all_json(&conn, SERVER_SELECT, row_to_server)?;
    let now_dt = Utc::now();

    for srv in servers {
        let sid = srv["id"].as_str().unwrap_or("");
        if real_ids.contains(sid) {
            if let Some(last_dt) = parse_iso(srv["lastSeen"].as_str()) {
                if (now_dt - last_dt).num_seconds() > 8 {
                    let mut m = srv["metrics"].as_object().cloned().unwrap_or_default();
                    for k in ["cpu", "ram", "swap", "load1", "netIn", "netOut"] {
                        m.insert(k.to_string(), json!(0));
                    }
                    let _ = conn.execute(
                        "UPDATE servers SET status = 'offline', uptimeSec = 0, metrics = ?1 WHERE id = ?2",
                        params![Value::Object(m).to_string(), sid],
                    );
                }
            }
            continue;
        }
        if srv["status"].as_str() == Some("offline") {
            continue;
        }
        let mut m = srv["metrics"].as_object().cloned().unwrap_or_default();
        let is_crit = srv["status"].as_str() == Some("critical");
        let (cmin, cmax) = if is_crit { (90.0, 99.0) } else { (4.0, 78.0) };
        let mut rng = rand::thread_rng();
        let cpu = (m.get("cpu").and_then(|v| v.as_f64()).unwrap_or(10.0) + (rng.gen::<f64>() - 0.5) * 4.5).clamp(cmin, cmax).round();
        let ram = (m.get("ram").and_then(|v| v.as_f64()).unwrap_or(30.0) + (rng.gen::<f64>() - 0.5) * 1.8).clamp(15.0, if is_crit { 97.0 } else { 90.0 }).round();
        let load1 = (((m.get("load1").and_then(|v| v.as_f64()).unwrap_or(0.5) + (rng.gen::<f64>() - 0.5) * 0.18).clamp(0.05, 8.5)) * 100.0).round() / 100.0;
        let net_in = (((m.get("netIn").and_then(|v| v.as_f64()).unwrap_or(1.0) + (rng.gen::<f64>() - 0.5) * 1.4).clamp(0.1, 80.0)) * 10.0).round() / 10.0;
        let net_out = (((m.get("netOut").and_then(|v| v.as_f64()).unwrap_or(1.0) + (rng.gen::<f64>() - 0.5) * 2.1).clamp(0.1, 120.0)) * 10.0).round() / 10.0;
        m.insert("cpu".to_string(), json!(cpu));
        m.insert("ram".to_string(), json!(ram));
        m.insert("load1".to_string(), json!(load1));
        m.insert("netIn".to_string(), json!(net_in));
        m.insert("netOut".to_string(), json!(net_out));
        let up = srv["uptimeSec"].as_i64().unwrap_or(0) + 5;
        let _ = conn.execute(
            "UPDATE servers SET metrics = ?1, uptimeSec = ?2, lastSeen = ?3 WHERE id = ?4",
            params![Value::Object(m).to_string(), up, now_iso(), sid],
        );
    }

    let updated = query_all_json(&conn, SERVER_SELECT, row_to_server)?;
    Ok(Json(Value::Array(updated)))
}

async fn delete_server(
    State(state): State<AppState>,
    Path(server_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    if let Some(srv) = get_server_by_id(&conn, &server_id) {
        let sname = srv["name"].as_str().unwrap_or(&server_id).to_string();
        conn.execute("DELETE FROM agent_auth WHERE serverId = ?1", params![server_id])?;
        conn.execute("DELETE FROM metric_samples WHERE serverId = ?1", params![server_id])?;
        conn.execute("DELETE FROM alert_states WHERE serverId = ?1", params![server_id])?;
        conn.execute("DELETE FROM servers WHERE id = ?1", params![server_id])?;
        append_audit(
            &conn, "admin", "admin", "server.delete", &sname, None,
            json!({"id": format!("Server {sname} dihapus"), "en": format!("Server {sname} deleted")}),
            Some("192.168.1.10"),
        );
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct ModeOverrideBody {
    mode: Option<String>,
}

async fn set_server_mode(
    State(state): State<AppState>,
    Path(server_id): Path<String>,
    Json(body): Json<ModeOverrideBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let srv = get_server_by_id(&conn, &server_id).ok_or_else(|| ApiError::not_found("Server not found"))?;
    conn.execute(
        "UPDATE servers SET modeOverride = ?1 WHERE id = ?2",
        params![body.mode, server_id],
    )?;
    let sname = srv["name"].as_str().unwrap_or(&server_id);
    let label = body.mode.as_deref().unwrap_or("Inherit");
    append_audit(
        &conn, "admin", "admin", "policy.server_override", sname, None,
        json!({
            "id": format!("Override mode server {sname} diubah ke {label}"),
            "en": format!("Server {sname} mode override set to {label}")
        }),
        Some("192.168.1.10"),
    );
    Ok(Json(get_server_by_id(&conn, &server_id).unwrap_or(srv)))
}

#[derive(Deserialize)]
struct TelemetryQuery {
    #[serde(default = "def_metric")]
    metric: String,
    #[serde(default = "def_range")]
    range: String,
}
fn def_metric() -> String { "cpu".to_string() }
fn def_range() -> String { "1h".to_string() }

async fn server_telemetry(
    State(state): State<AppState>,
    Path(server_id): Path<String>,
    Query(q): Query<TelemetryQuery>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let srv = get_server_by_id(&conn, &server_id).ok_or_else(|| ApiError::not_found("Server not found"))?;

    let range_sec: i64 = match q.range.as_str() {
        "5m" => 300,
        "15m" => 900,
        "1h" => 3600,
        "6h" => 21600,
        "24h" => 86400,
        "7d" => 604800,
        _ => 3600,
    };
    let cutoff = Utc::now() - ChronoDuration::seconds(range_sec);
    let in_range = |ts_opt: Option<&str>| -> bool {
        parse_iso(ts_opt).map(|dt| dt >= cutoff).unwrap_or(false)
    };

    let mut annotations = Vec::new();
    {
        let mut st = conn.prepare("SELECT id, metric, title, startedAt, resolvedAt FROM incidents WHERE serverId = ?1")?;
        let rows = st.query_map(params![server_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                parse_json_str(r.get::<_, Option<String>>(2)?, json!({})),
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?,
            ))
        })?;
        for (iid, metric, title, started, resolved) in rows.flatten() {
            if in_range(Some(&started)) {
                let detail = title["id"].as_str().or_else(|| title["en"].as_str()).unwrap_or(&metric);
                annotations.push(json!({"at": started, "type": "incident", "label": iid, "detail": detail}));
            }
            if let Some(res_ts) = resolved.as_deref() {
                if in_range(Some(res_ts)) {
                    annotations.push(json!({"at": res_ts, "type": "resolved", "label": format!("{iid} resolved"), "detail": metric}));
                }
            }
        }
    }
    {
        let mut st = conn.prepare("SELECT id, tool, status, triggeredBy, startedAt FROM jobs WHERE serverId = ?1")?;
        let rows = st.query_map(params![server_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?;
        for (jid, tool, status, trig, started) in rows.flatten() {
            if in_range(Some(&started)) {
                let ann_type = if trig == "ai" { "ai_action" } else { "job" };
                annotations.push(json!({"at": started, "type": ann_type, "label": format!("{jid} ({tool})"), "detail": status}));
            }
        }
    }

    let containers: Value = conn
        .query_row(
            "SELECT latestContainers FROM agent_auth WHERE serverId = ?1 AND isReal = 1",
            params![server_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten()
        .map(|raw| parse_json_str(Some(raw), json!([])))
        .unwrap_or_else(|| json!([]));

    Ok(Json(json!({
        "series": get_metric_series(Some(&conn), &srv, &q.metric, &q.range),
        "seriesMap": {
            "cpu": get_metric_series(Some(&conn), &srv, "cpu", &q.range),
            "ram": get_metric_series(Some(&conn), &srv, "ram", &q.range),
            "swap": get_metric_series(Some(&conn), &srv, "swap", &q.range),
            "netIn": get_metric_series(Some(&conn), &srv, "netIn", &q.range),
            "netOut": get_metric_series(Some(&conn), &srv, "netOut", &q.range),
        },
        "processes": get_server_processes(Some(&conn), &srv),
        "containers": containers,
        "logs": get_server_logs(Some(&conn), &srv),
        "annotations": annotations,
        "forecast": compute_server_forecast(&srv),
    })))
}

#[derive(Deserialize)]
struct ContainerActionBody {
    container: String,
    action: String,
}

async fn container_action(
    State(state): State<AppState>,
    Path(server_id): Path<String>,
    Json(body): Json<ContainerActionBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    Ok(Json(execute_container_action(&conn, &server_id, &body.container, &body.action, "admin")))
}

#[derive(Deserialize)]
struct QuickCommandBody {
    command: String,
}

async fn quick_command(
    State(state): State<AppState>,
    Path(server_id): Path<String>,
    Json(body): Json<QuickCommandBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    Ok(Json(execute_quick_command(&conn, &server_id, &body.command, "admin")))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServiceActionBody {
    service: String,
    action: String,
    #[serde(default = "def_trig")]
    triggered_by: String,
}
fn def_trig() -> String { "admin".to_string() }

async fn service_action(
    State(state): State<AppState>,
    Path(server_id): Path<String>,
    Json(body): Json<ServiceActionBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    Ok(Json(execute_service_action(&conn, &server_id, &body.service, &body.action, &body.triggered_by)))
}
