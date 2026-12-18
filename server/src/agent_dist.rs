use crate::ai::auto_investigate_incident;
use crate::db::{row_to_server, SERVER_SELECT};
use crate::notifications::dispatch_alert_notifications;
use crate::services::{append_audit, evaluate_log_automations, evaluate_server_alerts, execute_automation, get_server_by_id};
use crate::state::{now_iso, parse_json_str, short_hex, truncate_chars, ApiError, AppState};
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use flate2::{write::GzEncoder, Compression};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::net::UdpSocket;
use tar::Builder;

const RUST_AGENT_VERSION: &str = "0.2.0-rs";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/agent/info", get(agent_host_info))
        .route("/api/agent/install.sh", get(get_install_script))
        .route("/api/agent/agent.py", get(get_agent_py))
        .route("/api/agent/binary/:arch", get(get_agent_rust_binary))
        .route("/api/agent/agent-rs.tar.gz", get(get_agent_rust_source_tarball))
        .route("/api/agent/trigger.sh", get(get_trigger_script))
        .route("/api/agent/enroll", post(real_agent_enroll))
        .route("/api/agent/heartbeat", post(real_agent_heartbeat))
        .route("/api/agent/offline", post(real_agent_offline))
        .route("/api/agent/tasks", get(real_agent_poll_tasks))
        .route("/api/agent/tasks/:job_id/result", post(real_agent_task_result))
}

fn list_rust_binary_arches(state: &AppState) -> Vec<String> {
    let dist_dir = state.root_dir.join("agent").join("dist");
    let Ok(entries) = fs::read_dir(&dist_dir) else {
        return Vec::new();
    };
    let mut arches = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() && p.metadata().map(|m| m.len() > 0).unwrap_or(false) {
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if let Some(arch) = name.strip_prefix("hyperview-agent-linux-") {
                    arches.push(arch.to_string());
                }
            }
        }
    }
    arches.sort();
    arches
}

fn detect_candidate_hosts() -> Vec<String> {
    let mut candidates = Vec::new();
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if addr.is_ipv4() && !ip.starts_with("127.") && !ip.starts_with("169.254.") {
                    candidates.push(ip);
                }
            }
        }
    }
    candidates.sort_by_key(|x| {
        let rank = if x.starts_with("192.168.") {
            0
        } else if x.starts_with("10.") {
            1
        } else {
            2
        };
        (rank, x.clone())
    });
    candidates
}

async fn agent_host_info(State(state): State<AppState>) -> Json<Value> {
    let mut candidates = detect_candidate_hosts();
    if let Some(public_host) = std::env::var("PUBLIC_HOST")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        candidates.retain(|c| c != &public_host);
        candidates.insert(0, public_host);
    }
    let default_host = candidates
        .first()
        .cloned()
        .unwrap_or_else(|| "192.168.1.3".to_string());
    let port: u16 = std::env::var("PUBLIC_PORT")
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .or_else(|| {
            std::env::var("PORT")
                .ok()
                .and_then(|s| s.trim().parse().ok())
        })
        .unwrap_or(8000);
    Json(json!({
        "defaultHost": default_host,
        "candidateHosts": candidates,
        "port": port,
        "rustBinaryArches": list_rust_binary_arches(&state),
        "agentVersion": RUST_AGENT_VERSION,
    }))
}

async fn get_install_script() -> Response {
    let body = INSTALL_SH_SOURCE.replace("\r\n", "\n");
    ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], body).into_response()
}

async fn get_agent_py() -> Response {
    let body = AGENT_PY_SOURCE.replace("\r\n", "\n");
    ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], body).into_response()
}

