use crate::db::{row_to_approval, row_to_incident, row_to_report, row_to_server, SERVER_SELECT};
use crate::notifications::{dispatch_alert_notifications, send_telegram_message};
use crate::services::{append_audit, approve_request, execute_recipe, get_server_by_id};
use crate::state::{now_iso, parse_json_str, ApiError, AppState};
use axum::{
    extract::{Path, State},
    routing::{delete, post},
    Json, Router,
};
use chrono::{Duration as ChronoDuration, Utc};
use rand::Rng;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/incidents/simulate", post(simulate_incident))
        .route("/api/incidents/:inc_id/resolve", post(resolve_incident))
        .route("/api/incidents/:inc_id/ignore", post(ignore_incident))
        .route("/api/approvals/:approval_id/approve", post(approve))
        .route("/api/approvals/:approval_id/reject", post(reject))
        .route("/api/recipes/:recipe_id/run", post(run_recipe_endpoint))
        .route("/api/reports/generate", post(generate_report))
        .route("/api/reports/:report_id", delete(delete_report))
        .route("/api/reports/:report_id/send", post(send_report_channels))
        .route("/api/reports/:report_id/send-telegram", post(send_report_telegram))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SimulateIncidentBody {
    server_id: Option<String>,
}

async fn simulate_incident(
    State(state): State<AppState>,
    Json(body): Json<SimulateIncidentBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let target = body
        .server_id
        .as_deref()
        .and_then(|id| get_server_by_id(&conn, id))
        .or_else(|| {
            let sql = format!("{SERVER_SELECT} WHERE status = 'online' LIMIT 1");
            conn.query_row(&sql, [], row_to_server).ok()
        })
        .or_else(|| {
            let sql = format!("{SERVER_SELECT} LIMIT 1");
            conn.query_row(&sql, [], row_to_server).ok()
        })
        .ok_or_else(|| ApiError::not_found("No server"))?;

    let sid = target["id"].as_str().unwrap_or("");
    let sname = target["name"].as_str().unwrap_or(sid);
    let ts = now_iso();
    let mut rng = rand::thread_rng();
    let inc_id = format!("INC-{}", rng.gen_range(1050..=1999));

    let title = json!({ "id": format!("Lonjakan CPU mendadak di {sname}"), "en": format!("Sudden CPU spike on {sname}") });
    let ai_summary = json!({
        "id": format!("AI mendeteksi beban CPU 94% pada {sname}. Worker aplikasi memakai resource berlebih dan perlu restart graceful."),
        "en": format!("AI detected 94% CPU load on {sname}. Application worker is consuming excessive resources and needs a graceful restart.")
    });
    let root_cause = json!({ "id": "Lonjakan request serentak / worker hang.", "en": "Concurrent request spike / hung worker." });
    let timeline = json!([
        {"at": ts, "type": "alert", "message": {"id": "Alert HighCPU menyala (94%)", "en": "HighCPU alert fired (94%)"}},
        {"at": ts, "type": "ai", "message": {"id": "AI selesai menginvestigasi & menyiapkan usulan mitigasi", "en": "AI finished investigation & prepared mitigation proposal"}}
    ]);

    conn.execute(
        "INSERT INTO incidents (id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline)
         VALUES (?1, ?2, ?3, 'critical', 'waiting_approval', 'cpu', 94, ?4, NULL, ?5, ?6, ?7)",
        params![inc_id, sid, title.to_string(), ts, ai_summary.to_string(), root_cause.to_string(), timeline.to_string()],
    )?;

    let svc_name = target["services"]
        .as_array()
        .and_then(|a| a.first())
        .and_then(|s| s["name"].as_str())
        .unwrap_or("nginx");
    let apr_id = format!("APR-{}", rng.gen_range(310..=999));
    let reason = json!({
        "id": format!("Mitigasi insiden {inc_id}: restart {svc_name} di {sname}."),
        "en": format!("Mitigate incident {inc_id}: restart {svc_name} on {sname}.")
    });
    let plan = json!([
        {"id": format!("Cek proses {svc_name}"), "en": format!("Check {svc_name}")},
        {"id": format!("Restart {svc_name}"), "en": format!("Restart {svc_name}")}
    ]);
    conn.execute(
        "INSERT INTO approvals (id, serverId, incidentId, tool, params, risk, reason, plan, preview, rollback, requestedAt, requestedBy, status, decidedAt)
         VALUES (?1, ?2, ?3, 'restart_service', ?4, 'low', ?5, ?6, ?7, NULL, ?8, 'ai', 'pending', NULL)",
        params![
            apr_id, sid, inc_id, json!({"service": svc_name}).to_string(),
            reason.to_string(), plan.to_string(), format!("systemctl restart {svc_name}"), ts
        ],
    )?;

    let mut m = target["metrics"].as_object().cloned().unwrap_or_default();
    m.insert("cpu".to_string(), json!(94));
    m.insert("load1".to_string(), json!(4.9));
    conn.execute(
        "UPDATE servers SET status = 'warning', metrics = ?1 WHERE id = ?2",
        params![Value::Object(m).to_string(), sid],
    )?;

    append_audit(
        &conn, "system", "alert-engine", "incident.open", sname, None,
        json!({"id": format!("{inc_id} simulasi HighCPU 94%"), "en": format!("{inc_id} simulated HighCPU 94%")}),
        None,
    );

    let inc = conn.query_row(
        "SELECT id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline FROM incidents WHERE id = ?1",
        params![inc_id],
        row_to_incident,
    )?;
    Ok(Json(inc))
}

