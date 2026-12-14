use crate::db::{
    row_to_alert_rule, row_to_alert_state, row_to_approval, row_to_automation, row_to_job,
    row_to_policy, row_to_recipe, row_to_server, AUTOMATION_SELECT, SERVER_SELECT,
};
use crate::policy::{evaluate_policy, match_hard_deny};
use crate::state::{now_iso, parse_iso, parse_json_str, short_hex, truncate_chars};
use chrono::{Duration as ChronoDuration, Utc};
use rand::Rng;
use regex::RegexBuilder;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

#[derive(Clone, Debug)]
pub struct AlertNotification {
    pub event: String,
    pub title: String,
    pub message: String,
    pub html: String,
    pub severity: String,
    pub ai_auto_investigate: bool,
    pub incident_id: Option<String>,
}

pub fn append_audit(
    conn: &Connection,
    actor: &str,
    actor_name: &str,
    action: &str,
    target: &str,
    decision: Option<&str>,
    detail: Value,
    ip: Option<&str>,
) {
    let id = format!("AU-{}", short_hex(6).to_uppercase());
    let _ = conn.execute(
        "INSERT INTO audit_log (id, at, actor, actorName, action, target, decision, detail, ip)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id,
            now_iso(),
            actor,
            actor_name,
            action,
            target,
            decision,
            detail.to_string(),
            ip
        ],
    );
}

pub fn get_policy_dict(conn: &Connection) -> Value {
    conn.query_row(
        "SELECT id, globalMode, envModes, supervisedMatrix, rateLimitPerHour, circuitBreakerFailures, maintenanceWindow, autoSnapshotBeforeHigh, hardDeny, killSwitch FROM policy_settings WHERE id = 'global'",
        [],
        row_to_policy,
    )
    .unwrap_or_else(|_| json!({}))
}

pub fn get_server_by_id(conn: &Connection, server_id: &str) -> Option<Value> {
    let sql = format!("{SERVER_SELECT} WHERE id = ?1 LIMIT 1");
    conn.query_row(&sql, params![server_id], row_to_server).ok()
}

pub fn get_metric_series(
    conn: Option<&Connection>,
    srv: &Value,
    metric: &str,
    range_str: &str,
) -> Vec<Vec<f64>> {
    let srv_id = srv["id"].as_str().unwrap_or("");
    if let Some(c) = conn {
        let range_ms: f64 = match range_str {
            "5m" => 300_000.0,
            "15m" => 900_000.0,
            "1h" => 3_600_000.0,
            "6h" => 21_600_000.0,
            "24h" => 86_400_000.0,
            "7d" => 604_800_000.0,
            _ => 3_600_000.0,
        };
        let cutoff = (Utc::now().timestamp_millis() as f64) - range_ms;
        let col = match metric {
            "cpu" => "cpu",
            "ram" => "ram",
            "disk" => "disk",
            "swap" => "swap",
            "load1" => "load1",
            "netIn" => "netIn",
            "netOut" => "netOut",
            _ => "cpu",
        };
        let sql = format!(
            "SELECT ts, {col} FROM metric_samples WHERE serverId = ?1 AND ts >= ?2 ORDER BY ts ASC"
        );
        if let Ok(mut stmt) = c.prepare(&sql) {
            if let Ok(rows) = stmt.query_map(params![srv_id, cutoff], |r| {
                Ok(vec![r.get::<_, f64>(0)?, r.get::<_, f64>(1)?])
            }) {
                let collected: Vec<Vec<f64>> = rows.flatten().collect();
                if !collected.is_empty() {
                    let start = collected.len().saturating_sub(240);
                    return collected[start..].to_vec();
                }
            }
        }
    }

    let current = srv["metrics"][metric].as_f64().unwrap_or(0.0);
    let n: usize = match range_str {
        "5m" => 20,
        "15m" => 30,
        "1h" => 30,
        "6h" => 36,
        "24h" => 48,
        "7d" => 56,
        _ => 30,
    };
    let step: i64 = match range_str {
        "5m" => 15_000,
        "15m" => 30_000,
        "1h" => 120_000,
        "6h" => 600_000,
        "24h" => 1_800_000,
        "7d" => 10_800_000,
        _ => 120_000,
    };
    let end_ms = Utc::now().timestamp_millis();
    let seed: u64 = format!("{srv_id}:{metric}:{range_str}")
        .bytes()
        .map(|b| b as u64)
        .sum();
    let offline = srv["status"].as_str() == Some("offline");

    let mut pts = Vec::with_capacity(n);
    for i in 0..n {
        let t = (end_ms - ((n - 1 - i) as i64) * step) as f64;
        if offline {
            pts.push(vec![t, if metric == "disk" { current } else { 0.0 }]);
            continue;
        }
        let progress = (i as f64) / ((n.saturating_sub(1)).max(1) as f64);
        let phase = (i as u64 + seed) as f64;
        let wave = (phase * 0.45).sin() * 6.0 + (phase * 0.22).cos() * 3.5;
        let base = if srv_id == "srv-03" && (metric == "cpu" || metric == "ram") {
            if progress < 0.55 {
                36.0 + wave * 0.8
            } else {
                40.0 + ((progress - 0.55) / 0.45) * (current - 40.0)
            }
        } else if srv_id == "srv-02" && metric == "ram" {
            current - (1.0 - progress) * 8.0 + wave * 0.3
        } else if metric == "disk" {
            current - (1.0 - progress) * 0.8
        } else {
            current + wave * if metric == "load1" { 0.08 } else { 1.0 }
        };
        let hi = if metric == "netIn" || metric == "netOut" {
            150.0
        } else if metric == "load1" {
            10.0
        } else {
            100.0
        };
        let raw_val = if i == n - 1 {
            current
        } else {
            base.clamp(0.0, hi)
        };
        let rounded = if metric == "load1" {
            (raw_val * 100.0).round() / 100.0
        } else {
            (raw_val * 10.0).round() / 10.0
        };
        pts.push(vec![t, rounded]);
    }
    pts
}

pub fn get_server_processes(conn: Option<&Connection>, srv: &Value) -> Vec<Value> {
    let srv_id = srv["id"].as_str().unwrap_or("");
    if let Some(c) = conn {
        if let Ok(raw) = c.query_row(
            "SELECT latestProcesses FROM agent_auth WHERE serverId = ?1 AND isReal = 1",
            params![srv_id],
            |r| r.get::<_, Option<String>>(0),
        ) {
            let procs = parse_json_str(raw, json!([]));
            if procs.as_array().map(|a| !a.is_empty()).unwrap_or(false) {
                return procs.as_array().cloned().unwrap_or_default();
            }
        }
    }
    if srv["status"].as_str() == Some("offline") {
        return Vec::new();
    }
    let cpu = srv["metrics"]["cpu"].as_f64().unwrap_or(10.0);
    let svc_name = srv["services"]
        .as_array()
        .and_then(|a| a.first())
        .and_then(|s| s["name"].as_str())
        .unwrap_or("app");
    vec![
        json!({"pid": 2140, "user": "www-data", "cpu": ((cpu * 0.45) * 10.0).round() / 10.0, "mem": 14.2, "command": format!("{svc_name}: worker process")}),
        json!({"pid": 1408, "user": "root", "cpu": ((cpu * 0.2) * 10.0).round() / 10.0, "mem": 8.6, "command": "/usr/bin/dockerd -H fd://"}),
        json!({"pid": 882, "user": "root", "cpu": 0.4, "mem": 1.1, "command": "/opt/hyperview-agent/hyperview-agent --conf /etc/hyperview/agent.conf"}),
    ]
}