async fn get_agent_rust_binary(
    State(state): State<AppState>,
    Path(arch): Path<String>,
) -> Result<Response, ApiError> {
    let norm = match arch.to_lowercase().as_str() {
        "amd64" | "x86_64" => "x86_64",
        "arm64" | "aarch64" => "aarch64",
        _ => return Err(ApiError::bad_request(format!("Unsupported architecture: {arch}"))),
    };
    let bin_path = state
        .root_dir
        .join("agent")
        .join("dist")
        .join(format!("hyperview-agent-linux-{norm}"));
    if !bin_path.is_file() {
        return Err(ApiError::not_found(format!("Rust binary for {norm} not built")));
    }
    let bytes = fs::read(&bin_path)
        .map_err(|e| ApiError::internal(format!("Failed reading binary: {e}")))?;
    let disp = format!("attachment; filename=\"hyperview-agent-linux-{norm}\"");
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream".to_string()),
            (header::CONTENT_DISPOSITION, disp),
        ],
        bytes,
    )
        .into_response())
}

async fn get_agent_rust_source_tarball(State(state): State<AppState>) -> Result<Response, ApiError> {
    let agent_dir = state.root_dir.join("agent");
    if !agent_dir.join("Cargo.toml").is_file() {
        return Err(ApiError::not_found("Rust agent source not found"));
    }

    let mut gz_buf = Vec::new();
    {
        let enc = GzEncoder::new(&mut gz_buf, Compression::default());
        let mut tar = Builder::new(enc);
        for fname in ["Cargo.toml", "Cargo.lock", "README.md"] {
            let fpath = agent_dir.join(fname);
            if fpath.is_file() {
                tar.append_path_with_name(&fpath, fname)
                    .map_err(|e| ApiError::internal(e.to_string()))?;
            }
        }
        let src_dir = agent_dir.join("src");
        if src_dir.is_dir() {
            if let Ok(entries) = fs::read_dir(&src_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_file() {
                        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                            tar.append_path_with_name(&p, format!("src/{name}"))
                                .map_err(|e| ApiError::internal(e.to_string()))?;
                        }
                    }
                }
            }
        }
        tar.finish().map_err(|e| ApiError::internal(e.to_string()))?;
    }

    Ok((
        [
            (header::CONTENT_TYPE, "application/gzip"),
            (header::CONTENT_DISPOSITION, "attachment; filename=\"hyperview-agent-rs.tar.gz\""),
        ],
        gz_buf,
    )
        .into_response())
}

