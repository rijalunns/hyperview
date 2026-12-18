use crate::db::{row_to_approval, row_to_incident, row_to_report, row_to_server, SERVER_SELECT};
use crate::notifications::{dispatch_alert_notifications, send_telegram_message};
use crate::services::{append_audit, approve_request, execute_recipe, get_server_by_id};
use crate::state::{now_iso, parse_json_str, ApiError, AppState};
use axum::{
    extract::{Path, State},
    routing::{delete, post},
    Json, Router,
};
use chrono::{Datelike, Duration as ChronoDuration, Utc};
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

fn format_date_id(dt: &chrono::DateTime<Utc>) -> String {
    const MONTHS_ID: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
    ];
    let m = MONTHS_ID
        .get(dt.month0() as usize)
        .copied()
        .unwrap_or("Jan");
    format!("{} {m} {}", dt.day(), dt.year())
}

fn format_date_en(dt: &chrono::DateTime<Utc>) -> String {
    const MONTHS_EN: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let m = MONTHS_EN
        .get(dt.month0() as usize)
        .copied()
        .unwrap_or("Jan");
    format!("{m} {}, {}", dt.day(), dt.year())
}

fn escape_md_cell(s: &str) -> String {
    s.replace('|', "\\|")
        .replace('\n', " ")
        .replace('\r', " ")
        .trim()
        .to_string()
}

struct UptimeRow {
    name: String,
    rtype: String,
    status: String,
    latency_ms: i64,
    ssl_days_left: Option<i64>,
    uptime_pct: f64,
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

    let mut jobs_total: i64 = 0;
    let mut jobs_success: i64 = 0;
    let mut jobs_failed: i64 = 0;
    {
        let mut stmt = conn.prepare("SELECT COALESCE(status, '') FROM jobs")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for st in rows.flatten() {
            jobs_total += 1;
            match st.as_str() {
                "success" => jobs_success += 1,
                "failed" => jobs_failed += 1,
                _ => {}
            }
        }
    }