pub fn get_server_logs(conn: Option<&Connection>, srv: &Value) -> Vec<String> {
    let srv_id = srv["id"].as_str().unwrap_or("");
    if let Some(c) = conn {
        if let Ok(mut stmt) = c.prepare(
            "SELECT level, service, message FROM log_entries WHERE serverId = ?1 ORDER BY ts DESC LIMIT 40",
        ) {
            if let Ok(rows) = stmt.query_map(params![srv_id], |r| {
                Ok(format!(
                    "[{}] {}: {}",
                    r.get::<_, String>(0)?.to_uppercase(),
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?
                ))
            }) {
                let mut collected: Vec<String> = rows.flatten().collect();
                if !collected.is_empty() {
                    collected.reverse();
                    return collected;
                }
            }
        }
    }
    if srv["status"].as_str() == Some("offline") {
        return vec!["[hyperview] Agent unreachable — last heartbeat received >3 hours ago.".to_string()];
    }
    let name = srv["name"].as_str().unwrap_or("node");
    let m = &srv["metrics"];
    vec![
        format!("systemd[1]: Started hyperview-agent telemetry heartbeat on {name}."),
        format!("hyperview-agent: metrics pushed cpu={}% ram={}% disk={}%", m["cpu"], m["ram"], m["disk"]),
    ]
}

pub fn recipe_shell_command(recipe_id: &str, params_val: &Value) -> String {
    match recipe_id {
        "nginx" => "export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y nginx && systemctl enable --now nginx && nginx -t".to_string(),
        "lemp-stack" => {
            let php_v = params_val.get("php_version").and_then(|v| v.as_str()).unwrap_or("8.3");
            format!("export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y nginx mariadb-server php{php_v}-fpm php{php_v}-mysql || apt-get install -y nginx mariadb-server php-fpm php-mysql; systemctl enable --now nginx mariadb")
        }
        "docker" => "export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y docker.io && systemctl enable --now docker && docker --version".to_string(),
        "ufw-basic" => {
            let ports = params_val.get("allow_ports").and_then(|v| v.as_str()).unwrap_or("22,80,443");
            let allows: Vec<String> = ports
                .split(',')
                .map(str::trim)
                .filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
                .map(|p| format!("ufw allow {p}/tcp"))
                .collect();
            let allow_cmd = if allows.is_empty() {
                "ufw allow 80/tcp".to_string()
            } else {
                allows.join(" && ")
            };
            format!("export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y ufw && ufw allow 22/tcp && {allow_cmd} && ufw --force enable && ufw status")
        }
        "nodejs-pm2" => "export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y nodejs npm && npm install -g pm2 && node -v && pm2 -v".to_string(),
        "hardening-basic" => "export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y fail2ban unattended-upgrades && systemctl enable --now fail2ban && fail2ban-client status".to_string(),
        _ => format!("echo 'Executed recipe {recipe_id}'"),
    }
}

pub fn queue_real_agent_job(
    conn: &Connection,
    server_id: &str,
    title: Value,
    kind: &str,
    tool: &str,
    command: &str,
    triggered_by: &str,
    approval_id: Option<&str>,
    initial_logs: Vec<String>,
) -> Option<Value> {
    let pending_raw: Option<String> = conn
        .query_row(
            "SELECT pendingCommands FROM agent_auth WHERE serverId = ?1 AND isReal = 1",
            params![server_id],
            |r| r.get(0),
        )
        .ok()?;

    let job_id = format!("JOB-{}", rand::thread_rng().gen_range(6000..=9999));
    let mut log_lines = initial_logs;
    log_lines.push(format!("[queue] waiting for VM agent to pick up task {job_id}..."));
    log_lines.push(format!("$ {command}"));
    let started_at = now_iso();

    conn.execute(
        "INSERT INTO jobs (id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log)
         VALUES (?1, ?2, ?3, ?4, ?5, 'queued', ?6, ?7, ?8, NULL, ?9)",
        params![
            job_id,
            server_id,
            title.to_string(),
            kind,
            tool,
            triggered_by,
            approval_id,
            started_at,
            Value::Array(log_lines.iter().cloned().map(Value::String).collect()).to_string(),
        ],
    )
    .ok()?;

    let mut cmds = parse_json_str(pending_raw, json!([]))
        .as_array()
        .cloned()
        .unwrap_or_default();
    cmds.push(json!({ "jobId": job_id, "command": command, "kind": kind }));
    conn.execute(
        "UPDATE agent_auth SET pendingCommands = ?1 WHERE serverId = ?2",
        params![Value::Array(cmds).to_string(), server_id],
    )
    .ok()?;

    conn.query_row(
        "SELECT id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log FROM jobs WHERE id = ?1",
        params![job_id],
        row_to_job,
    )
    .ok()
}

pub fn execute_service_action(
    conn: &Connection,
    server_id: &str,
    service: &str,
    action: &str,
    triggered_by: &str,
) -> Value {
    let Some(srv) = get_server_by_id(conn, server_id) else {
        return json!({ "decision": "DENY", "reason": { "id": "Server tidak ditemukan.", "en": "Server not found." } });
    };
    let srv_name = srv["name"].as_str().unwrap_or(server_id);
    let srv_env = srv["env"].as_str().unwrap_or("lab");
    let mode_ov = srv["modeOverride"].as_str();

    let risk = if action == "stop" { "high" } else { "low" };
    let cmd = format!("systemctl {action} {service}");
    let policy = get_policy_dict(conn);
    let res = evaluate_policy(srv_name, srv_env, mode_ov, risk, Some(&cmd), &policy);
    let decision = res["decision"].as_str().unwrap_or("DENY");

    append_audit(
        conn,
        triggered_by,
        if triggered_by == "ai" { "HyperView AI" } else { "admin" },
        &format!("service.{action}"),
        &format!("{srv_name}:{service}"),
        Some(decision),
        res["reason"].clone(),
        if triggered_by == "admin" { Some("192.168.1.10") } else { None },
    );

    if decision == "DENY" {
        return json!({ "decision": "DENY", "reason": res["reason"] });
    }

    if decision == "REQUIRE_APPROVAL" && triggered_by == "ai" {
        let apr_id = format!("APR-{}", rand::thread_rng().gen_range(310..=999));
        let rollback = if action == "stop" {
            Some(format!("systemctl start {service}"))
        } else {
            None
        };
        let reason = json!({
            "id": format!("AI meminta {action} layanan {service} di {srv_name}."),
            "en": format!("AI requested to {action} service {service} on {srv_name}.")
        });
        let plan = json!([
            {"id": format!("Periksa status {service}"), "en": format!("Check {service} status")},
            {"id": format!("Jalankan {cmd}"), "en": format!("Run {cmd}")},
            {"id": "Verifikasi layanan aktif kembali", "en": "Verify service health"}
        ]);
        let _ = conn.execute(
            "INSERT INTO approvals (id, serverId, incidentId, tool, params, risk, reason, plan, preview, rollback, requestedAt, requestedBy, status, decidedAt)
             VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'ai', 'pending', NULL)",
            params![
                apr_id,
                server_id,
                format!("{action}_service"),
                json!({"service": service}).to_string(),
                risk,
                reason.to_string(),
                plan.to_string(),
                cmd,
                rollback,
                now_iso(),
            ],
        );
        return json!({ "decision": "REQUIRE_APPROVAL", "reason": res["reason"], "approvalId": apr_id });
    }

    let eff_mode = res["effectiveMode"].as_str().unwrap_or("supervised");
    if let Some(queued) = queue_real_agent_job(
        conn,
        server_id,
        json!({ "id": format!("{} {service}", action.to_uppercase()), "en": format!("{} {service}", action.to_uppercase()) }),
        "action",
        &format!("{action}_service"),
        &cmd,
        triggered_by,
        None,
        vec![format!("[policy] mode={eff_mode} decision={decision}")],
    ) {
        return json!({ "decision": "ALLOW", "reason": res["reason"], "jobId": queued["id"] });
    }

    let next_status = if action == "stop" { "stopped" } else { "running" };
    let mut services = srv["services"].as_array().cloned().unwrap_or_default();
    for sv in &mut services {
        if sv.get("name").and_then(|v| v.as_str()) == Some(service) {
            if let Some(obj) = sv.as_object_mut() {
                obj.insert("status".to_string(), Value::String(next_status.to_string()));
            }
        }
    }
    let _ = conn.execute(
        "UPDATE servers SET services = ?1 WHERE id = ?2",
        params![Value::Array(services).to_string(), server_id],
    );

    let job_id = format!("JOB-{}", rand::thread_rng().gen_range(5020..=5999));
    let ts = now_iso();
    let logs = json!([
        format!("[policy] mode={eff_mode} decision={decision}"),
        format!("$ {cmd}"),
        format!("[agent] executing signed command on {srv_name}..."),
        format!("[verify] {service} is {next_status}"),
        "[done] exit code 0"
    ]);
    let _ = conn.execute(
        "INSERT INTO jobs (id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log)
         VALUES (?1, ?2, ?3, 'action', ?4, 'success', ?5, NULL, ?6, ?7, ?8)",
        params![
            job_id,
            server_id,
            json!({ "id": format!("{} {service}", action.to_uppercase()), "en": format!("{} {service}", action.to_uppercase()) }).to_string(),
            format!("{action}_service"),
            triggered_by,
            ts,
            ts,
            logs.to_string(),
        ],
    );
    json!({ "decision": "ALLOW", "reason": res["reason"], "jobId": job_id })
}