async fn get_trigger_script(State(state): State<AppState>) -> Result<Response, ApiError> {
    let candidates = [
        state.root_dir.join("scripts").join("trigger_vm_test.sh"),
        state.root_dir.join("backend").join("scripts").join("trigger_vm_test.sh"),
    ];
    for p in candidates {
        if p.is_file() {
            if let Ok(content) = fs::read_to_string(&p) {
                return Ok((
                    [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
                    content.replace("\r\n", "\n"),
                )
                    .into_response());
            }
        }
    }
    Err(ApiError::not_found("Trigger script not found"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AgentEnrollBody {
    name: String,
    #[serde(default)]
    hostname: String,
    #[serde(default = "default_ip")]
    ip: String,
    #[serde(default = "default_os")]
    os: String,
    #[serde(default = "default_env")]
    env: String,
    #[serde(default = "default_provider")]
    provider: String,
    #[serde(default = "default_cores")]
    cpu_cores: i64,
    #[serde(default)]
    agent_version: Option<String>,
}
fn default_ip() -> String { "127.0.0.1".to_string() }
fn default_os() -> String { "Linux".to_string() }
fn default_env() -> String { "lab".to_string() }
fn default_provider() -> String { "virtualbox".to_string() }
fn default_cores() -> i64 { 2 }

async fn real_agent_enroll(
    State(state): State<AppState>,
    Json(body): Json<AgentEnrollBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let clean_name = if !body.name.trim().is_empty() {
        body.name.trim().to_string()
    } else if !body.hostname.trim().is_empty() {
        body.hostname.trim().to_string()
    } else {
        "linux-vm".to_string()
    };

    let sql = format!("{SERVER_SELECT} WHERE name = ?1 LIMIT 1");
    let existing = conn.query_row(&sql, params![clean_name], row_to_server).ok();
    let ts = now_iso();

    let (srv_id, srv_name, srv_ip) = if let Some(srv) = existing {
        let sid = srv["id"].as_str().unwrap_or("").to_string();
        let next_host = if body.hostname.is_empty() { srv["hostname"].as_str().unwrap_or("").to_string() } else { body.hostname };
        let next_ip = if body.ip.is_empty() { srv["ip"].as_str().unwrap_or("").to_string() } else { body.ip };
        let next_os = if body.os.is_empty() { srv["os"].as_str().unwrap_or("").to_string() } else { body.os };
        let next_env = if body.env.is_empty() { srv["env"].as_str().unwrap_or("").to_string() } else { body.env };
        let next_prov = if body.provider.is_empty() { srv["provider"].as_str().unwrap_or("").to_string() } else { body.provider };
        let next_ver = body.agent_version.unwrap_or_else(|| srv["agentVersion"].as_str().unwrap_or("0.1.0-py").to_string());
        conn.execute(
            "UPDATE servers SET hostname = ?1, ip = ?2, os = ?3, env = ?4, provider = ?5, agentVersion = ?6, status = 'online', lastSeen = ?7 WHERE id = ?8",
            params![next_host, next_ip, next_os, next_env, next_prov, next_ver, ts, sid],
        )?;
        (sid, clean_name, next_ip)
    } else {
        let sid = format!("vm-{}", short_hex(6));
        let host = if body.hostname.is_empty() { clean_name.clone() } else { body.hostname };
        let ver = body.agent_version.unwrap_or_else(|| "0.1.0-py".to_string());
        let metrics = json!({"cpu": 0, "ram": 0, "disk": 0, "swap": 0, "load1": 0, "netIn": 0, "netOut": 0});
        let tags = json!(["real-agent", body.env]);
        let services = json!([{"name": "hyperview-agent", "status": "running"}]);
        conn.execute(
            "INSERT INTO servers (id, name, hostname, ip, os, provider, env, status, location, agentVersion, uptimeSec, cpuCores, ramTotalGb, diskTotalGb, metrics, tags, lastSeen, modeOverride, services)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'online', ?8, ?9, 0, ?10, 2, 20, ?11, ?12, ?13, NULL, ?14)",
            params![
                sid,
                clean_name,
                host,
                body.ip,
                body.os,
                body.provider,
                body.env,
                format!("Real Agent · {}", body.provider),
                ver,
                body.cpu_cores.max(1),
                metrics.to_string(),
                tags.to_string(),
                ts,
                services.to_string()
            ],
        )?;
        (sid, clean_name, body.ip)
    };

    let token = format!("hv_agt_{}", short_hex(32));
    let has_auth: i64 = conn.query_row(
        "SELECT COUNT(*) FROM agent_auth WHERE serverId = ?1",
        params![srv_id],
        |r| r.get(0),
    )?;
    if has_auth > 0 {
        conn.execute(
            "UPDATE agent_auth SET agentToken = ?1, isReal = 1 WHERE serverId = ?2",
            params![token, srv_id],
        )?;
    } else {
        conn.execute(
            "INSERT INTO agent_auth (serverId, agentToken, isReal, latestProcesses, latestContainers, pendingCommands) VALUES (?1, ?2, 1, '[]', '[]', '[]')",
            params![srv_id, token],
        )?;
    }

    append_audit(
        &conn,
        "agent",
        &srv_name,
        "agent.enroll",
        &srv_name,
        None,
        json!({
            "id": format!("Real VM agent {srv_name} ({srv_ip}) terhubung"),
            "en": format!("Real VM agent {srv_name} ({srv_ip}) enrolled")
        }),
        Some(&srv_ip),
    );

    Ok(Json(json!({ "serverId": srv_id, "agentToken": token })))
}

fn verify_agent_token(conn: &rusqlite::Connection, headers: &HeaderMap) -> Result<String, ApiError> {
    let token = headers
        .get("x-agent-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::unauthorized("Missing X-Agent-Token"))?;

    conn.query_row(
        "SELECT serverId FROM agent_auth WHERE agentToken = ?1 AND isReal = 1",
        params![token],
        |r| r.get::<_, String>(0),
    )
    .optional()?
    .ok_or_else(|| ApiError::unauthorized("Invalid agent token"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AgentHeartbeatBody {
    #[serde(default)]
    agent_version: Option<String>,
    #[serde(default)]
    hostname: String,
    #[serde(default)]
    ip: String,
    #[serde(default)]
    os: String,
    #[serde(default = "default_cores")]
    cpu_cores: i64,
    #[serde(default = "default_cores")]
    ram_total_gb: i64,
    #[serde(default = "default_disk")]
    disk_total_gb: i64,
    #[serde(default)]
    uptime_sec: i64,
    metrics: Value,
    #[serde(default)]
    services: Vec<Value>,
    #[serde(default)]
    processes: Vec<Value>,
    #[serde(default)]
    containers: Vec<Value>,
    #[serde(default)]
    logs: Vec<Value>,
}
fn default_disk() -> i64 { 20 }

async fn real_agent_heartbeat(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<AgentHeartbeatBody>,
) -> Result<Json<Value>, ApiError> {
    let (alert_notes, log_auto_notes) = {
        let conn = state.conn()?;
        let server_id = verify_agent_token(&conn, &headers)?;
        let Some(mut srv) = get_server_by_id(&conn, &server_id) else {
            return Err(ApiError::not_found("Server not found"));
        };

        let ver = body
            .agent_version
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| srv["agentVersion"].as_str().unwrap_or("0.1.0-py").to_string());
        let host = if body.hostname.is_empty() { srv["hostname"].as_str().unwrap_or("").to_string() } else { body.hostname };
        let ip = if body.ip.is_empty() { srv["ip"].as_str().unwrap_or("").to_string() } else { body.ip };
        let os_name = if body.os.is_empty() { srv["os"].as_str().unwrap_or("").to_string() } else { body.os };
        let services = if body.services.is_empty() {
            srv["services"].clone()
        } else {
            Value::Array(body.services)
        };

        let cpu = body.metrics.get("cpu").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let ram = body.metrics.get("ram").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let status = if cpu >= 90.0 || ram >= 92.0 {
            "critical"
        } else if cpu >= 80.0 || ram >= 85.0 {
            "warning"
        } else {
            "online"
        };
        let ts = now_iso();

        conn.execute(
            "UPDATE servers SET agentVersion = ?1, hostname = ?2, ip = ?3, os = ?4, cpuCores = ?5, ramTotalGb = ?6, diskTotalGb = ?7, uptimeSec = ?8, metrics = ?9, lastSeen = ?10, services = ?11, status = ?12 WHERE id = ?13",
            params![
                ver,
                host,
                ip,
                os_name,
                body.cpu_cores.max(1),
                body.ram_total_gb.max(1),
                body.disk_total_gb.max(1),
                body.uptime_sec.max(0),
                body.metrics.to_string(),
                ts,
                services.to_string(),
                status,
                server_id
            ],
        )?;

        let procs: Vec<Value> = body.processes.into_iter().take(15).collect();
        let conts: Vec<Value> = body.containers.into_iter().take(30).collect();
        conn.execute(
            "UPDATE agent_auth SET latestProcesses = ?1, latestContainers = ?2 WHERE serverId = ?3",
            params![Value::Array(procs).to_string(), Value::Array(conts).to_string(), server_id],
        )?;

        let ts_ms = Utc::now().timestamp_millis() as f64;
        conn.execute(
            "INSERT INTO metric_samples (serverId, ts, cpu, ram, disk, swap, load1, netIn, netOut) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                server_id,
                ts_ms,
                cpu,
                ram,
                body.metrics.get("disk").and_then(|v| v.as_f64()).unwrap_or(0.0),
                body.metrics.get("swap").and_then(|v| v.as_f64()).unwrap_or(0.0),
                body.metrics.get("load1").and_then(|v| v.as_f64()).unwrap_or(0.0),
                body.metrics.get("netIn").and_then(|v| v.as_f64()).unwrap_or(0.0),
                body.metrics.get("netOut").and_then(|v| v.as_f64()).unwrap_or(0.0),
            ],
        )?;

        let sname = srv["name"].as_str().unwrap_or(&server_id).to_string();
        let logs_capped: Vec<Value> = body.logs.into_iter().take(15).collect();
        for lg in &logs_capped {
            let svc = truncate_chars(lg.get("service").and_then(|v| v.as_str()).unwrap_or("systemd"), 64);
            let lvl = truncate_chars(lg.get("level").and_then(|v| v.as_str()).unwrap_or("info"), 16);
            let msg = truncate_chars(lg.get("message").and_then(|v| v.as_str()).unwrap_or(""), 500);
            conn.execute(
                "INSERT INTO log_entries (id, ts, serverId, serverName, service, level, message) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![format!("LOG-{}", short_hex(8)), ts, server_id, sname, svc, lvl, msg],
            )?;
        }

        if let Some(obj) = srv.as_object_mut() {
            obj.insert("ip".to_string(), Value::String(ip));
            obj.insert("status".to_string(), Value::String(status.to_string()));
            obj.insert("metrics".to_string(), body.metrics.clone());
        }

        let alerts = evaluate_server_alerts(&conn, &srv, &body.metrics);
        let log_autos = evaluate_log_automations(&conn, &srv, &logs_capped);
        (alerts, log_autos)
    };

    for note in alert_notes.iter().chain(log_auto_notes.iter()) {
        dispatch_alert_notifications(
            &state,
            &note.event,
            &note.title,
            &note.message,
            Some(&note.html),
            &note.severity,
        )
        .await;
    }
    for note in alert_notes {
        if note.ai_auto_investigate {
            if let Some(inc_id) = note.incident_id {
                let st_clone = state.clone();
                tokio::spawn(async move {
                    auto_investigate_incident(&st_clone, &inc_id).await;
                });
            }
        }
    }

    Ok(Json(json!({ "ok": true })))
}

async fn real_agent_offline(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let srv_info = {
        let conn = state.conn()?;
        let server_id = verify_agent_token(&conn, &headers)?;
        let srv_opt = get_server_by_id(&conn, &server_id);
        if let Some(srv) = srv_opt {
            let mut m = srv["metrics"].as_object().cloned().unwrap_or_default();
            for k in ["cpu", "ram", "swap", "load1", "netIn", "netOut"] {
                m.insert(k.to_string(), json!(0));
            }
            conn.execute(
                "UPDATE servers SET status = 'offline', uptimeSec = 0, metrics = ?1 WHERE id = ?2",
                params![Value::Object(m).to_string(), server_id],
            )?;
            Some((
                srv["name"].as_str().unwrap_or("").to_string(),
                srv["ip"].as_str().unwrap_or("").to_string(),
            ))
        } else {
            None
        }
    };

    if let Some((sname, sip)) = srv_info {
        dispatch_alert_notifications(
            &state,
            "agent_offline",
            &format!("[OFFLINE] {sname}"),
            &format!("Server {sname} ({sip}) terdeteksi offline / shutdown."),
            Some(&format!("⚠️ <b>[OFFLINE] {sname}</b>\nIP: <code>{sip}</code>\nAgent dimatikan atau tidak terjangkau.")),
            "warning",
        )
        .await;
    }

    Ok(Json(json!({ "ok": true })))
}

async fn real_agent_poll_tasks(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let server_id = verify_agent_token(&conn, &headers)?;
    let pending_raw: Option<String> = conn
        .query_row(
            "SELECT pendingCommands FROM agent_auth WHERE serverId = ?1",
            params![server_id],
            |r| r.get(0),
        )
        .ok()
        .flatten();
    let tasks = parse_json_str(pending_raw, json!([]))
        .as_array()
        .cloned()
        .unwrap_or_default();
    if !tasks.is_empty() {
        conn.execute(
            "UPDATE agent_auth SET pendingCommands = '[]' WHERE serverId = ?1",
            params![server_id],
        )?;
        for t in &tasks {
            if let Some(jid) = t.get("jobId").and_then(|v| v.as_str()) {
                if let Ok(log_raw) = conn.query_row("SELECT log FROM jobs WHERE id = ?1", params![jid], |r| r.get::<_, Option<String>>(0)) {
                    let mut logs = parse_json_str(log_raw, json!([])).as_array().cloned().unwrap_or_default();
                    logs.push(Value::String("[agent] picked up task, executing on VM...".to_string()));
                    let _ = conn.execute(
                        "UPDATE jobs SET status = 'running', log = ?1 WHERE id = ?2",
                        params![Value::Array(logs).to_string(), jid],
                    );
                }
            }
        }
    }
    Ok(Json(json!({ "tasks": tasks })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaskResultBody {
    exit_code: i32,
    #[serde(default)]
    stdout: String,
    #[serde(default)]
    stderr: String,
}

async fn real_agent_task_result(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(job_id): Path<String>,
    Json(body): Json<TaskResultBody>,
) -> Result<Json<Value>, ApiError> {
    let retry_notes = {
        let conn = state.conn()?;
        let server_id = verify_agent_token(&conn, &headers)?;
        let log_raw: Option<String> = conn
            .query_row(
                "SELECT log FROM jobs WHERE id = ?1 AND serverId = ?2",
                params![job_id, server_id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| ApiError::not_found("Job not found"))?;

        let mut lines: Vec<Value> = parse_json_str(log_raw, json!([]))
            .as_array()
            .cloned()
            .unwrap_or_default();
        if !body.stdout.trim().is_empty() {
            let out_lines: Vec<&str> = body.stdout.trim().lines().collect();
            let start = out_lines.len().saturating_sub(30);
            for ln in &out_lines[start..] {
                lines.push(Value::String((*ln).to_string()));
            }
        }
        if !body.stderr.trim().is_empty() {
            let err_lines: Vec<&str> = body.stderr.trim().lines().collect();
            let start = err_lines.len().saturating_sub(15);
            for ln in &err_lines[start..] {
                lines.push(Value::String(format!("[stderr] {ln}")));
            }
        }
        lines.push(Value::String(format!("[done] exit code {}", body.exit_code)));
        let status = if body.exit_code == 0 { "success" } else { "failed" };

        conn.execute(
            "UPDATE jobs SET log = ?1, status = ?2, finishedAt = ?3 WHERE id = ?4",
            params![Value::Array(lines).to_string(), status, now_iso(), job_id],
        )?;

        let mut notes = Vec::new();
        if let Ok((aid, aname, retry_cnt, last_retry, notify)) = conn.query_row(
            "SELECT id, name, retryCount, lastRetryAttempt, notifyOnRun FROM automations WHERE lastJobId = ?1 LIMIT 1",
            params![job_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2).unwrap_or(0), r.get::<_, i64>(3).unwrap_or(0), r.get::<_, i64>(4).unwrap_or(1) != 0)),
        ) {
            if status == "failed" && last_retry < retry_cnt {
                let next_try = last_retry + 1;
                let _ = conn.execute(
                    "UPDATE automations SET lastRetryAttempt = ?1 WHERE id = ?2",
                    params![next_try, aid],
                );
                let (retry_res, _) = execute_automation(&conn, &aid, Some(&server_id), "automation", true);
                if notify {
                    if let Some(new_jid) = retry_res["jobs"].as_array().and_then(|a| a.first()).and_then(|v| v.as_str()) {
                        notes.push((
                            format!("[SCRIPT RETRY {next_try}/{retry_cnt}] {aname}"),
                            format!("Job {job_id} gagal (exit={}), mencoba ulang otomatis → {new_jid}", body.exit_code),
                            format!("🔁 <b>[SCRIPT RETRY {next_try}/{retry_cnt}] {aname}</b>\nJob <code>{job_id}</code> gagal (exit={}), retry → <code>{new_jid}</code>", body.exit_code),
                        ));
                    }
                }
            } else {
                let _ = conn.execute(
                    "UPDATE automations SET lastStatus = ?1 WHERE id = ?2",
                    params![status, aid],
                );
            }
        }
        notes
    };

    for (title, msg, html) in retry_notes {
        dispatch_alert_notifications(&state, "incident", &title, &msg, Some(&html), "warning").await;
    }

    Ok(Json(json!({ "ok": true })))
}

const INSTALL_SH_SOURCE: &str = r#"#!/usr/bin/env bash
set -euo pipefail

SERVER_URL=""
NAME="$(hostname)"
ENV="lab"
PROVIDER="virtualbox"
AGENT_MODE="rust"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --server) SERVER_URL="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    --env) ENV="$2"; shift 2 ;;
    --provider) PROVIDER="$2"; shift 2 ;;
    --agent) AGENT_MODE="$2"; shift 2 ;;
    *) shift ;;
  esac
done

if [[ -z "$SERVER_URL" ]]; then
  echo "Usage: install.sh --server http://<HOST_IP>:8000 [--name vm-name] [--env lab] [--provider virtualbox] [--agent rust|python]"
  exit 1
fi

SERVER_URL="${SERVER_URL%/}"
echo "[HyperView] Installing agent ($AGENT_MODE) on $NAME -> $SERVER_URL"

systemctl stop hyperview-agent 2>/dev/null || true
mkdir -p /opt/hyperview-agent /etc/hyperview

RAW_ARCH="$(uname -m)"
case "$RAW_ARCH" in
  x86_64|amd64) ARCH="x86_64" ;;
  aarch64|arm64) ARCH="aarch64" ;;
  *) ARCH="$RAW_ARCH" ;;
esac

INSTALLED_KIND=""

if [[ "$AGENT_MODE" == "rust" ]]; then
  BIN_TMP="/opt/hyperview-agent/hyperview-agent.tmp"
  BIN_PATH="/opt/hyperview-agent/hyperview-agent"

  if curl -fsSL "$SERVER_URL/api/agent/binary/$ARCH" -o "$BIN_TMP" 2>/dev/null; then
    mv "$BIN_TMP" "$BIN_PATH"
    chmod +x "$BIN_PATH"
    INSTALLED_KIND="rust"
    echo "[HyperView] Downloaded prebuilt Rust binary ($ARCH)"
  else
    rm -f "$BIN_TMP"
    if command -v cargo >/dev/null 2>&1; then
      echo "[HyperView] Prebuilt binary for $ARCH unavailable; building from Rust source..."
      SRC_DIR="/tmp/hyperview-agent-src"
      rm -rf "$SRC_DIR"
      mkdir -p "$SRC_DIR"
      curl -fsSL "$SERVER_URL/api/agent/agent-rs.tar.gz" | tar -xz -C "$SRC_DIR"
      (cd "$SRC_DIR" && cargo build --release)
      cp "$SRC_DIR/target/release/hyperview-agent" "$BIN_PATH"
      chmod +x "$BIN_PATH"
      rm -rf "$SRC_DIR"
      INSTALLED_KIND="rust"
    else
      echo "[HyperView] Prebuilt Rust binary for $ARCH not found and cargo is not installed; falling back to Python agent."
    fi
  fi
fi

if [[ "$INSTALLED_KIND" == "rust" ]]; then
  SERVER_ID=$(/opt/hyperview-agent/hyperview-agent enroll \
    --server "$SERVER_URL" \
    --name "$NAME" \
    --env "$ENV" \
    --provider "$PROVIDER" \
    --conf /etc/hyperview/agent.conf)
  EXEC_START="/opt/hyperview-agent/hyperview-agent --conf /etc/hyperview/agent.conf"
else
  curl -fsSL "$SERVER_URL/api/agent/agent.py" -o /opt/hyperview-agent/agent.py
  chmod +x /opt/hyperview-agent/agent.py

  OS_NAME=$(grep -E '^PRETTY_NAME=' /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '"' || echo "Linux")
  IP_ADDR=$(hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")
  CORES=$(nproc 2>/dev/null || echo 2)

  ENROLL_JSON=$(python3 -c 'import json,sys; print(json.dumps({"name":sys.argv[1],"hostname":sys.argv[2],"ip":sys.argv[3],"os":sys.argv[4],"env":sys.argv[5],"provider":sys.argv[6],"cpuCores":int(sys.argv[7]),"agentVersion":"0.1.0-py"}))' "$NAME" "$(hostname)" "$IP_ADDR" "$OS_NAME" "$ENV" "$PROVIDER" "$CORES")

  RESP=$(curl -fsSL -X POST "$SERVER_URL/api/agent/enroll" -H "Content-Type: application/json" -d "$ENROLL_JSON")
  SERVER_ID=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["serverId"])' "$RESP")
  AGENT_TOKEN=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["agentToken"])' "$RESP")

  cat > /etc/hyperview/agent.conf <<EOF