    let mut uptime_rows: Vec<UptimeRow> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT COALESCE(name,''), COALESCE(type,'http'), COALESCE(status,'up'),
                    COALESCE(latencyMs,0), sslDaysLeft, COALESCE(uptimePct,100.0)
             FROM uptime_monitors ORDER BY name",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(UptimeRow {
                name: r.get(0)?,
                rtype: r.get(1)?,
                status: r.get(2)?,
                latency_ms: r.get(3)?,
                ssl_days_left: r.get(4)?,
                uptime_pct: r.get(5)?,
            })
        })?;
        for row in rows.flatten() {
            uptime_rows.push(row);
        }
    }

    let log_errors: i64 = conn.query_row(
        "SELECT COUNT(*) FROM log_entries WHERE lower(COALESCE(level,'')) IN ('error', 'fatal', 'critical')",
        [],
        |r| r.get(0),
    )?;
    let log_warns: i64 = conn.query_row(
        "SELECT COUNT(*) FROM log_entries WHERE lower(COALESCE(level,'')) IN ('warn', 'warning')",
        [],
        |r| r.get(0),
    )?;

    let total_srvs = servers.len();
    let online_srvs: Vec<&Value> = servers
        .iter()
        .filter(|s| s["status"].as_str() != Some("offline"))
        .collect();
    let online_cnt = servers
        .iter()
        .filter(|s| s["status"].as_str() == Some("online"))
        .count();
    let warning_cnt = servers
        .iter()
        .filter(|s| s["status"].as_str() == Some("warning"))
        .count();
    let critical_cnt = servers
        .iter()
        .filter(|s| s["status"].as_str() == Some("critical"))
        .count();
    let offline_cnt = servers
        .iter()
        .filter(|s| s["status"].as_str() == Some("offline"))
        .count();

    let denom_online = online_srvs.len().max(1) as f64;
    let avg_cpu = if online_srvs.is_empty() {
        0
    } else {
        (online_srvs
            .iter()
            .map(|s| s["metrics"]["cpu"].as_f64().unwrap_or(0.0))
            .sum::<f64>()
            / denom_online)
            .round() as i64
    };
    let avg_ram = if online_srvs.is_empty() {
        0
    } else {
        (online_srvs
            .iter()
            .map(|s| s["metrics"]["ram"].as_f64().unwrap_or(0.0))
            .sum::<f64>()
            / denom_online)
            .round() as i64
    };
    let avg_disk = if servers.is_empty() {
        0
    } else {
        (servers
            .iter()
            .map(|s| s["metrics"]["disk"].as_f64().unwrap_or(0.0))
            .sum::<f64>()
            / (servers.len() as f64))
            .round() as i64
    };

    let open_incidents: Vec<&Value> = incidents
        .iter()
        .filter(|i| !matches!(i["status"].as_str(), Some("resolved" | "ignored")))
        .collect();
    let open_inc = open_incidents.len();

    let now = Utc::now();
    let ts = now_iso();
    let days = if body.rtype == "daily" { 1 } else { 7 };
    let period_start = (now - ChronoDuration::days(days)).to_rfc3339();
    let rpt_id = format!("RPT-{}", rand::thread_rng().gen_range(320..=999));

    let date_id = format_date_id(&now);
    let date_en = format_date_en(&now);
    let title = json!({
        "id": format!("Laporan {} — {date_id}", if body.rtype == "daily" { "Harian" } else { "Mingguan" }),
        "en": format!("{} Report — {date_en}", if body.rtype == "daily" { "Daily" } else { "Weekly" }),
    });
    let summary = json!({
        "id": format!("{}/{} server aktif, {open_inc} insiden berjalan, rata-rata CPU {avg_cpu}% & RAM {avg_ram}% (Disk {avg_disk}%).", online_srvs.len(), total_srvs),
        "en": format!("{}/{} servers active, {open_inc} open incidents, avg CPU {avg_cpu}% & RAM {avg_ram}% (Disk {avg_disk}%).", online_srvs.len(), total_srvs),
    });
    let highlights = json!([
        {"label": {"id": "Server Online", "en": "Online Servers"}, "value": format!("{}/{}", online_srvs.len(), total_srvs), "trend": "flat"},
        {"label": {"id": "CPU Rata-rata", "en": "Avg CPU"}, "value": format!("{avg_cpu}%"), "trend": if avg_cpu >= 80 { "up" } else { "flat" }},
        {"label": {"id": "RAM Rata-rata", "en": "Avg RAM"}, "value": format!("{avg_ram}%"), "trend": if avg_ram >= 85 { "up" } else { "flat" }},
        {"label": {"id": "Insiden Aktif", "en": "Open Incidents"}, "value": open_inc.to_string(), "trend": if open_inc > 0 { "up" } else { "down" }},
    ]);

    let (srv_table_id, srv_table_en) = if servers.is_empty() {
        (
            "_Belum ada server yang terdaftar._".to_string(),
            "_No servers registered yet._".to_string(),
        )
    } else {
        let mut rows_id = vec![
            "| Server | Env | Status | CPU | RAM | Disk | Agent |".to_string(),
            "| --- | --- | --- | ---: | ---: | ---: | --- |".to_string(),
        ];
        let mut rows_en = rows_id.clone();
        for s in &servers {
            let name = escape_md_cell(s["name"].as_str().unwrap_or("-"));
            let env_s = escape_md_cell(s["env"].as_str().unwrap_or("-"));
            let st_raw = s["status"].as_str().unwrap_or("offline");
            let cpu = s["metrics"]["cpu"].as_f64().unwrap_or(0.0);
            let ram = s["metrics"]["ram"].as_f64().unwrap_or(0.0);
            let disk = s["metrics"]["disk"].as_f64().unwrap_or(0.0);
            let ver = escape_md_cell(s["agentVersion"].as_str().unwrap_or("-"));
            let (cpu_str, ram_str) = if st_raw == "offline" {
                ("—".to_string(), "—".to_string())
            } else {
                (format!("{cpu:.1}%"), format!("{ram:.1}%"))
            };
            let st_id = match st_raw {
                "online" => "Online",
                "warning" => "Warning",
                "critical" => "Kritis",
                _ => "Offline",
            };
            let st_en = match st_raw {
                "online" => "Online",
                "warning" => "Warning",
                "critical" => "Critical",
                _ => "Offline",
            };
            rows_id.push(format!("| **{name}** | `{env_s}` | {st_id} | {cpu_str} | {ram_str} | {disk:.1}% | `{ver}` |"));
            rows_en.push(format!("| **{name}** | `{env_s}` | {st_en} | {cpu_str} | {ram_str} | {disk:.1}% | `{ver}` |"));
        }
        (rows_id.join("\n"), rows_en.join("\n"))
    };

    let mut srv_name_map = std::collections::HashMap::new();
    for s in &servers {
        if let (Some(id), Some(name)) = (s["id"].as_str(), s["name"].as_str()) {
            srv_name_map.insert(id.to_string(), name.to_string());
        }
    }
    let (inc_block_id, inc_block_en) = if open_incidents.is_empty() {
        (
            format!("- Tidak ada insiden aktif saat ini.\n- **Antrean Persetujuan AI:** {pending_apr} menunggu ditinjau."),
            format!("- No active incidents at this time.\n- **AI Approval Queue:** {pending_apr} pending review."),
        )
    } else {
        let mut r_id = vec![
            "| ID | Server | Severity | Status | Metrik |".to_string(),
            "| --- | --- | --- | --- | --- |".to_string(),
        ];
        let mut r_en = vec![
            "| ID | Server | Severity | Status | Metric |".to_string(),
            "| --- | --- | --- | --- | --- |".to_string(),
        ];
        for inc in &open_incidents {
            let iid = escape_md_cell(inc["id"].as_str().unwrap_or("-"));
            let sid = inc["serverId"].as_str().unwrap_or("-");
            let sname = escape_md_cell(srv_name_map.get(sid).map(|s| s.as_str()).unwrap_or(sid));
            let sev = escape_md_cell(inc["severity"].as_str().unwrap_or("-"));
            let st = escape_md_cell(inc["status"].as_str().unwrap_or("-"));
            let metric = escape_md_cell(inc["metric"].as_str().unwrap_or("-"));
            let val = inc["value"].as_f64().unwrap_or(0.0);
            let line = format!("| `{iid}` | {sname} | {sev} | {st} | {metric} ({val:.1}) |");
            r_id.push(line.clone());
            r_en.push(line);
        }
        (
            format!("{}\n\n- **Antrean Persetujuan AI:** {pending_apr} menunggu ditinjau.", r_id.join("\n")),
            format!("{}\n\n- **AI Approval Queue:** {pending_apr} pending review.", r_en.join("\n")),
        )
    };

    let uptime_up_cnt = uptime_rows.iter().filter(|u| u.status == "up").count();
    let (up_block_id, up_block_en) = if uptime_rows.is_empty() {
        (
            "_Belum ada monitor Uptime / SSL yang dikonfigurasi._".to_string(),
            "_No Uptime / SSL monitors configured yet._".to_string(),
        )
    } else {
        let mut u_id = vec![
            "| Monitor | Tipe | Status | Latensi | Uptime | SSL |".to_string(),
            "| --- | --- | --- | ---: | ---: | ---: |".to_string(),
        ];
        let mut u_en = vec![
            "| Monitor | Type | Status | Latency | Uptime | SSL |".to_string(),
            "| --- | --- | --- | ---: | ---: | ---: |".to_string(),
        ];
        for u in &uptime_rows {
            let name = escape_md_cell(&u.name);
            let rtype = escape_md_cell(&u.rtype.to_uppercase());
            let st = if u.status == "up" { "UP" } else { "DOWN" };
            let ssl_id = u.ssl_days_left.map(|d| format!("{d} hr")).unwrap_or_else(|| "—".to_string());
            let ssl_en = u.ssl_days_left.map(|d| format!("{d}d")).unwrap_or_else(|| "—".to_string());
            u_id.push(format!("| **{name}** | `{rtype}` | {st} | {} ms | {:.2}% | {ssl_id} |", u.latency_ms, u.uptime_pct));
            u_en.push(format!("| **{name}** | `{rtype}` | {st} | {} ms | {:.2}% | {ssl_en} |", u.latency_ms, u.uptime_pct));
        }
        (u_id.join("\n"), u_en.join("\n"))
    };

    let mut rec_id: Vec<String> = Vec::new();
    let mut rec_en: Vec<String> = Vec::new();

    let offline_names: Vec<String> = servers
        .iter()
        .filter(|s| s["status"].as_str() == Some("offline"))
        .filter_map(|s| s["name"].as_str().map(|n| format!("`{n}`")))
        .collect();
    if !offline_names.is_empty() {
        let joined = offline_names.join(", ");
        rec_id.push(format!("Periksa konektivitas dan service `hyperview-agent` pada server offline: {joined}."));
        rec_en.push(format!("Verify host power/network and `hyperview-agent` service on offline servers: {joined}."));
    }

    for s in &online_srvs {
        let name = s["name"].as_str().unwrap_or("-");
        let cpu = s["metrics"]["cpu"].as_f64().unwrap_or(0.0);
        let ram = s["metrics"]["ram"].as_f64().unwrap_or(0.0);
        if cpu >= 80.0 {
            rec_id.push(format!("Beban CPU pada `{name}` tinggi ({cpu:.1}%); periksa proses teratas via AI Console."));
            rec_en.push(format!("CPU load on `{name}` is elevated ({cpu:.1}%); inspect top processes via AI Console."));
        }
        if ram >= 85.0 {
            rec_id.push(format!("Penggunaan RAM pada `{name}` mendekati batas ({ram:.1}%); evaluasi layanan yang memakan memori."));
            rec_en.push(format!("Memory usage on `{name}` is high ({ram:.1}%); review memory-heavy services."));
        }
    }
    for s in &servers {
        let name = s["name"].as_str().unwrap_or("-");
        let disk = s["metrics"]["disk"].as_f64().unwrap_or(0.0);
        if disk >= 80.0 {
            rec_id.push(format!("Kapasitas disk pada `{name}` mencapai {disk:.1}%; jalankan pembersihan log/cache atau automation cleanup."));
            rec_en.push(format!("Disk usage on `{name}` reached {disk:.1}%; consider running log/cache cleanup automation."));
        }
    }
    if open_inc > 0 {
        rec_id.push(format!("Tindak lanjuti {open_inc} insiden aktif di halaman Insiden hingga berstatus resolved."));
        rec_en.push(format!("Investigate and resolve {open_inc} open incident(s) on the Incidents page."));
    }
    if pending_apr > 0 {
        rec_id.push(format!("Tinjau {pending_apr} permintaan aksi AI pada halaman Persetujuan."));
        rec_en.push(format!("Review {pending_apr} pending AI action(s) in the Approvals queue."));
    }
    let down_monitors: Vec<String> = uptime_rows
        .iter()
        .filter(|u| u.status != "up")
        .map(|u| format!("`{}`", u.name))
        .collect();
    if !down_monitors.is_empty() {
        let joined = down_monitors.join(", ");
        rec_id.push(format!("Endpoint monitor tidak merespons (DOWN): {joined}. Segera cek layanan target."));
        rec_en.push(format!("Monitored endpoint(s) are DOWN: {joined}. Check target services promptly."));
    }
    let exp_ssl: Vec<String> = uptime_rows
        .iter()
        .filter_map(|u| u.ssl_days_left.filter(|d| *d < 14).map(|d| format!("`{}` ({d} hari)", u.name)))
        .collect();
    if !exp_ssl.is_empty() {
        let joined = exp_ssl.join(", ");
        rec_id.push(format!("Sertifikat SSL akan segera kedaluwarsa: {joined}. Jadwalkan pembaruan."));
        rec_en.push(format!("SSL certificate expiring soon: {joined}. Schedule renewal."));
    }
    if jobs_failed > 0 {
        rec_id.push(format!("Terdapat {jobs_failed} job gagal; periksa log output di halaman Jobs & Log."));
        rec_en.push(format!("{jobs_failed} job(s) failed; inspect execution logs in Jobs & Logs."));
    }
    if rec_id.is_empty() {
        rec_id.push("Semua server dan layanan berada dalam batas ambang normal; tidak ada tindakan mendesak yang diperlukan.".to_string());
        rec_en.push("All servers and monitored services are within normal thresholds; no immediate action required.".to_string());
    }

    let rec_md_id = rec_id
        .iter()
        .enumerate()
        .map(|(idx, line)| format!("{}. {line}", idx + 1))
        .collect::<Vec<_>>()
        .join("\n");
    let rec_md_en = rec_en
        .iter()
        .enumerate()
        .map(|(idx, line)| format!("{}. {line}", idx + 1))
        .collect::<Vec<_>>()
        .join("\n");

    let content_id = format!(
        "## 1. Ringkasan Eksekutif\n\
        - **Ketersediaan Server:** {online_cnt} online, {warning_cnt} warning, {critical_cnt} kritis, {offline_cnt} offline (total {total_srvs})\n\
        - **Rata-rata Beban:** CPU **{avg_cpu}%** · RAM **{avg_ram}%** · Disk **{avg_disk}%**\n\
        - **Insiden & Persetujuan:** {open_inc} insiden aktif · {pending_apr} persetujuan menunggu\n\
        - **Monitor & Operasional:** {uptime_up_cnt}/{} endpoint up · {jobs_total} job ({jobs_success} sukses, {jobs_failed} gagal) · {log_errors} log error / {log_warns} warn\n\n\
        ## 2. Status & Sumber Daya Server\n\
        {srv_table_id}\n\n\
        ## 3. Insiden & Antrean Persetujuan\n\
        {inc_block_id}\n\n\
        ## 4. Uptime, SSL & Aktivitas Operasional\n\
        {up_block_id}\n\n\
        - **Eksekusi Job:** {jobs_total} total ({jobs_success} sukses, {jobs_failed} gagal)\n\
        - **Volume Log Terindeks:** {log_errors} error · {log_warns} warning\n\n\
        ## 5. Rekomendasi Tindakan\n\
        {rec_md_id}",
        uptime_rows.len()
    );

    let content_en = format!(
        "## 1. Executive Summary\n\
        - **Server Availability:** {online_cnt} online, {warning_cnt} warning, {critical_cnt} critical, {offline_cnt} offline (total {total_srvs})\n\
        - **Average Utilization:** CPU **{avg_cpu}%** · RAM **{avg_ram}%** · Disk **{avg_disk}%**\n\
        - **Incidents & Approvals:** {open_inc} open incidents · {pending_apr} pending approvals\n\
        - **Monitors & Operations:** {uptime_up_cnt}/{} endpoints up · {jobs_total} jobs ({jobs_success} succeeded, {jobs_failed} failed) · {log_errors} error / {log_warns} warn logs\n\n\
        ## 2. Server Health & Resources\n\
        {srv_table_en}\n\n\
        ## 3. Incidents & Approval Queue\n\
        {inc_block_en}\n\n\
        ## 4. Uptime, SSL & Operational Activity\n\
        {up_block_en}\n\n\
        - **Job Execution:** {jobs_total} total ({jobs_success} succeeded, {jobs_failed} failed)\n\
        - **Indexed Log Volume:** {log_errors} errors · {log_warns} warnings\n\n\
        ## 5. Actionable Recommendations\n\
        {rec_md_en}",
        uptime_rows.len()
    );
    let content = json!({
        "id": content_id,
        "en": content_en,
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

fn load_report_dispatch_text(state: &AppState, report_id: &str) -> Result<(String, String, String), ApiError> {
    let conn = state.conn()?;
    let row: Option<(Option<String>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT title, summary, highlights FROM reports WHERE id = ?1",
            params![report_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((t_raw, s_raw, h_raw)) = row else {
        return Err(ApiError::not_found("Report not found"));
    };
    let t_val = parse_json_str(t_raw, json!({}));
    let s_val = parse_json_str(s_raw, json!({}));
    let h_val = parse_json_str(h_raw, json!([]));
    let title = t_val["id"].as_str().unwrap_or(report_id).to_string();
    let summary = s_val["id"].as_str().unwrap_or("").to_string();

    let mut plain_bullets = Vec::new();
    let mut html_bullets = Vec::new();
    if let Some(arr) = h_val.as_array() {
        for item in arr {
            let lbl = item["label"]["id"]
                .as_str()
                .or_else(|| item["label"]["en"].as_str())
                .unwrap_or("-");
            let val = item["value"].as_str().unwrap_or("-");
            plain_bullets.push(format!("- {lbl}: {val}"));
            html_bullets.push(format!("• <b>{lbl}:</b> {val}"));
        }
    }

    let plain_body = if plain_bullets.is_empty() {
        summary.clone()
    } else {
        format!("{summary}\n\n{}", plain_bullets.join("\n"))
    };
    let html_msg = if html_bullets.is_empty() {
        format!("📊 <b>{title}</b>\n{summary}")
    } else {
        format!("📊 <b>{title}</b>\n{summary}\n\n{}", html_bullets.join("\n"))
    };
    Ok((title, plain_body, html_msg))
}

async fn send_report_channels(
    State(state): State<AppState>,
    Path(report_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let (title, body, html) = load_report_dispatch_text(&state, &report_id)?;
    let results = dispatch_alert_notifications(&state, "report", &title, &body, Some(&html), "info").await;
    let any_ok = results.values().any(|v| v["ok"].as_bool().unwrap_or(false));
    Ok(Json(json!({ "ok": any_ok, "results": results })))
}

async fn send_report_telegram(
    State(state): State<AppState>,
    Path(report_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let (_title, _body, html) = load_report_dispatch_text(&state, &report_id)?;
    let (ok, msg) = send_telegram_message(&state, &html).await;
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