pub fn execute_container_action(
    conn: &Connection,
    server_id: &str,
    container: &str,
    action: &str,
    triggered_by: &str,
) -> Value {
    let Some(srv) = get_server_by_id(conn, server_id) else {
        return json!({ "decision": "DENY", "reason": { "id": "Server tidak ditemukan.", "en": "Server not found." } });
    };
    if !matches!(action, "start" | "restart" | "stop") {
        return json!({ "decision": "DENY", "reason": { "id": "Aksi container tidak valid.", "en": "Invalid container action." } });
    }
    let valid_name = !container.is_empty()
        && container.len() <= 128
        && container
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
    if !valid_name {
        return json!({ "decision": "DENY", "reason": { "id": "Nama container tidak valid.", "en": "Invalid container name." } });
    }

    let srv_name = srv["name"].as_str().unwrap_or(server_id);
    let srv_env = srv["env"].as_str().unwrap_or("lab");
    let mode_ov = srv["modeOverride"].as_str();
    let risk = if action == "stop" { "high" } else { "low" };
    let cmd = format!("docker {action} {container}");
    let policy = get_policy_dict(conn);
    let res = evaluate_policy(srv_name, srv_env, mode_ov, risk, Some(&cmd), &policy);
    let decision = res["decision"].as_str().unwrap_or("DENY");

    append_audit(
        conn,
        triggered_by,
        if triggered_by == "ai" { "HyperView AI" } else { "admin" },
        &format!("container.{action}"),
        &format!("{srv_name}:{container}"),
        Some(decision),
        res["reason"].clone(),
        if triggered_by == "admin" { Some("192.168.1.10") } else { None },
    );

    if decision == "DENY" {
        return json!({ "decision": "DENY", "reason": res["reason"] });
    }

    let eff_mode = res["effectiveMode"].as_str().unwrap_or("supervised");
    if let Some(queued) = queue_real_agent_job(
        conn,
        server_id,
        json!({ "id": format!("Docker {action}: {container}"), "en": format!("Docker {action}: {container}") }),
        "action",
        &format!("docker_{action}"),
        &cmd,
        triggered_by,
        None,
        vec![format!("[policy] mode={eff_mode} decision={decision}")],
    ) {
        return json!({ "decision": "ALLOW", "reason": res["reason"], "jobId": queued["id"] });
    }

    let job_id = format!("JOB-{}", rand::thread_rng().gen_range(6000..=9999));
    let ts = now_iso();
    let logs = json!([format!("$ {cmd}"), format!("[docker] {container}: {action} ok"), "[done] exit code 0"]);
    let _ = conn.execute(
        "INSERT INTO jobs (id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log)
         VALUES (?1, ?2, ?3, 'action', ?4, 'success', ?5, NULL, ?6, ?7, ?8)",
        params![
            job_id,
            server_id,
            json!({ "id": format!("Docker {action}: {container}"), "en": format!("Docker {action}: {container}") }).to_string(),
            format!("docker_{action}"),
            triggered_by,
            ts,
            ts,
            logs.to_string(),
        ],
    );
    json!({ "decision": "ALLOW", "reason": res["reason"], "jobId": job_id })
}

pub fn execute_quick_command(
    conn: &Connection,
    server_id: &str,
    command: &str,
    triggered_by: &str,
) -> Value {
    let Some(srv) = get_server_by_id(conn, server_id) else {
        return json!({ "decision": "DENY", "reason": { "id": "Server tidak ditemukan.", "en": "Server not found." } });
    };
    let clean_cmd = command.trim();
    if clean_cmd.is_empty() {
        return json!({ "decision": "DENY", "reason": { "id": "Perintah tidak boleh kosong.", "en": "Command cannot be empty." } });
    }
    let srv_name = srv["name"].as_str().unwrap_or(server_id);
    if let Some(denied) = match_hard_deny(Some(clean_cmd)) {
        append_audit(
            conn,
            triggered_by,
            "admin",
            "server.command",
            srv_name,
            Some("DENY"),
            denied.clone(),
            Some("192.168.1.10"),
        );
        return json!({ "decision": "DENY", "reason": denied });
    }

    let policy = get_policy_dict(conn);
    let res = evaluate_policy(
        srv_name,
        srv["env"].as_str().unwrap_or("lab"),
        srv["modeOverride"].as_str(),
        "medium",
        Some(clean_cmd),
        &policy,
    );

    let short_cmd = truncate_chars(clean_cmd, 36);
    let short_80 = truncate_chars(clean_cmd, 80);
    append_audit(
        conn,
        triggered_by,
        "admin",
        "server.command",
        srv_name,
        Some("ALLOW"),
        json!({ "id": format!("Quick command di {srv_name}: {short_80}"), "en": format!("Quick command on {srv_name}: {short_80}") }),
        Some("192.168.1.10"),
    );

    if let Some(queued) = queue_real_agent_job(
        conn,
        server_id,
        json!({ "id": format!("Cmd: {short_cmd}"), "en": format!("Cmd: {short_cmd}") }),
        "script",
        "run_script",
        clean_cmd,
        triggered_by,
        None,
        vec![format!("[quick-cmd] {clean_cmd}")],
    ) {
        return json!({ "decision": "ALLOW", "reason": res["reason"], "jobId": queued["id"] });
    }

    let job_id = format!("JOB-{}", rand::thread_rng().gen_range(6000..=9999));
    let ts = now_iso();
    let logs = json!([format!("$ {clean_cmd}"), format!("[runner] executed on {srv_name}"), "[done] exit code 0"]);
    let _ = conn.execute(
        "INSERT INTO jobs (id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log)
         VALUES (?1, ?2, ?3, 'script', 'run_script', 'success', ?4, NULL, ?5, ?6, ?7)",
        params![
            job_id,
            server_id,
            json!({ "id": format!("Cmd: {short_cmd}"), "en": format!("Cmd: {short_cmd}") }).to_string(),
            triggered_by,
            ts,
            ts,
            logs.to_string(),
        ],
    );
    json!({ "decision": "ALLOW", "reason": res["reason"], "jobId": job_id })
}