SERVER_URL=$SERVER_URL
SERVER_ID=$SERVER_ID
AGENT_TOKEN=$AGENT_TOKEN
EOF
  chmod 600 /etc/hyperview/agent.conf
  EXEC_START="/usr/bin/python3 /opt/hyperview-agent/agent.py"
  INSTALLED_KIND="python"
fi

cat > /etc/systemd/system/hyperview-agent.service <<EOF
[Unit]
Description=HyperView Monitoring & Ops Agent ($INSTALLED_KIND)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=$EXEC_START
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now hyperview-agent
echo "[HyperView] Agent ($INSTALLED_KIND) enrolled as $SERVER_ID and running!"
sleep 1
ps -C hyperview-agent -o pid,rss,comm 2>/dev/null || systemctl status hyperview-agent --no-pager -l | head -n 12
"#;

const AGENT_PY_SOURCE: &str = r##"#!/usr/bin/env python3
import json, os, re, signal, socket, subprocess, sys, time, urllib.request
CONF_PATH = "/etc/hyperview/agent.conf"
def load_conf():
    cfg = {}
    if os.path.exists(CONF_PATH):
        with open(CONF_PATH, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if "=" in line and not line.startswith("#"):
                    k, v = line.split("=", 1)
                    cfg[k.strip()] = v.strip()
    return cfg
def http_json(url, method="GET", data=None, token=None, timeout=10):
    headers = {"Content-Type": "application/json"}
    if token: headers["X-Agent-Token"] = token
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}
def main():
    cfg = load_conf()
    url, token, sid = cfg.get("SERVER_URL", "").rstrip("/"), cfg.get("AGENT_TOKEN", ""), cfg.get("SERVER_ID", "")
    if not url or not token: sys.exit(1)
    def bye(_s, _f):
        try: http_json(f"{url}/api/agent/offline", "POST", {}, token, 3)
        except Exception: pass
        sys.exit(0)
    signal.signal(signal.SIGTERM, bye)
    signal.signal(signal.SIGINT, bye)
    while True:
        time.sleep(2)
        st = os.statvfs("/")
        disk = round(((st.f_blocks - st.f_bavail) / max(1, st.f_blocks)) * 100, 1)
        try:
            http_json(f"{url}/api/agent/heartbeat", "POST", {
                "serverId": sid, "agentVersion": "0.1.0-py", "hostname": socket.gethostname(),
                "metrics": {"cpu": 0, "ram": 0, "disk": disk, "swap": 0, "load1": 0, "netIn": 0, "netOut": 0},
                "services": [], "processes": [], "containers": [], "logs": []
            }, token)
            tasks = http_json(f"{url}/api/agent/tasks", "GET", None, token).get("tasks", [])
            for t in tasks:
                p = subprocess.run(["bash", "-c", t["command"]], capture_output=True, text=True, timeout=180)
                http_json(f"{url}/api/agent/tasks/{t['jobId']}/result", "POST", {
                    "exitCode": p.returncode, "stdout": p.stdout[-4000:], "stderr": p.stderr[-4000:]
                }, token)
        except Exception as e:
            print("Agent fallback error:", e, file=sys.stderr)
if __name__ == "__main__":
    main()
"##;