async fn resolve_incident(
    State(state): State<AppState>,
    Path(inc_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let inc = conn
        .query_row(
            "SELECT id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline FROM incidents WHERE id = ?1",
            params![inc_id],
            row_to_incident,
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found("Incident not found"))?;
    let ts = now_iso();
    let mut tl = inc["timeline"].as_array().cloned().unwrap_or_default();
    tl.push(json!({"at": ts, "type": "resolved", "message": {"id": "Ditandai selesai oleh admin", "en": "Marked resolved by admin"}}));
    conn.execute(
        "UPDATE incidents SET status = 'resolved', resolvedAt = ?1, timeline = ?2 WHERE id = ?3",
        params![ts, Value::Array(tl).to_string(), inc_id],
    )?;
    let updated = conn.query_row(
        "SELECT id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline FROM incidents WHERE id = ?1",
        params![inc_id],
        row_to_incident,
    )?;
    Ok(Json(updated))
}

async fn ignore_incident(
    State(state): State<AppState>,
    Path(inc_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let inc = conn
        .query_row(
            "SELECT id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline FROM incidents WHERE id = ?1",
            params![inc_id],
            row_to_incident,
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found("Incident not found"))?;
    let ts = now_iso();
    let mut tl = inc["timeline"].as_array().cloned().unwrap_or_default();
    tl.push(json!({"at": ts, "type": "note", "message": {"id": "Diabaikan oleh admin", "en": "Ignored by admin"}}));
    conn.execute(
        "UPDATE incidents SET status = 'ignored', timeline = ?1 WHERE id = ?2",
        params![Value::Array(tl).to_string(), inc_id],
    )?;
    let updated = conn.query_row(
        "SELECT id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline FROM incidents WHERE id = ?1",
        params![inc_id],
        row_to_incident,
    )?;
    Ok(Json(updated))
}

async fn approve(
    State(state): State<AppState>,
    Path(approval_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let job = approve_request(&conn, &approval_id)
        .ok_or_else(|| ApiError::not_found("Pending approval not found"))?;
    Ok(Json(job))
}

async fn reject(
    State(state): State<AppState>,
    Path(approval_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let apr = conn
        .query_row(
            "SELECT id, serverId, incidentId, tool, params, risk, reason, plan, preview, rollback, requestedAt, requestedBy, status, decidedAt FROM approvals WHERE id = ?1",
            params![approval_id],
            row_to_approval,
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found("Pending approval not found"))?;
    if apr["status"].as_str() != Some("pending") {
        return Err(ApiError::not_found("Pending approval not found"));
    }
    let sid = apr["serverId"].as_str().unwrap_or("");
    let tool = apr["tool"].as_str().unwrap_or("");
    let srv = get_server_by_id(&conn, sid);
    let target = srv.as_ref().and_then(|s| s["name"].as_str()).unwrap_or(sid);

    conn.execute(
        "UPDATE approvals SET status = 'rejected', decidedAt = ?1 WHERE id = ?2",
        params![now_iso(), approval_id],
    )?;
    append_audit(
        &conn, "admin", "admin", "approval.reject", target, Some("DENY"),
        json!({"id": format!("{approval_id} ({tool}) ditolak admin"), "en": format!("{approval_id} ({tool}) rejected by admin")}),
        Some("192.168.1.10"),
    );

    let updated = conn.query_row(
        "SELECT id, serverId, incidentId, tool, params, risk, reason, plan, preview, rollback, requestedAt, requestedBy, status, decidedAt FROM approvals WHERE id = ?1",
        params![approval_id],
        row_to_approval,
    )?;
    Ok(Json(updated))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunRecipeBody {
    server_id: String,
    #[serde(default)]
    params: Value,
    #[serde(default = "def_admin")]
    triggered_by: String,
}
fn def_admin() -> String { "admin".to_string() }

async fn run_recipe_endpoint(
    State(state): State<AppState>,
    Path(recipe_id): Path<String>,
    Json(body): Json<RunRecipeBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let params_val = if body.params.is_null() { json!({}) } else { body.params };
    Ok(Json(execute_recipe(&conn, &recipe_id, &body.server_id, &params_val, &body.triggered_by)))
}

#[derive(Deserialize)]
struct GenerateReportBody {
    #[serde(rename = "type", default = "def_daily")]
    rtype: String,
}
fn def_daily() -> String { "daily".to_string() }

async fn generate_report(
    State(state): State<AppState>,
    Json(body): Json<GenerateReportBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let servers = crate::db::query_all_json(&conn, SERVER_SELECT, row_to_server)?;
    let incidents = crate::db::query_all_json(
        &conn,
        "SELECT id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline FROM incidents",
        row_to_incident,
    )?;
    let pending_apr: i64 = conn.query_row(
        "SELECT COUNT(*) FROM approvals WHERE status = 'pending'",
        [],
        |r| r.get(0),
    )?;

    let online_srvs: Vec<&Value> = servers
        .iter()
        .filter(|s| s["status"].as_str() != Some("offline"))
        .collect();
    let denom = online_srvs.len().max(1) as f64;
    let avg_cpu = (online_srvs
        .iter()
        .map(|s| s["metrics"]["cpu"].as_f64().unwrap_or(0.0))
        .sum::<f64>()
        / denom)
        .round() as i64;
    let avg_ram = (online_srvs
        .iter()
        .map(|s| s["metrics"]["ram"].as_f64().unwrap_or(0.0))
        .sum::<f64>()
        / denom)
        .round() as i64;
    let open_inc = incidents
        .iter()
        .filter(|i| !matches!(i["status"].as_str(), Some("resolved" | "ignored")))
        .count();

    let ts = now_iso();
    let days = if body.rtype == "daily" { 1 } else { 7 };
    let period_start = (Utc::now() - ChronoDuration::days(days)).to_rfc3339();
    let rpt_id = format!("RPT-{}", rand::thread_rng().gen_range(320..=999));

    let title = json!({
        "id": format!("Laporan {} (Dibuat Langsung)", if body.rtype == "daily" { "Harian" } else { "Mingguan" }),
        "en": format!("{} Report (Generated Now)", if body.rtype == "daily" { "Daily" } else { "Weekly" }),
    });
    let summary = json!({
        "id": format!("{}/{} server online, {open_inc} insiden aktif, rata-rata CPU {avg_cpu}% & RAM {avg_ram}%.", online_srvs.len(), servers.len()),
        "en": format!("{}/{} servers online, {open_inc} open incidents, avg CPU {avg_cpu}% & RAM {avg_ram}%.", online_srvs.len(), servers.len()),
    });
    let highlights = json!([
        {"label": {"id": "Server Online", "en": "Online Servers"}, "value": format!("{}/{}", online_srvs.len(), servers.len()), "trend": "flat"},
        {"label": {"id": "CPU Rata-rata", "en": "Avg CPU"}, "value": format!("{avg_cpu}%"), "trend": "flat"},
        {"label": {"id": "RAM Rata-rata", "en": "Avg RAM"}, "value": format!("{avg_ram}%"), "trend": "flat"},
        {"label": {"id": "Insiden Aktif", "en": "Open Incidents"}, "value": open_inc.to_string(), "trend": if open_inc > 0 { "up" } else { "down" }},
    ]);
    let content = json!({
        "id": format!("## Ringkasan Fleet Saat Ini\n- **Total Server:** {} ({} online)\n- **Rata-rata CPU:** {avg_cpu}% | **Rata-rata RAM:** {avg_ram}%\n- **Insiden Aktif:** {open_inc} | **Approval Menunggu:** {pending_apr}", servers.len(), online_srvs.len()),
        "en": format!("## Current Fleet Summary\n- **Total Servers:** {} ({} online)\n- **Average CPU:** {avg_cpu}% | **Average RAM:** {avg_ram}%\n- **Open Incidents:** {open_inc} | **Pending Approvals:** {pending_apr}", servers.len(), online_srvs.len()),
    });

    conn.execute(
        "INSERT INTO reports (id, type, title, periodStart, periodEnd, createdAt, summary, highlights, content)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            rpt_id, body.rtype, title.to_string(), period_start, ts, ts,
            summary.to_string(), highlights.to_string(), content.to_string()
        ],
    )?;

    let rpt = conn.query_row(
        "SELECT id, type, title, periodStart, periodEnd, createdAt, summary, highlights, content FROM reports WHERE id = ?1",
        params![rpt_id],
        row_to_report,
    )?;
    Ok(Json(rpt))
}

async fn delete_report(
    State(state): State<AppState>,
    Path(report_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let deleted = conn.execute("DELETE FROM reports WHERE id = ?1", params![report_id])?;
    if deleted > 0 {
        append_audit(
            &conn,
            "admin",
            "admin",
            "report.delete",
            &report_id,
            None,
            json!({
                "id": format!("Laporan {report_id} dihapus"),
                "en": format!("Report {report_id} deleted")
            }),
            Some("192.168.1.10"),
        );
    }
    Ok(Json(json!({ "ok": true })))
}

async fn send_report_channels(
    State(state): State<AppState>,
    Path(report_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let (title, summary) = {
        let conn = state.conn()?;
        let row: Option<(Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT title, summary FROM reports WHERE id = ?1",
                params![report_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((t_raw, s_raw)) = row else {
            return Err(ApiError::not_found("Report not found"));
        };
        let t_val = parse_json_str(t_raw, json!({}));
        let s_val = parse_json_str(s_raw, json!({}));
        (
            t_val["id"].as_str().unwrap_or(&report_id).to_string(),
            s_val["id"].as_str().unwrap_or("").to_string(),
        )
    };
    let html = format!("📊 <b>{title}</b>\n{summary}");
    let results = dispatch_alert_notifications(&state, "report", &title, &summary, Some(&html), "info").await;
    let any_ok = results.values().any(|v| v["ok"].as_bool().unwrap_or(false));
    Ok(Json(json!({ "ok": any_ok, "results": results })))
}

async fn send_report_telegram(
    State(state): State<AppState>,
    Path(report_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let (title, summary) = {
        let conn = state.conn()?;
        let row: Option<(Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT title, summary FROM reports WHERE id = ?1",
                params![report_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((t_raw, s_raw)) = row else {
            return Err(ApiError::not_found("Report not found"));
        };
        let t_val = parse_json_str(t_raw, json!({}));
        let s_val = parse_json_str(s_raw, json!({}));
        (
            t_val["id"].as_str().unwrap_or(&report_id).to_string(),
            s_val["id"].as_str().unwrap_or("").to_string(),
        )
    };
    let (ok, msg) = send_telegram_message(&state, &format!("📊 <b>{title}</b>\n{summary}")).await;
    if let Ok(conn) = state.conn() {
        append_audit(
            &conn, "admin", "admin", "report.send_telegram", &report_id, None,
            json!({
                "id": format!("Laporan {report_id} dikirim ke Telegram ({msg})"),
                "en": format!("Report {report_id} sent to Telegram ({msg})")
            }),
            Some("192.168.1.10"),
        );
    }
    Ok(Json(json!({ "ok": ok, "detail": msg })))
}