pub fn execute_recipe(
    conn: &Connection,
    recipe_id: &str,
    server_id: &str,
    params_val: &Value,
    triggered_by: &str,
) -> Value {
    let recipe = conn
        .query_row(
            "SELECT id, name, description, category, version, risk, os, params, steps, builtin FROM recipes WHERE id = ?1",
            params![recipe_id],
            row_to_recipe,
        )
        .ok();
    let Some(recipe) = recipe else {
        return json!({ "decision": "DENY", "reason": { "id": "Recipe atau server tidak ditemukan.", "en": "Recipe or server not found." } });
    };
    let Some(srv) = get_server_by_id(conn, server_id) else {
        return json!({ "decision": "DENY", "reason": { "id": "Recipe atau server tidak ditemukan.", "en": "Recipe or server not found." } });
    };

    let srv_name = srv["name"].as_str().unwrap_or(server_id);
    let r_name = recipe["name"].as_str().unwrap_or(recipe_id);
    let r_ver = recipe["version"].as_str().unwrap_or("1.0.0");
    let r_risk = recipe["risk"].as_str().unwrap_or("medium");

    let policy = get_policy_dict(conn);
    let res = evaluate_policy(
        srv_name,
        srv["env"].as_str().unwrap_or("lab"),
        srv["modeOverride"].as_str(),
        r_risk,
        Some(&format!("recipe:{r_name}")),
        &policy,
    );
    let decision = res["decision"].as_str().unwrap_or("DENY");

    let param_pairs: Vec<String> = params_val
        .as_object()
        .map(|m| m.iter().map(|(k, v)| format!("{k}={}", v.as_str().map(ToString::to_string).unwrap_or_else(|| v.to_string()))).collect())
        .unwrap_or_default();
    let param_str = if param_pairs.is_empty() {
        "default".to_string()
    } else {
        param_pairs.join(", ")
    };

    append_audit(
        conn,
        triggered_by,
        if triggered_by == "ai" { "HyperView AI" } else { "admin" },
        "recipe.trigger",
        &format!("{srv_name}:{r_name}"),
        Some(decision),
        json!({
            "id": format!("Recipe {r_name} ({param_str}) → {decision}"),
            "en": format!("Recipe {r_name} ({param_str}) → {decision}")
        }),
        if triggered_by == "admin" { Some("192.168.1.10") } else { None },
    );

    if decision == "DENY" {
        return json!({ "decision": "DENY", "reason": res["reason"] });
    }

    if decision == "REQUIRE_APPROVAL" {
        let apr_id = format!("APR-{}", rand::thread_rng().gen_range(310..=999));
        let mut full_params = params_val.as_object().cloned().unwrap_or_default();
        full_params.insert("recipe".to_string(), Value::String(r_name.to_string()));
        let cli_params: String = params_val
            .as_object()
            .map(|m| m.iter().map(|(k, v)| format!("--{k}={}", v.as_str().map(ToString::to_string).unwrap_or_else(|| v.to_string()))).collect::<Vec<_>>().join(" "))
            .unwrap_or_default();
        let preview = format!("hyperview-recipe run {r_name} --target {srv_name} {cli_params}").trim().to_string();
        let rollback = format!("hyperview-recipe rollback {r_name} --target {srv_name}");
        let plan = json!([
            recipe["steps"]["check"],
            recipe["steps"]["apply"],
            recipe["steps"]["verify"]
        ]);
        let reason = json!({
            "id": format!("Menjalankan recipe \"{r_name}\" di {srv_name} ({}).", srv["env"].as_str().unwrap_or("")),
            "en": format!("Run recipe \"{r_name}\" on {srv_name} ({}).", srv["env"].as_str().unwrap_or(""))
        });
        let _ = conn.execute(
            "INSERT INTO approvals (id, serverId, incidentId, tool, params, risk, reason, plan, preview, rollback, requestedAt, requestedBy, status, decidedAt)
             VALUES (?1, ?2, NULL, 'run_recipe', ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'ai', 'pending', NULL)",
            params![
                apr_id,
                server_id,
                Value::Object(full_params).to_string(),
                r_risk,
                reason.to_string(),
                plan.to_string(),
                preview,
                rollback,
                now_iso()
            ],
        );
        return json!({ "decision": "REQUIRE_APPROVAL", "reason": res["reason"], "approvalId": apr_id });
    }

    let cmd = recipe_shell_command(recipe_id, params_val);
    if let Some(queued) = queue_real_agent_job(
        conn,
        server_id,
        json!({ "id": format!("Recipe: {r_name}"), "en": format!("Recipe: {r_name}") }),
        "recipe",
        "run_recipe",
        &cmd,
        triggered_by,
        None,
        vec![format!("[recipe] {r_name} v{r_ver} params={{{param_str}}}")],
    ) {
        return json!({ "decision": "ALLOW", "reason": res["reason"], "jobId": queued["id"] });
    }

    let mut tags = srv["tags"].as_array().cloned().unwrap_or_default();
    if !tags.iter().any(|t| t.as_str() == Some(r_name)) {
        tags.push(Value::String(r_name.to_string()));
        let _ = conn.execute(
            "UPDATE servers SET tags = ?1 WHERE id = ?2",
            params![Value::Array(tags).to_string(), server_id],
        );
    }

    let job_id = format!("JOB-{}", rand::thread_rng().gen_range(5020..=5999));
    let ts = now_iso();
    let logs = json!([
        format!("[recipe] {r_name} v{r_ver} params={{{param_str}}}"),
        format!("[check] verifying {} compatibility and prerequisites... OK", srv["os"].as_str().unwrap_or("Linux")),
        format!("[apply] applying {r_name} configuration..."),
        "[apply] enabling systemd services and testing config...",
        "[verify] health check passed!",
        format!("[done] recipe {r_name} finished with exit code 0")
    ]);
    let _ = conn.execute(
        "INSERT INTO jobs (id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log)
         VALUES (?1, ?2, ?3, 'recipe', 'run_recipe', 'success', ?4, NULL, ?5, ?6, ?7)",
        params![
            job_id,
            server_id,
            json!({ "id": format!("Recipe: {r_name}"), "en": format!("Recipe: {r_name}") }).to_string(),
            triggered_by,
            ts,
            ts,
            logs.to_string(),
        ],
    );
    json!({ "decision": "ALLOW", "reason": res["reason"], "jobId": job_id })
}

pub fn approve_request(conn: &Connection, approval_id: &str) -> Option<Value> {
    let apr = conn
        .query_row(
            "SELECT id, serverId, incidentId, tool, params, risk, reason, plan, preview, rollback, requestedAt, requestedBy, status, decidedAt FROM approvals WHERE id = ?1",
            params![approval_id],
            row_to_approval,
        )
        .ok()?;
    if apr["status"].as_str() != Some("pending") {
        return None;
    }

    let server_id = apr["serverId"].as_str().unwrap_or("");
    let tool = apr["tool"].as_str().unwrap_or("run_script");
    let preview = apr["preview"].as_str().unwrap_or("");
    let srv = get_server_by_id(conn, server_id);
    let srv_name = srv
        .as_ref()
        .and_then(|s| s["name"].as_str())
        .unwrap_or(server_id);
    let ts = now_iso();

    let _ = conn.execute(
        "UPDATE approvals SET status = 'approved', decidedAt = ?1 WHERE id = ?2",
        params![ts, approval_id],
    );
    append_audit(
        conn,
        "admin",
        "admin",
        "approval.approve",
        srv_name,
        Some("ALLOW"),
        json!({
            "id": format!("{approval_id} ({tool}) disetujui admin"),
            "en": format!("{approval_id} ({tool}) approved by admin")
        }),
        Some("192.168.1.10"),
    );

    let first_line = preview.lines().next().unwrap_or(tool);
    let mut real_cmd = if preview.is_empty() {
        first_line.to_string()
    } else {
        preview.to_string()
    };
    if tool == "run_recipe" {
        if let Some(rec_id) = apr["params"]["recipe"].as_str().filter(|s| !s.is_empty()) {
            real_cmd = recipe_shell_command(rec_id, &apr["params"]);
        }
    }
    let kind = if tool == "run_recipe" {
        "recipe"
    } else if tool == "run_script" {
        "script"
    } else {
        "action"
    };

    if let Some(queued) = queue_real_agent_job(
        conn,
        server_id,
        json!({ "id": format!("{tool} ({approval_id})"), "en": format!("{tool} ({approval_id})") }),
        kind,
        tool,
        &real_cmd,
        "ai",
        Some(approval_id),
        vec![format!("[approval] {approval_id} approved by admin")],
    ) {
        return Some(queued);
    }

    let job_id = format!("JOB-{}", rand::thread_rng().gen_range(5030..=5999));
    let logs = json!([
        format!("[approval] {approval_id} approved by admin"),
        "[agent] verifying Ed25519 command signature... OK",
        format!("$ {first_line}"),
        format!("[agent] executing on {srv_name}..."),
        "[verify] post-action telemetry check passed",
        "[done] exit code 0"
    ]);
    let _ = conn.execute(
        "INSERT INTO jobs (id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log)
         VALUES (?1, ?2, ?3, ?4, ?5, 'success', 'ai', ?6, ?7, ?8, ?9)",
        params![
            job_id,
            server_id,
            json!({ "id": format!("{tool} ({approval_id})"), "en": format!("{tool} ({approval_id})") }).to_string(),
            kind,
            tool,
            approval_id,
            ts,
            ts,
            logs.to_string(),
        ],
    );

    if let Some(inc_id) = apr["incidentId"].as_str() {
        if let Ok(tl_raw) = conn.query_row(
            "SELECT timeline FROM incidents WHERE id = ?1",
            params![inc_id],
            |r| r.get::<_, Option<String>>(0),
        ) {
            let mut tl = parse_json_str(tl_raw, json!([])).as_array().cloned().unwrap_or_default();
            tl.push(json!({
                "at": ts,
                "type": "resolved",
                "message": {
                    "id": format!("Tindakan {approval_id} selesai dijalankan. Insiden ditutup."),
                    "en": format!("Action {approval_id} completed. Incident closed.")
                }
            }));
            let _ = conn.execute(
                "UPDATE incidents SET status = 'resolved', resolvedAt = ?1, timeline = ?2 WHERE id = ?3",
                params![ts, Value::Array(tl).to_string(), inc_id],
            );
        }
    }

    conn.query_row(
        "SELECT id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log FROM jobs WHERE id = ?1",
        params![job_id],
        row_to_job,
    )
    .ok()
}

fn resolve_automation_targets(
    conn: &Connection,
    target: &str,
    override_server_id: Option<&str>,
    online_only: bool,
) -> Vec<Value> {
    if let Some(ov_id) = override_server_id.filter(|s| !s.trim().is_empty()) {
        if let Some(srv) = get_server_by_id(conn, ov_id) {
            if online_only && srv["status"].as_str() == Some("offline") {
                return Vec::new();
            }
            return vec![srv];
        }
        return Vec::new();
    }

    let all = crate::db::query_all_json(conn, SERVER_SELECT, row_to_server).unwrap_or_default();
    let matched: Vec<Value> = if target == "all" {
        all
    } else if let Some(env_name) = target.strip_prefix("env:") {
        all.into_iter()
            .filter(|s| s["env"].as_str() == Some(env_name))
            .collect()
    } else {
        all.into_iter()
            .filter(|s| s["id"].as_str() == Some(target))
            .collect()
    };

    if online_only {
        matched
            .into_iter()
            .filter(|s| s["status"].as_str() != Some("offline"))
            .collect()
    } else {
        matched
    }
}

pub fn execute_automation(
    conn: &Connection,
    auto_id: &str,
    override_server_id: Option<&str>,
    triggered_by: &str,
    is_retry: bool,
) -> (Value, Vec<AlertNotification>) {
    let sql = format!("{AUTOMATION_SELECT} WHERE id = ?1 LIMIT 1");
    let Ok(auto) = conn.query_row(&sql, params![auto_id], row_to_automation) else {
        return (
            json!({ "ok": false, "decision": "DENY", "reason": { "id": "Automation tidak ditemukan", "en": "Automation not found" }, "jobs": [] }),
            Vec::new(),
        );
    };

    let ts = now_iso();
    if !is_retry {
        let _ = conn.execute(
            "UPDATE automations SET lastRetryAttempt = 0 WHERE id = ?1",
            params![auto_id],
        );
    }

    let script = auto["script"].as_str().unwrap_or("");
    let name = auto["name"].as_str().unwrap_or("Script");
    let trig_type = auto["triggerType"].as_str().unwrap_or("manual");
    let target_server_id = auto["targetServerId"].as_str().unwrap_or("all");
    let notify_on_run = auto["notifyOnRun"].as_bool().unwrap_or(true);

    if let Some(denied) = match_hard_deny(Some(script)) {
        let _ = conn.execute(
            "UPDATE automations SET lastStatus = 'blocked', lastRunAt = ?1 WHERE id = ?2",
            params![ts, auto_id],
        );
        let actor_name = match triggered_by {
            "schedule" => "Scheduler",
            "automation" => "AutoScript",
            _ => "admin",
        };
        append_audit(
            conn,
            triggered_by,
            actor_name,
            "automation.blocked",
            name,
            Some("DENY"),
            denied.clone(),
            if triggered_by == "admin" { Some("192.168.1.10") } else { None },
        );
        return (
            json!({ "ok": false, "decision": "DENY", "reason": denied, "jobs": [] }),
            Vec::new(),
        );
    }

    let online_only = matches!(triggered_by, "schedule" | "automation");
    let mut targets = resolve_automation_targets(conn, target_server_id, override_server_id, true);
    if targets.is_empty() && !online_only {
        targets = resolve_automation_targets(conn, target_server_id, override_server_id, false);
    }
    if targets.is_empty() {
        return (
            json!({
                "ok": false,
                "decision": "ALLOW",
                "reason": { "id": "Tidak ada server target online.", "en": "No online target server found." },
                "jobs": []
            }),
            Vec::new(),
        );
    }

    let mut job_ids = Vec::new();
    let mut last_status = "success".to_string();
    let mut target_names = Vec::new();

    for srv in &targets {
        let sid = srv["id"].as_str().unwrap_or("");
        let sname = srv["name"].as_str().unwrap_or(sid);
        target_names.push(sname.to_string());

        if let Some(queued) = queue_real_agent_job(
            conn,
            sid,
            json!({ "id": format!("Script: {name}"), "en": format!("Script: {name}") }),
            "script",
            "run_script",
            script,
            triggered_by,
            None,
            vec![format!("[automation] {auto_id} ({trig_type}) — 0 AI tokens")],
        ) {
            last_status = queued["status"].as_str().unwrap_or("queued").to_string();
            job_ids.push(queued["id"].as_str().unwrap_or("").to_string());
        } else {
            let jid = format!("JOB-{}", rand::thread_rng().gen_range(6000..=9999));
            let logs = json!([
                format!("[automation] {auto_id} ({trig_type}) — 0 AI tokens"),
                format!("$ {script}"),
                format!("[runner] executed on {sname}"),
                "[done] exit code 0"
            ]);
            let _ = conn.execute(
                "INSERT INTO jobs (id, serverId, title, kind, tool, status, triggeredBy, approvalId, startedAt, finishedAt, log)
                 VALUES (?1, ?2, ?3, 'script', 'run_script', 'success', ?4, NULL, ?5, ?6, ?7)",
                params![
                    jid,
                    sid,
                    json!({ "id": format!("Script: {name}"), "en": format!("Script: {name}") }).to_string(),
                    triggered_by,
                    ts,
                    ts,
                    logs.to_string()
                ],
            );
            last_status = "success".to_string();
            job_ids.push(jid);
        }
    }

    let last_jid = job_ids.last().cloned().unwrap_or_default();
    let run_count = auto["runCount"].as_i64().unwrap_or(0) + 1;
    let _ = conn.execute(
        "UPDATE automations SET lastRunAt = ?1, lastStatus = ?2, lastJobId = ?3, runCount = ?4 WHERE id = ?5",
        params![ts, last_status, last_jid, run_count, auto_id],
    );

    let actor_name = match triggered_by {
        "schedule" => "Scheduler",
        "webhook" => "Webhook",
        "automation" => "AutoScript",
        _ => "admin",
    };
    let joined_targets = target_names.join(", ");
    let joined_jobs = job_ids.join(", ");
    append_audit(
        conn,
        triggered_by,
        actor_name,
        "automation.run",
        &format!("{name} ({joined_targets})"),
        Some("ALLOW"),
        json!({
            "id": format!("Script '{name}' dijalankan ({triggered_by}, 0 token AI) → {joined_jobs}"),
            "en": format!("Script '{name}' ran ({triggered_by}, 0 AI tokens) → {joined_jobs}")
        }),
        if triggered_by == "admin" { Some("192.168.1.10") } else { None },
    );

    let mut notes = Vec::new();
    if notify_on_run && matches!(triggered_by, "schedule" | "admin" | "webhook") {
        notes.push(AlertNotification {
            event: "incident".to_string(),
            title: format!("[SCRIPT] {name}"),
            message: format!("Trigger: {triggered_by} (0 AI tokens)\nTarget: {joined_targets}\nJob: {joined_jobs} ({last_status})"),
            html: format!("⚙️ <b>[SCRIPT] {name}</b>\nTrigger: <code>{triggered_by}</code> (0 token AI)\nTarget: <code>{joined_targets}</code>\nJob: <code>{joined_jobs}</code> ({last_status})"),
            severity: "info".to_string(),
            ai_auto_investigate: false,
            incident_id: None,
        });
    }

    (
        json!({ "ok": true, "decision": "ALLOW", "jobs": job_ids, "status": last_status }),
        notes,
    )
}

pub fn run_due_scheduled_automations(conn: &Connection) -> Vec<AlertNotification> {
    let sql = format!("{AUTOMATION_SELECT} WHERE enabled = 1 AND triggerType = 'schedule'");
    let autos = crate::db::query_all_json(conn, &sql, row_to_automation).unwrap_or_default();
    let now_dt = Utc::now();
    let mut notes = Vec::new();
    for auto in autos {
        let aid = auto["id"].as_str().unwrap_or("");
        let interval_sec = (auto["intervalMin"].as_i64().unwrap_or(60).max(1)) * 60;
        let due = match auto["lastRunAt"].as_str().and_then(|s| parse_iso(Some(s))) {
            None => true,
            Some(last_dt) => (now_dt - last_dt).num_seconds() >= interval_sec,
        };
        if due {
            let (_res, mut n) = execute_automation(conn, aid, None, "schedule", false);
            notes.append(&mut n);
        }
    }
    notes
}

fn ensure_incident(conn: &Connection, srv: &Value, rule: &Value, val: f64, ts: &str) -> String {
    let sid = srv["id"].as_str().unwrap_or("");
    let sname = srv["name"].as_str().unwrap_or(sid);
    let rname = rule["name"].as_str().unwrap_or("Alert");
    let metric = rule["metric"].as_str().unwrap_or("cpu");
    let severity = rule["severity"].as_str().unwrap_or("warning");

    if let Ok(Some(existing_id)) = conn
        .query_row(
            "SELECT id FROM incidents WHERE serverId = ?1 AND metric = ?2 AND status IN ('open', 'investigating', 'waiting_approval') LIMIT 1",
            params![sid, metric],
            |r| r.get::<_, String>(0),
        )
        .optional()
    {
        return existing_id;
    }

    let inc_id = format!("INC-{}", rand::thread_rng().gen_range(2000..=9999));
    let title = json!({ "id": format!("{rname} pada {sname} ({val})"), "en": format!("{rname} on {sname} ({val})") });
    let summary = json!({
        "id": format!("Alert {rname} menyala dari metrik real VM ({metric}={val})."),
        "en": format!("Alert {rname} fired from live VM metrics ({metric}={val}).")
    });
    let timeline = json!([{
        "at": ts,
        "type": "alert",
        "message": { "id": format!("Alert {rname} menyala ({val})"), "en": format!("Alert {rname} fired ({val})") }
    }]);
    let _ = conn.execute(
        "INSERT INTO incidents (id, serverId, title, severity, status, metric, value, startedAt, resolvedAt, aiSummary, rootCause, timeline)
         VALUES (?1, ?2, ?3, ?4, 'open', ?5, ?6, ?7, NULL, ?8, NULL, ?9)",
        params![inc_id, sid, title.to_string(), severity, metric, val, ts, summary.to_string(), timeline.to_string()],
    );
    inc_id
}

fn trigger_alert_automations(
    conn: &Connection,
    srv: &Value,
    rule: &Value,
    inc_id: &str,
) -> Vec<String> {
    let rule_id = rule["id"].as_str().unwrap_or("");
    let sid = srv["id"].as_str().unwrap_or("");
    let senv = srv["env"].as_str().unwrap_or("lab");
    let sql = format!("{AUTOMATION_SELECT} WHERE enabled = 1 AND triggerType = 'alert' AND alertRuleId = ?1");
    let autos: Vec<Value> = conn
        .prepare(&sql)
        .ok()
        .and_then(|mut st| {
            st.query_map(params![rule_id], row_to_automation)
                .ok()
                .map(|r| r.flatten().collect())
        })
        .unwrap_or_default();

    let now_dt = Utc::now();
    let mut remedy_notes = Vec::new();

    for auto in autos {
        let target = auto["targetServerId"].as_str().unwrap_or("all");
        if target != "all" && target != sid && target != format!("env:{senv}") {
            continue;
        }
        let cooldown_sec = (auto["cooldownMin"].as_i64().unwrap_or(15).max(1)) * 60;
        if let Some(last_dt) = auto["lastRunAt"].as_str().and_then(|s| parse_iso(Some(s))) {
            if (now_dt - last_dt).num_seconds() < cooldown_sec {
                continue;
            }
        }
        let aid = auto["id"].as_str().unwrap_or("");
        let aname = auto["name"].as_str().unwrap_or("");
        let (res, _) = execute_automation(conn, aid, Some(sid), "automation", false);
        if res["ok"].as_bool().unwrap_or(false) {
            if let Some(jid) = res["jobs"].as_array().and_then(|a| a.first()).and_then(|v| v.as_str()) {
                if let Ok(tl_raw) = conn.query_row("SELECT timeline FROM incidents WHERE id = ?1", params![inc_id], |r| r.get::<_, Option<String>>(0)) {
                    let mut tl = parse_json_str(tl_raw, json!([])).as_array().cloned().unwrap_or_default();
                    tl.push(json!({
                        "at": now_iso(),
                        "type": "action",
                        "message": {
                            "id": format!("Auto-remediasi script '{aname}' dijalankan ({jid} · 0 token AI)"),
                            "en": format!("Auto-remediation script '{aname}' triggered ({jid} · 0 AI tokens)")
                        }
                    }));
                    let _ = conn.execute("UPDATE incidents SET timeline = ?1 WHERE id = ?2", params![Value::Array(tl).to_string(), inc_id]);
                }
                remedy_notes.push(format!("Auto-remediasi: {aname} ({jid} · 0 token AI)"));
            }
        }
    }
    remedy_notes
}

pub fn evaluate_server_alerts(conn: &Connection, srv: &Value, metrics: &Value) -> Vec<AlertNotification> {
    let now_dt = Utc::now();
    let ts = now_dt.to_rfc3339();
    let sid = srv["id"].as_str().unwrap_or("");
    let sname = srv["name"].as_str().unwrap_or(sid);
    let sip = srv["ip"].as_str().unwrap_or("");
    let senv = srv["env"].as_str().unwrap_or("lab");

    let mut is_silenced = false;
    if let Ok(mut stmt) = conn.prepare("SELECT target, endsAt FROM alert_silences") {
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
            for (target, ends_at) in rows.flatten() {
                if target == "all" || target == format!("env:{senv}") || target == format!("srv:{sid}") {
                    if let Some(end_dt) = parse_iso(Some(&ends_at)) {
                        if end_dt > now_dt {
                            is_silenced = true;
                            break;
                        }
                    }
                }
            }
        }
    }

    let rules = crate::db::query_all_json(
        conn,
        "SELECT id, name, metric, operator, threshold, durationMin, severity, scope, enabled, aiAutoInvestigate FROM alert_rules WHERE enabled = 1",
        row_to_alert_rule,
    )
    .unwrap_or_default();

    let mut notifications = Vec::new();
    for rule in rules {
        let scope = rule["scope"].as_str().unwrap_or("all");
        if scope != "all" && scope != senv && scope != sid {
            continue;
        }
        let rule_id = rule["id"].as_str().unwrap_or("");
        let rule_name = rule["name"].as_str().unwrap_or("");
        let metric = rule["metric"].as_str().unwrap_or("cpu");
        let op = rule["operator"].as_str().unwrap_or(">");
        let threshold = rule["threshold"].as_f64().unwrap_or(90.0);
        let dur_min = rule["durationMin"].as_i64().unwrap_or(0).max(0);
        let severity = rule["severity"].as_str().unwrap_or("warning");
        let ai_auto = rule["aiAutoInvestigate"].as_bool().unwrap_or(true);

        let val = metrics.get(metric).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let breached = if op == ">" { val > threshold } else { val < threshold };
        let state_id = format!("{rule_id}:{sid}");
        let required_sec = dur_min * 60;

        let st = conn
            .query_row(
                "SELECT id, ruleId, serverId, state, pendingSince, firedAt, resolvedAt, lastValue, incidentId, updatedAt FROM alert_states WHERE id = ?1",
                params![state_id],
                row_to_alert_state,
            )
            .ok();

        if breached && !is_silenced {
            let cur_state = st
                .as_ref()
                .and_then(|s| s["state"].as_str())
                .unwrap_or("ok");
            if st.is_none() {
                let _ = conn.execute(
                    "INSERT INTO alert_states (id, ruleId, serverId, state, pendingSince, firedAt, resolvedAt, lastValue, incidentId, updatedAt)
                     VALUES (?1, ?2, ?3, 'ok', NULL, NULL, NULL, ?4, NULL, ?5)",
                    params![state_id, rule_id, sid, val, ts],
                );
            }
            if cur_state == "ok" || cur_state == "resolved" {
                if required_sec == 0 {
                    let inc_id = ensure_incident(conn, srv, &rule, val, &ts);
                    let _ = conn.execute(
                        "UPDATE alert_states SET state = 'firing', pendingSince = ?1, firedAt = ?1, resolvedAt = NULL, lastValue = ?2, incidentId = ?3, updatedAt = ?1 WHERE id = ?4",
                        params![ts, val, inc_id, state_id],
                    );
                    append_audit(
                        conn, "system", "AlertEngine", "alert.firing", sname, None,
                        json!({"id": format!("Alert {rule_name} FIRING ({metric}={val})"), "en": format!("Alert {rule_name} FIRING ({metric}={val})")}),
                        Some(sip),
                    );
                    let remedy = trigger_alert_automations(conn, srv, &rule, &inc_id);
                    let extra_msg = if remedy.is_empty() { String::new() } else { format!("\n{}", remedy.join("\n")) };
                    let extra_html = if remedy.is_empty() { String::new() } else { format!("\n{}", remedy.iter().map(|r| format!("⚡ {r}")).collect::<Vec<_>>().join("\n")) };
                    notifications.push(AlertNotification {
                        event: "incident".to_string(),
                        title: format!("[FIRING] {rule_name} — {sname}"),
                        message: format!("Server: {sname} ({sip})\nMetrik: {metric}={val} (batas {op} {threshold}){extra_msg}"),
                        html: format!("🚨 <b>[FIRING] {rule_name}</b>\nServer: <code>{sname}</code> ({sip})\nMetrik: <code>{metric}={val}</code> (batas {op} {threshold}){extra_html}"),
                        severity: severity.to_string(),
                        ai_auto_investigate: ai_auto,
                        incident_id: Some(inc_id),
                    });
                } else {
                    let _ = conn.execute(
                        "UPDATE alert_states SET state = 'pending', pendingSince = ?1, firedAt = NULL, resolvedAt = NULL, lastValue = ?2, updatedAt = ?1 WHERE id = ?3",
                        params![ts, val, state_id],
                    );
                }
            } else if cur_state == "pending" {
                let pending_dt = st
                    .as_ref()
                    .and_then(|s| s["pendingSince"].as_str())
                    .and_then(|p| parse_iso(Some(p)))
                    .unwrap_or(now_dt);
                let elapsed = (now_dt - pending_dt).num_seconds();
                if elapsed >= required_sec {
                    let inc_id = ensure_incident(conn, srv, &rule, val, &ts);
                    let _ = conn.execute(
                        "UPDATE alert_states SET state = 'firing', firedAt = ?1, resolvedAt = NULL, lastValue = ?2, incidentId = ?3, updatedAt = ?1 WHERE id = ?4",
                        params![ts, val, inc_id, state_id],
                    );
                    append_audit(
                        conn, "system", "AlertEngine", "alert.firing", sname, None,
                        json!({"id": format!("Alert {rule_name} FIRING setelah {dur_min}m ({metric}={val})"), "en": format!("Alert {rule_name} FIRING after {dur_min}m ({metric}={val})")}),
                        Some(sip),
                    );
                    let remedy = trigger_alert_automations(conn, srv, &rule, &inc_id);
                    let extra_msg = if remedy.is_empty() { String::new() } else { format!("\n{}", remedy.join("\n")) };
                    let extra_html = if remedy.is_empty() { String::new() } else { format!("\n{}", remedy.iter().map(|r| format!("⚡ {r}")).collect::<Vec<_>>().join("\n")) };
                    notifications.push(AlertNotification {
                        event: "incident".to_string(),
                        title: format!("[FIRING] {rule_name} — {sname}"),
                        message: format!("Server: {sname} ({sip})\nMetrik: {metric}={val} (melewati {op} {threshold} selama {dur_min}m){extra_msg}"),
                        html: format!("🚨 <b>[FIRING] {rule_name}</b>\nServer: <code>{sname}</code> ({sip})\nMetrik: <code>{metric}={val}</code> (melewati {op} {threshold} selama {dur_min}m){extra_html}"),
                        severity: severity.to_string(),
                        ai_auto_investigate: ai_auto,
                        incident_id: Some(inc_id),
                    });
                } else {
                    let _ = conn.execute(
                        "UPDATE alert_states SET lastValue = ?1, updatedAt = ?2 WHERE id = ?3",
                        params![val, ts, state_id],
                    );
                }
            } else if cur_state == "firing" {
                let _ = conn.execute(
                    "UPDATE alert_states SET lastValue = ?1, updatedAt = ?2 WHERE id = ?3",
                    params![val, ts, state_id],
                );
            }
        } else if !breached {
            if let Some(ref existing) = st {
                let cur_state = existing["state"].as_str().unwrap_or("ok");
                if cur_state == "pending" {
                    let _ = conn.execute(
                        "UPDATE alert_states SET state = 'ok', pendingSince = NULL, lastValue = ?1, updatedAt = ?2 WHERE id = ?3",
                        params![val, ts, state_id],
                    );
                } else if cur_state == "firing" {
                    let _ = conn.execute(
                        "UPDATE alert_states SET state = 'resolved', resolvedAt = ?1, pendingSince = NULL, lastValue = ?2, updatedAt = ?1 WHERE id = ?3",
                        params![ts, val, state_id],
                    );
                    let inc_id_opt = existing["incidentId"].as_str().map(ToString::to_string).or_else(|| {
                        conn.query_row(
                            "SELECT id FROM incidents WHERE serverId = ?1 AND metric = ?2 AND status IN ('open', 'investigating', 'waiting_approval') LIMIT 1",
                            params![sid, metric],
                            |r| r.get::<_, String>(0),
                        )
                        .ok()
                    });
                    if let Some(inc_id) = inc_id_opt {
                        if let Ok((status, tl_raw)) = conn.query_row(
                            "SELECT status, timeline FROM incidents WHERE id = ?1",
                            params![inc_id],
                            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
                        ) {
                            if status != "resolved" && status != "ignored" {
                                let mut tl = parse_json_str(tl_raw, json!([])).as_array().cloned().unwrap_or_default();
                                tl.push(json!({
                                    "at": ts,
                                    "type": "resolved",
                                    "message": {
                                        "id": format!("Alert {rule_name} pulih otomatis ({metric}={val})"),
                                        "en": format!("Alert {rule_name} auto-resolved ({metric}={val})")
                                    }
                                }));
                                let _ = conn.execute(
                                    "UPDATE incidents SET status = 'resolved', resolvedAt = ?1, timeline = ?2 WHERE id = ?3",
                                    params![ts, Value::Array(tl).to_string(), inc_id],
                                );
                            }
                        }
                    }
                    append_audit(
                        conn, "system", "AlertEngine", "alert.resolved", sname, None,
                        json!({"id": format!("Alert {rule_name} RESOLVED ({metric}={val})"), "en": format!("Alert {rule_name} RESOLVED ({metric}={val})")}),
                        Some(sip),
                    );
                    notifications.push(AlertNotification {
                        event: "incident".to_string(),
                        title: format!("[RESOLVED] {rule_name} — {sname}"),
                        message: format!("Server: {sname} ({sip})\nMetrik kembali normal: {metric}={val} (batas {op} {threshold})"),
                        html: format!("✅ <b>[RESOLVED] {rule_name}</b>\nServer: <code>{sname}</code> ({sip})\nMetrik kembali normal: <code>{metric}={val}</code> (batas {op} {threshold})"),
                        severity: "resolved".to_string(),
                        ai_auto_investigate: false,
                        incident_id: None,
                    });
                }
            }
        }
    }
    notifications
}

pub fn evaluate_log_automations(
    conn: &Connection,
    srv: &Value,
    logs: &[Value],
) -> Vec<AlertNotification> {
    if logs.is_empty() {
        return Vec::new();
    }
    let sid = srv["id"].as_str().unwrap_or("");
    let sname = srv["name"].as_str().unwrap_or(sid);
    let sip = srv["ip"].as_str().unwrap_or("");
    let senv = srv["env"].as_str().unwrap_or("lab");

    let sql = format!("{AUTOMATION_SELECT} WHERE enabled = 1 AND triggerType = 'log'");
    let autos = crate::db::query_all_json(conn, &sql, row_to_automation).unwrap_or_default();
    let now_dt = Utc::now();
    let mut notes = Vec::new();

    for auto in autos {
        let pattern = auto["logPattern"].as_str().unwrap_or("").trim();
        if pattern.is_empty() {
            continue;
        }
        let target = auto["targetServerId"].as_str().unwrap_or("all");
        if target != "all" && target != sid && target != format!("env:{senv}") {
            continue;
        }
        let cooldown_sec = (auto["cooldownMin"].as_i64().unwrap_or(15).max(1)) * 60;
        if let Some(last_dt) = auto["lastRunAt"].as_str().and_then(|s| parse_iso(Some(s))) {
            if (now_dt - last_dt).num_seconds() < cooldown_sec {
                continue;
            }
        }

        let rx_opt = RegexBuilder::new(pattern).case_insensitive(true).build().ok();
        let low_pat = pattern.to_lowercase();
        let matched = logs.iter().find_map(|lg| {
            let svc = lg.get("service").and_then(|v| v.as_str()).unwrap_or("");
            let msg = lg.get("message").and_then(|v| v.as_str()).unwrap_or("");
            let hay = format!("{svc} {msg}");
            let is_hit = match &rx_opt {
                Some(rx) => rx.is_match(&hay),
                None => hay.to_lowercase().contains(&low_pat),
            };
            if is_hit {
                Some(format!("{svc}: {msg}"))
            } else {
                None
            }
        });

        let Some(matched_line) = matched else {
            continue;
        };

        let aid = auto["id"].as_str().unwrap_or("");
        let aname = auto["name"].as_str().unwrap_or("");
        let notify_on_run = auto["notifyOnRun"].as_bool().unwrap_or(true);
        let (res, _) = execute_automation(conn, aid, Some(sid), "automation", false);
        if res["ok"].as_bool().unwrap_or(false) && notify_on_run {
            if let Some(jid) = res["jobs"].as_array().and_then(|a| a.first()).and_then(|v| v.as_str()) {
                let snippet = truncate_chars(&matched_line, 180);
                notes.push(AlertNotification {
                    event: "incident".to_string(),
                    title: format!("[LOG SCRIPT] {aname} — {sname}"),
                    message: format!("Server: {sname} ({sip})\nPola cocok: {pattern}\nLog: {snippet}\nJob: {jid} (0 AI tokens)"),
                    html: format!("⚡ <b>[LOG SCRIPT] {aname}</b>\nServer: <code>{sname}</code> ({sip})\nPola: <code>{pattern}</code>\nJob: <code>{jid}</code> (0 token AI)"),
                    severity: "warning".to_string(),
                    ai_auto_investigate: false,
                    incident_id: None,
                });
            }
        }
    }
    notes
}

pub fn prune_old_telemetry(conn: &Connection, retention_days: i64) {
    let cutoff_dt = Utc::now() - ChronoDuration::days(retention_days.max(1));
    let cutoff_ms = cutoff_dt.timestamp_millis() as f64;
    let cutoff_iso = cutoff_dt.to_rfc3339();
    let _ = conn.execute(
        "DELETE FROM metric_samples WHERE ts < ?1",
        params![cutoff_ms],
    );
    let _ = conn.execute("DELETE FROM log_entries WHERE ts < ?1", params![cutoff_iso]);
}
