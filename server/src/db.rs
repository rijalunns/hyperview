use crate::security::{encrypt_channel_config, hash_password};
use crate::state::{now_iso, parse_json_str, short_hex, DbPool};
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, Connection, Row};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::Path;

pub fn create_pool(db_path: &Path) -> Result<DbPool, String> {
    if let Some(parent) = db_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed creating data dir: {e}"))?;
        }
    }
    let manager = SqliteConnectionManager::file(db_path).with_init(|c| {
        c.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = OFF;",
        )
    });
    r2d2::Pool::builder()
        .max_size(12)
        .build(manager)
        .map_err(|e| format!("Failed creating SQLite pool: {e}"))
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS servers (
            id VARCHAR(32) PRIMARY KEY,
            name VARCHAR(128),
            hostname VARCHAR(256),
            ip VARCHAR(64),
            os VARCHAR(128),
            provider VARCHAR(32),
            env VARCHAR(32),
            status VARCHAR(32),
            location VARCHAR(256),
            agentVersion VARCHAR(32) DEFAULT '0.1.0',
            uptimeSec INTEGER DEFAULT 0,
            cpuCores INTEGER DEFAULT 2,
            ramTotalGb INTEGER DEFAULT 4,
            diskTotalGb INTEGER DEFAULT 40,
            metrics JSON DEFAULT '{}',
            tags JSON DEFAULT '[]',
            lastSeen VARCHAR(64),
            modeOverride VARCHAR(32),
            services JSON DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS ix_servers_name ON servers(name);

        CREATE TABLE IF NOT EXISTS incidents (
            id VARCHAR(32) PRIMARY KEY,
            serverId VARCHAR(32),
            title JSON,
            severity VARCHAR(32),
            status VARCHAR(32),
            metric VARCHAR(32),
            value FLOAT DEFAULT 0,
            startedAt VARCHAR(64),
            resolvedAt VARCHAR(64),
            aiSummary JSON,
            rootCause JSON,
            timeline JSON DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS ix_incidents_serverId ON incidents(serverId);

        CREATE TABLE IF NOT EXISTS approvals (
            id VARCHAR(32) PRIMARY KEY,
            serverId VARCHAR(32),
            incidentId VARCHAR(32),
            tool VARCHAR(64),
            params JSON DEFAULT '{}',
            risk VARCHAR(32),
            reason JSON,
            plan JSON DEFAULT '[]',
            preview TEXT,
            rollback TEXT,
            requestedAt VARCHAR(64),
            requestedBy VARCHAR(32) DEFAULT 'ai',
            status VARCHAR(32) DEFAULT 'pending',
            decidedAt VARCHAR(64)
        );
        CREATE INDEX IF NOT EXISTS ix_approvals_serverId ON approvals(serverId);

        CREATE TABLE IF NOT EXISTS jobs (
            id VARCHAR(32) PRIMARY KEY,
            serverId VARCHAR(32),
            title JSON,
            kind VARCHAR(32),
            tool VARCHAR(64),
            status VARCHAR(32),
            triggeredBy VARCHAR(32),
            approvalId VARCHAR(32),
            startedAt VARCHAR(64),
            finishedAt VARCHAR(64),
            log JSON DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS ix_jobs_serverId ON jobs(serverId);

        CREATE TABLE IF NOT EXISTS recipes (
            id VARCHAR(64) PRIMARY KEY,
            name VARCHAR(128),
            description JSON,
            category VARCHAR(32),
            version VARCHAR(32),
            risk VARCHAR(32),
            os JSON DEFAULT '[]',
            params JSON DEFAULT '[]',
            steps JSON,
            builtin BOOLEAN DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS reports (
            id VARCHAR(32) PRIMARY KEY,
            type VARCHAR(32),
            title JSON,
            periodStart VARCHAR(64),
            periodEnd VARCHAR(64),
            createdAt VARCHAR(64),
            summary JSON,
            highlights JSON DEFAULT '[]',
            content JSON
        );

        CREATE TABLE IF NOT EXISTS alert_rules (
            id VARCHAR(32) PRIMARY KEY,
            name VARCHAR(128),
            metric VARCHAR(32),
            operator VARCHAR(8),
            threshold FLOAT,
            durationMin INTEGER,
            severity VARCHAR(32),
            scope VARCHAR(64),
            enabled BOOLEAN DEFAULT 1,
            aiAutoInvestigate BOOLEAN DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS alert_states (
            id VARCHAR(96) PRIMARY KEY,
            ruleId VARCHAR(32),
            serverId VARCHAR(32),
            state VARCHAR(16) DEFAULT 'ok',
            pendingSince VARCHAR(64),
            firedAt VARCHAR(64),
            resolvedAt VARCHAR(64),
            lastValue FLOAT DEFAULT 0.0,
            incidentId VARCHAR(32),
            updatedAt VARCHAR(64)
        );
        CREATE INDEX IF NOT EXISTS ix_alert_states_ruleId ON alert_states(ruleId);
        CREATE INDEX IF NOT EXISTS ix_alert_states_serverId ON alert_states(serverId);

        CREATE TABLE IF NOT EXISTS audit_log (
            id VARCHAR(32) PRIMARY KEY,
            at VARCHAR(64),
            actor VARCHAR(32),
            actorName VARCHAR(64),
            action VARCHAR(128),
            target VARCHAR(128),
            decision VARCHAR(32),
            detail JSON,
            ip VARCHAR(64)
        );
        CREATE INDEX IF NOT EXISTS ix_audit_log_at ON audit_log(at);

        CREATE TABLE IF NOT EXISTS ai_providers (
            id VARCHAR(64) PRIMARY KEY,
            name VARCHAR(128),
            type VARCHAR(64),
            baseUrl VARCHAR(512),
            model VARCHAR(256),
            apiKeyEncrypted TEXT DEFAULT '',
            apiKeyMasked VARCHAR(64) DEFAULT 'sk-...demo',
            role VARCHAR(32) DEFAULT 'both',
            supportsTools BOOLEAN DEFAULT 1,
            isDefault BOOLEAN DEFAULT 0,
            status VARCHAR(32) DEFAULT 'untested',
            tokensToday INTEGER DEFAULT 0,
            costTodayUsd FLOAT DEFAULT 0.0
        );

        CREATE TABLE IF NOT EXISTS notification_channels (
            id VARCHAR(64) PRIMARY KEY,
            type VARCHAR(32),
            enabled BOOLEAN DEFAULT 0,
            available BOOLEAN DEFAULT 0,
            config JSON DEFAULT '{}',
            events JSON DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS policy_settings (
            id VARCHAR(32) PRIMARY KEY,
            globalMode VARCHAR(32) DEFAULT 'supervised',
            envModes JSON DEFAULT '{}',
            supervisedMatrix JSON DEFAULT '{}',
            rateLimitPerHour INTEGER DEFAULT 10,
            circuitBreakerFailures INTEGER DEFAULT 2,
            maintenanceWindow JSON DEFAULT '{}',
            autoSnapshotBeforeHigh BOOLEAN DEFAULT 1,
            hardDeny JSON DEFAULT '[]',
            killSwitch BOOLEAN DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS chat_sessions (
            id VARCHAR(64) PRIMARY KEY,
            title VARCHAR(256),
            createdAt VARCHAR(64),
            targetServerId VARCHAR(32),
            messages JSON DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS uptime_monitors (
            id VARCHAR(32) PRIMARY KEY,
            name VARCHAR(128),
            type VARCHAR(16) DEFAULT 'http',
            target VARCHAR(512),
            intervalSec INTEGER DEFAULT 60,
            status VARCHAR(24) DEFAULT 'up',
            latencyMs INTEGER DEFAULT 0,
            statusCode INTEGER,
            sslDaysLeft INTEGER,
            sslIssuer VARCHAR(256),
            uptimePct FLOAT DEFAULT 100.0,
            lastChecked VARCHAR(64),
            lastError TEXT,
            history JSON DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS alert_silences (
            id VARCHAR(32) PRIMARY KEY,
            target VARCHAR(64),
            targetLabel VARCHAR(128),
            reason VARCHAR(512),
            startsAt VARCHAR(64),
            endsAt VARCHAR(64),
            createdBy VARCHAR(64) DEFAULT 'admin'
        );

        CREATE TABLE IF NOT EXISTS log_entries (
            id VARCHAR(32) PRIMARY KEY,
            ts VARCHAR(64),
            serverId VARCHAR(32),
            serverName VARCHAR(128),
            service VARCHAR(64),
            level VARCHAR(16),
            message TEXT
        );
        CREATE INDEX IF NOT EXISTS ix_log_entries_ts ON log_entries(ts);
        CREATE INDEX IF NOT EXISTS ix_log_entries_serverId ON log_entries(serverId);
        CREATE INDEX IF NOT EXISTS ix_log_entries_service ON log_entries(service);
        CREATE INDEX IF NOT EXISTS ix_log_entries_level ON log_entries(level);

        CREATE TABLE IF NOT EXISTS agent_auth (
            serverId VARCHAR(32) PRIMARY KEY,
            agentToken VARCHAR(128) UNIQUE,
            isReal BOOLEAN DEFAULT 1,
            latestProcesses JSON DEFAULT '[]',
            latestContainers JSON DEFAULT '[]',
            pendingCommands JSON DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS metric_samples (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            serverId VARCHAR(32),
            ts FLOAT,
            cpu FLOAT DEFAULT 0,
            ram FLOAT DEFAULT 0,
            disk FLOAT DEFAULT 0,
            swap FLOAT DEFAULT 0,
            load1 FLOAT DEFAULT 0,
            netIn FLOAT DEFAULT 0,
            netOut FLOAT DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS ix_metric_samples_serverId ON metric_samples(serverId);
        CREATE INDEX IF NOT EXISTS ix_metric_samples_ts ON metric_samples(ts);

        CREATE TABLE IF NOT EXISTS automations (
            id VARCHAR(32) PRIMARY KEY,
            name VARCHAR(128),
            description TEXT DEFAULT '',
            script TEXT,
            targetServerId VARCHAR(64) DEFAULT 'all',
            triggerType VARCHAR(24) DEFAULT 'manual',
            intervalMin INTEGER DEFAULT 60,
            alertRuleId VARCHAR(32),
            logPattern VARCHAR(256),
            webhookToken VARCHAR(64),
            cooldownMin INTEGER DEFAULT 15,
            retryCount INTEGER DEFAULT 0,
            lastRetryAttempt INTEGER DEFAULT 0,
            enabled BOOLEAN DEFAULT 1,
            notifyOnRun BOOLEAN DEFAULT 1,
            lastRunAt VARCHAR(64),
            lastStatus VARCHAR(24),
            lastJobId VARCHAR(32),
            runCount INTEGER DEFAULT 0,
            createdAt VARCHAR(64)
        );

        CREATE TABLE IF NOT EXISTS users (
            id VARCHAR(32) PRIMARY KEY,
            username VARCHAR(64) UNIQUE,
            email VARCHAR(128) DEFAULT 'admin@hyperview.local',
            role VARCHAR(32) DEFAULT 'admin',
            passwordHash VARCHAR(256),
            createdAt VARCHAR(64)
        );
        "#,
    )
}

pub fn ensure_schema_upgrades(conn: &Connection) -> rusqlite::Result<()> {
    let mut existing_auto = HashSet::new();
    {
        let mut stmt = conn.prepare("PRAGMA table_info(automations)")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
        for col in rows.flatten() {
            existing_auto.insert(col);
        }
    }
    let auto_cols = [
        ("logPattern", "VARCHAR(256)"),
        ("webhookToken", "VARCHAR(64)"),
        ("retryCount", "INTEGER DEFAULT 0"),
        ("lastRetryAttempt", "INTEGER DEFAULT 0"),
    ];
    for (col_name, col_type) in auto_cols {
        if !existing_auto.contains(col_name) {
            let sql = format!("ALTER TABLE automations ADD COLUMN {col_name} {col_type}");
            conn.execute(&sql, [])?;
        }
    }

    let mut existing_auth = HashSet::new();
    {
        let mut stmt = conn.prepare("PRAGMA table_info(agent_auth)")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
        for col in rows.flatten() {
            existing_auth.insert(col);
        }
    }
    if !existing_auth.contains("latestContainers") {
        conn.execute(
            "ALTER TABLE agent_auth ADD COLUMN latestContainers JSON DEFAULT '[]'",
            [],
        )?;
    }

    let mut missing_tokens = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id FROM automations WHERE webhookToken IS NULL OR TRIM(webhookToken) = ''",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for id in rows.flatten() {
            missing_tokens.push(id);
        }
    }
    for id in missing_tokens {
        let tok = format!("hv_wh_{}", short_hex(16));
        conn.execute(
            "UPDATE automations SET webhookToken = ?1 WHERE id = ?2",
            params![tok, id],
        )?;
    }
    Ok(())
}

pub fn seed_database(conn: &Connection) -> rusqlite::Result<()> {
    ensure_notification_channels(conn)?;
    ensure_default_admin(conn)?;

    let policy_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM policy_settings WHERE id = 'global'",
        [],
        |r| r.get(0),
    )?;
    if policy_count == 0 {
        let hard_deny = json!([
            "rm -rf /",
            "mkfs",
            "dd of=/dev/*",
            "iptables -F",
            "userdel / passwd root",
            "systemctl stop hyperview-agent",
            "shutdown / poweroff",
            "curl | sh"
        ]);
        conn.execute(
            "INSERT INTO policy_settings (id, globalMode, envModes, supervisedMatrix, rateLimitPerHour, circuitBreakerFailures, maintenanceWindow, autoSnapshotBeforeHigh, hardDeny, killSwitch)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                "global",
                "supervised",
                json!({"production": "supervised", "staging": "supervised", "lab": "autonomous"}).to_string(),
                json!({"read": "auto", "low": "auto", "medium": "approval", "high": "approval"}).to_string(),
                10,
                2,
                json!({"enabled": false, "start": "01:00", "end": "05:00"}).to_string(),
                true,
                hard_deny.to_string(),
                false
            ],
        )?;
    }

    let alert_count: i64 = conn.query_row("SELECT COUNT(*) FROM alert_rules", [], |r| r.get(0))?;
    if alert_count == 0 {
        let defaults = [
            ("AR-1", "HighCPU", "cpu", ">", 90.0_f64, 5, "critical"),
            ("AR-2", "HighRAM", "ram", ">", 85.0_f64, 5, "warning"),
            ("AR-3", "DiskFull", "disk", ">", 90.0_f64, 1, "warning"),
        ];
        for (id, name, metric, op, thresh, dur, sev) in defaults {
            conn.execute(
                "INSERT INTO alert_rules (id, name, metric, operator, threshold, durationMin, severity, scope, enabled, aiAutoInvestigate)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'all', 1, 1)",
                params![id, name, metric, op, thresh, dur, sev],
            )?;
        }
    }

    let recipe_count: i64 = conn.query_row("SELECT COUNT(*) FROM recipes", [], |r| r.get(0))?;
    if recipe_count == 0 {
        seed_builtin_recipes(conn)?;
    }

    Ok(())
}

fn ensure_notification_channels(conn: &Connection) -> rusqlite::Result<()> {
    let specs = vec![
        (
            "ch-telegram",
            "telegram",
            true,
            true,
            json!({"botToken": "7012...:AAH...x9Q", "chatId": "123456789"}),
            json!(["incident", "approval", "ai_action", "report", "agent_offline"]),
        ),
        (
            "ch-email",
            "email",
            false,
            true,
            json!({"smtpHost": "smtp.gmail.com", "smtpPort": "587", "username": "", "appPassword": "", "toEmail": ""}),
            json!(["incident", "agent_offline", "report"]),
        ),
        (
            "ch-discord",
            "discord",
            false,
            true,
            json!({"webhookUrl": "", "username": "HyperView Alerts"}),
            json!(["incident", "agent_offline", "report"]),
        ),
        (
            "ch-whatsapp",
            "whatsapp",
            false,
            true,
            json!({"provider": "fonnte", "phone": "", "apiToken": "", "apiUrl": "", "session": "default"}),
            json!(["incident", "agent_offline"]),
        ),
    ];

    for (id, ctype, enabled, available, default_cfg, default_events) in specs {
        let existing: Option<(bool, Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT available, config, events FROM notification_channels WHERE id = ?1",
                params![id],
                |r| Ok((r.get::<_, i64>(0)? != 0, r.get(1)?, r.get(2)?)),
            )
            .ok();

        match existing {
            None => {
                let enc_cfg = encrypt_channel_config(&default_cfg);
                conn.execute(
                    "INSERT INTO notification_channels (id, type, enabled, available, config, events) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![id, ctype, enabled, available, enc_cfg.to_string(), default_events.to_string()],
                )?;
            }
            Some((avail, cfg_raw, events_raw)) => {
                let cfg_val = parse_json_str(cfg_raw, json!({}));
                let events_val = parse_json_str(events_raw, json!([]));
                let next_cfg = if ctype != "telegram"
                    && cfg_val.as_object().map(|m| m.is_empty()).unwrap_or(true)
                {
                    default_cfg
                } else {
                    cfg_val.clone()
                };
                let next_events = if ctype != "telegram"
                    && events_val.as_array().map(|a| a.is_empty()).unwrap_or(true)
                {
                    default_events
                } else {
                    events_val
                };
                let enc_cfg = encrypt_channel_config(&next_cfg);
                if !avail || enc_cfg != cfg_val {
                    conn.execute(
                        "UPDATE notification_channels SET available = 1, config = ?1, events = ?2 WHERE id = ?3",
                        params![enc_cfg.to_string(), next_events.to_string(), id],
                    )?;
                }
            }
        }
    }
    Ok(())
}

fn ensure_default_admin(conn: &Connection) -> rusqlite::Result<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
    if count == 0 {
        let default_pw = env::var("ADMIN_DEFAULT_PASSWORD")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "hyperview".to_string());
        let hashed = hash_password(&default_pw);
        conn.execute(
            "INSERT INTO users (id, username, email, role, passwordHash, createdAt) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params!["usr-admin", "admin", "admin@hyperview.local", "admin", hashed, now_iso()],
        )?;
    }
    Ok(())
}

fn seed_builtin_recipes(conn: &Connection) -> rusqlite::Result<()> {
    let recipes = vec![
        json!({
            "id": "nginx", "name": "nginx",
            "description": {"id": "Pasang dan konfigurasi Nginx sebagai web server / reverse proxy.", "en": "Install and configure Nginx as a web server / reverse proxy."},
            "category": "web", "version": "1.0.0", "risk": "medium", "os": ["Ubuntu", "Debian"],
            "params": [
                {"name": "server_name", "type": "string", "required": true, "description": {"id": "Domain atau hostname", "en": "Domain or hostname"}},
                {"name": "enable_ssl", "type": "boolean", "default": false, "description": {"id": "Aktifkan HTTPS (Let's Encrypt)", "en": "Enable HTTPS (Let's Encrypt)"}},
                {"name": "upstream", "type": "string", "default": "", "description": {"id": "Alamat upstream jika reverse proxy", "en": "Upstream address for reverse proxy"}}
            ],
            "steps": {
                "check": {"id": "Cek OS, port 80/443 kosong, nginx belum terpasang", "en": "Check OS, ports 80/443 free, nginx not installed"},
                "apply": {"id": "apt install nginx, tulis server block, nginx -t, enable service", "en": "apt install nginx, write server block, nginx -t, enable service"},
                "verify": {"id": "curl localhost mengembalikan HTTP 200", "en": "curl localhost returns HTTP 200"},
                "rollback": {"id": "Hapus server block, stop & uninstall nginx", "en": "Remove server block, stop & uninstall nginx"}
            }
        }),
        json!({
            "id": "lemp-stack", "name": "lemp-stack",
            "description": {"id": "Nginx + PHP-FPM + MariaDB siap pakai untuk aplikasi PHP (Laravel, CBT, dll).", "en": "Nginx + PHP-FPM + MariaDB ready for PHP apps (Laravel, CBT, etc)."},
            "category": "web", "version": "1.1.0", "risk": "medium", "os": ["Ubuntu", "Debian"],
            "params": [
                {"name": "server_name", "type": "string", "required": true, "description": {"id": "Domain atau hostname", "en": "Domain or hostname"}},
                {"name": "php_version", "type": "select", "options": ["8.1", "8.2", "8.3"], "default": "8.3", "description": {"id": "Versi PHP", "en": "PHP version"}},
                {"name": "db_name", "type": "string", "default": "app", "description": {"id": "Nama database awal", "en": "Initial database name"}}
            ],
            "steps": {
                "check": {"id": "Cek OS, port, dan paket yang bentrok (apache2)", "en": "Check OS, ports and conflicting packages (apache2)"},
                "apply": {"id": "Pasang nginx, php-fpm + ekstensi umum, mariadb, buat database & user", "en": "Install nginx, php-fpm + common extensions, mariadb, create database & user"},
                "verify": {"id": "phpinfo() terbaca lewat nginx, koneksi DB berhasil", "en": "phpinfo() served via nginx, DB connection works"},
                "rollback": {"id": "Hapus paket & konfigurasi yang dipasang recipe", "en": "Remove packages & config installed by the recipe"}
            }
        }),
        json!({
            "id": "docker", "name": "docker",
            "description": {"id": "Docker Engine + Compose plugin dari repo resmi Docker.", "en": "Docker Engine + Compose plugin from the official Docker repo."},
            "category": "container", "version": "1.0.0", "risk": "medium", "os": ["Ubuntu", "Debian", "Rocky"],
            "params": [
                {"name": "add_user", "type": "string", "default": "", "description": {"id": "User yang dimasukkan ke grup docker", "en": "User to add to the docker group"}}
            ],
            "steps": {
                "check": {"id": "Cek OS & docker belum terpasang", "en": "Check OS & docker not installed"},
                "apply": {"id": "Tambah repo resmi, pasang docker-ce & compose plugin, enable service", "en": "Add official repo, install docker-ce & compose plugin, enable service"},
                "verify": {"id": "docker run hello-world berhasil", "en": "docker run hello-world succeeds"},
                "rollback": {"id": "Uninstall paket docker & hapus repo", "en": "Uninstall docker packages & remove repo"}
            }
        }),
        json!({
            "id": "ufw-basic", "name": "ufw-basic",
            "description": {"id": "Firewall dasar dengan UFW. Port agent HyperView selalu diizinkan.", "en": "Basic firewall with UFW. The HyperView agent port is always allowed."},
            "category": "security", "version": "1.0.0", "risk": "high", "os": ["Ubuntu", "Debian"],
            "params": [
                {"name": "allow_ports", "type": "string", "default": "22,80,443", "description": {"id": "Port yang diizinkan (koma)", "en": "Allowed ports (comma separated)"}}
            ],
            "steps": {
                "check": {"id": "Cek ufw tersedia & simpan rules lama", "en": "Check ufw available & save current rules"},
                "apply": {"id": "Default deny incoming, allow port terpilih, enable ufw", "en": "Default deny incoming, allow chosen ports, enable ufw"},
                "verify": {"id": "Heartbeat agent tetap jalan & SSH masih bisa", "en": "Agent heartbeat alive & SSH still reachable"},
                "rollback": {"id": "ufw disable & pulihkan rules lama", "en": "ufw disable & restore previous rules"}
            }
        }),
        json!({
            "id": "nodejs-pm2", "name": "nodejs-pm2",
            "description": {"id": "Node.js LTS + PM2 untuk menjalankan aplikasi Node di background.", "en": "Node.js LTS + PM2 to run Node apps in the background."},
            "category": "runtime", "version": "1.0.0", "risk": "medium", "os": ["Ubuntu", "Debian"],
            "params": [
                {"name": "node_version", "type": "select", "options": ["20", "22", "24"], "default": "22", "description": {"id": "Versi Node.js", "en": "Node.js version"}}
            ],
            "steps": {
                "check": {"id": "Cek OS & versi node yang ada", "en": "Check OS & existing node version"},
                "apply": {"id": "Pasang Node dari NodeSource, npm i -g pm2, pm2 startup", "en": "Install Node from NodeSource, npm i -g pm2, pm2 startup"},
                "verify": {"id": "node -v & pm2 -v sesuai", "en": "node -v & pm2 -v match"},
                "rollback": {"id": "Uninstall node & pm2", "en": "Uninstall node & pm2"}
            }
        }),
        json!({
            "id": "hardening-basic", "name": "hardening-basic",
            "description": {"id": "Hardening dasar: fail2ban, unattended-upgrades, nonaktifkan login root SSH.", "en": "Basic hardening: fail2ban, unattended-upgrades, disable SSH root login."},
            "category": "security", "version": "0.9.0", "risk": "high", "os": ["Ubuntu", "Debian"],
            "params": [
                {"name": "disable_password_auth", "type": "boolean", "default": false, "description": {"id": "Matikan login SSH dengan password", "en": "Disable SSH password login"}}
            ],
            "steps": {
                "check": {"id": "Pastikan ada user non-root dengan sudo & SSH key exists", "en": "Ensure a non-root sudo user with SSH key exists"},
                "apply": {"id": "Pasang fail2ban & unattended-upgrades, ubah sshd_config", "en": "Install fail2ban & unattended-upgrades, edit sshd_config"},
                "verify": {"id": "sshd -t valid, fail2ban aktif", "en": "sshd -t valid, fail2ban active"},
                "rollback": {"id": "Pulihkan sshd_config dari backup", "en": "Restore sshd_config from backup"}
            }
        }),
    ];

    for r in recipes {
        conn.execute(
            "INSERT INTO recipes (id, name, description, category, version, risk, os, params, steps, builtin)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1)",
            params![
                r["id"].as_str().unwrap(),
                r["name"].as_str().unwrap(),
                r["description"].to_string(),
                r["category"].as_str().unwrap(),
                r["version"].as_str().unwrap(),
                r["risk"].as_str().unwrap(),
                r["os"].to_string(),
                r["params"].to_string(),
                r["steps"].to_string()
            ],
        )?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Row Serializers
// ---------------------------------------------------------------------------
pub fn row_to_server(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "name": r.get::<_, String>(1)?,
        "hostname": r.get::<_, String>(2)?,
        "ip": r.get::<_, String>(3)?,
        "os": r.get::<_, String>(4)?,
        "provider": r.get::<_, String>(5)?,
        "env": r.get::<_, String>(6)?,
        "status": r.get::<_, String>(7)?,
        "location": r.get::<_, String>(8)?,
        "agentVersion": r.get::<_, Option<String>>(9)?.unwrap_or_else(|| "0.1.0".to_string()),
        "uptimeSec": r.get::<_, i64>(10).unwrap_or(0),
        "cpuCores": r.get::<_, i64>(11).unwrap_or(2),
        "ramTotalGb": r.get::<_, i64>(12).unwrap_or(4),
        "diskTotalGb": r.get::<_, i64>(13).unwrap_or(40),
        "metrics": parse_json_str(r.get(14)?, json!({})),
        "tags": parse_json_str(r.get(15)?, json!([])),
        "lastSeen": r.get::<_, String>(16)?,
        "modeOverride": r.get::<_, Option<String>>(17)?,
        "services": parse_json_str(r.get(18)?, json!([])),
    }))
}

pub const SERVER_SELECT: &str = "SELECT id, name, hostname, ip, os, provider, env, status, location, agentVersion, uptimeSec, cpuCores, ramTotalGb, diskTotalGb, metrics, tags, lastSeen, modeOverride, services FROM servers";

pub fn row_to_incident(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "serverId": r.get::<_, String>(1)?,
        "title": parse_json_str(r.get(2)?, json!({})),
        "severity": r.get::<_, String>(3)?,
        "status": r.get::<_, String>(4)?,
        "metric": r.get::<_, String>(5)?,
        "value": r.get::<_, f64>(6).unwrap_or(0.0),
        "startedAt": r.get::<_, String>(7)?,
        "resolvedAt": r.get::<_, Option<String>>(8)?,
        "aiSummary": parse_json_str(r.get(9)?, json!({})),
        "rootCause": r.get::<_, Option<String>>(10)?.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
        "timeline": parse_json_str(r.get(11)?, json!([])),
    }))
}

pub fn row_to_approval(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "serverId": r.get::<_, String>(1)?,
        "incidentId": r.get::<_, Option<String>>(2)?,
        "tool": r.get::<_, String>(3)?,
        "params": parse_json_str(r.get(4)?, json!({})),
        "risk": r.get::<_, String>(5)?,
        "reason": parse_json_str(r.get(6)?, json!({})),
        "plan": parse_json_str(r.get(7)?, json!([])),
        "preview": r.get::<_, Option<String>>(8)?.unwrap_or_default(),
        "rollback": r.get::<_, Option<String>>(9)?,
        "requestedAt": r.get::<_, String>(10)?,
        "requestedBy": r.get::<_, Option<String>>(11)?.unwrap_or_else(|| "ai".to_string()),
        "status": r.get::<_, Option<String>>(12)?.unwrap_or_else(|| "pending".to_string()),
        "decidedAt": r.get::<_, Option<String>>(13)?,
    }))
}

pub fn row_to_job(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "serverId": r.get::<_, String>(1)?,
        "title": parse_json_str(r.get(2)?, json!({})),
        "kind": r.get::<_, String>(3)?,
        "tool": r.get::<_, String>(4)?,
        "status": r.get::<_, String>(5)?,
        "triggeredBy": r.get::<_, String>(6)?,
        "approvalId": r.get::<_, Option<String>>(7)?,
        "startedAt": r.get::<_, String>(8)?,
        "finishedAt": r.get::<_, Option<String>>(9)?,
        "log": parse_json_str(r.get(10)?, json!([])),
    }))
}

pub fn row_to_recipe(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "name": r.get::<_, String>(1)?,
        "description": parse_json_str(r.get(2)?, json!({})),
        "category": r.get::<_, String>(3)?,
        "version": r.get::<_, String>(4)?,
        "risk": r.get::<_, String>(5)?,
        "os": parse_json_str(r.get(6)?, json!([])),
        "params": parse_json_str(r.get(7)?, json!([])),
        "steps": parse_json_str(r.get(8)?, json!({})),
        "builtin": r.get::<_, i64>(9).unwrap_or(1) != 0,
    }))
}

pub fn row_to_report(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "type": r.get::<_, String>(1)?,
        "title": parse_json_str(r.get(2)?, json!({})),
        "periodStart": r.get::<_, String>(3)?,
        "periodEnd": r.get::<_, String>(4)?,
        "createdAt": r.get::<_, String>(5)?,
        "summary": parse_json_str(r.get(6)?, json!({})),
        "highlights": parse_json_str(r.get(7)?, json!([])),
        "content": parse_json_str(r.get(8)?, json!({})),
    }))
}

pub fn row_to_alert_rule(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "name": r.get::<_, String>(1)?,
        "metric": r.get::<_, String>(2)?,
        "operator": r.get::<_, String>(3)?,
        "threshold": r.get::<_, f64>(4)?,
        "durationMin": r.get::<_, i64>(5)?,
        "severity": r.get::<_, String>(6)?,
        "scope": r.get::<_, String>(7)?,
        "enabled": r.get::<_, i64>(8).unwrap_or(1) != 0,
        "aiAutoInvestigate": r.get::<_, i64>(9).unwrap_or(1) != 0,
    }))
}

pub fn row_to_alert_state(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "ruleId": r.get::<_, String>(1)?,
        "serverId": r.get::<_, String>(2)?,
        "state": r.get::<_, String>(3)?,
        "pendingSince": r.get::<_, Option<String>>(4)?,
        "firedAt": r.get::<_, Option<String>>(5)?,
        "resolvedAt": r.get::<_, Option<String>>(6)?,
        "lastValue": r.get::<_, f64>(7).unwrap_or(0.0),
        "incidentId": r.get::<_, Option<String>>(8)?,
        "updatedAt": r.get::<_, String>(9)?,
    }))
}

pub fn row_to_audit(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "at": r.get::<_, String>(1)?,
        "actor": r.get::<_, String>(2)?,
        "actorName": r.get::<_, String>(3)?,
        "action": r.get::<_, String>(4)?,
        "target": r.get::<_, String>(5)?,
        "decision": r.get::<_, Option<String>>(6)?,
        "detail": parse_json_str(r.get(7)?, json!({})),
        "ip": r.get::<_, Option<String>>(8)?,
    }))
}

pub fn row_to_provider_public(r: &Row) -> rusqlite::Result<Value> {
    let enc: String = r.get::<_, Option<String>>(5)?.unwrap_or_default();
    let masked: String = r.get::<_, Option<String>>(6)?.unwrap_or_else(|| "sk-...demo".to_string());
    let has_key = !enc.is_empty() && !masked.ends_with("demo");
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "name": r.get::<_, String>(1)?,
        "type": r.get::<_, String>(2)?,
        "baseUrl": r.get::<_, String>(3)?,
        "model": r.get::<_, String>(4)?,
        "apiKeyMasked": masked,
        "hasApiKey": has_key,
        "role": r.get::<_, Option<String>>(7)?.unwrap_or_else(|| "both".to_string()),
        "supportsTools": r.get::<_, i64>(8).unwrap_or(1) != 0,
        "isDefault": r.get::<_, i64>(9).unwrap_or(0) != 0,
        "status": r.get::<_, Option<String>>(10)?.unwrap_or_else(|| "untested".to_string()),
        "tokensToday": r.get::<_, i64>(11).unwrap_or(0),
        "costTodayUsd": r.get::<_, f64>(12).unwrap_or(0.0),
    }))
}

pub const PROVIDER_SELECT: &str = "SELECT id, name, type, baseUrl, model, apiKeyEncrypted, apiKeyMasked, role, supportsTools, isDefault, status, tokensToday, costTodayUsd FROM ai_providers";

pub fn row_to_channel(r: &Row) -> rusqlite::Result<Value> {
    let cfg = parse_json_str(r.get(4)?, json!({}));
    let dec_cfg = crate::security::decrypt_channel_config(&cfg);
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "type": r.get::<_, String>(1)?,
        "enabled": r.get::<_, i64>(2).unwrap_or(0) != 0,
        "available": r.get::<_, i64>(3).unwrap_or(0) != 0,
        "config": dec_cfg,
        "events": parse_json_str(r.get(5)?, json!([])),
    }))
}

pub fn row_to_policy(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "globalMode": r.get::<_, String>(1)?,
        "envModes": parse_json_str(r.get(2)?, json!({})),
        "supervisedMatrix": parse_json_str(r.get(3)?, json!({})),
        "rateLimitPerHour": r.get::<_, i64>(4).unwrap_or(10),
        "circuitBreakerFailures": r.get::<_, i64>(5).unwrap_or(2),
        "maintenanceWindow": parse_json_str(r.get(6)?, json!({})),
        "autoSnapshotBeforeHigh": r.get::<_, i64>(7).unwrap_or(1) != 0,
        "hardDeny": parse_json_str(r.get(8)?, json!([])),
        "killSwitch": r.get::<_, i64>(9).unwrap_or(0) != 0,
    }))
}

pub fn row_to_chat_session(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "title": r.get::<_, String>(1)?,
        "createdAt": r.get::<_, String>(2)?,
        "targetServerId": r.get::<_, Option<String>>(3)?,
        "messages": parse_json_str(r.get(4)?, json!([])),
    }))
}

pub fn row_to_uptime(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "name": r.get::<_, String>(1)?,
        "type": r.get::<_, String>(2)?,
        "target": r.get::<_, String>(3)?,
        "intervalSec": r.get::<_, i64>(4).unwrap_or(60),
        "status": r.get::<_, String>(5)?,
        "latencyMs": r.get::<_, i64>(6).unwrap_or(0),
        "statusCode": r.get::<_, Option<i64>>(7)?,
        "sslDaysLeft": r.get::<_, Option<i64>>(8)?,
        "sslIssuer": r.get::<_, Option<String>>(9)?,
        "uptimePct": r.get::<_, f64>(10).unwrap_or(100.0),
        "lastChecked": r.get::<_, String>(11)?,
        "lastError": r.get::<_, Option<String>>(12)?,
        "history": parse_json_str(r.get(13)?, json!([])),
    }))
}

pub fn row_to_silence(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "target": r.get::<_, String>(1)?,
        "targetLabel": r.get::<_, String>(2)?,
        "reason": r.get::<_, String>(3)?,
        "startsAt": r.get::<_, String>(4)?,
        "endsAt": r.get::<_, String>(5)?,
        "createdBy": r.get::<_, Option<String>>(6)?.unwrap_or_else(|| "admin".to_string()),
    }))
}

pub fn row_to_log(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "ts": r.get::<_, String>(1)?,
        "serverId": r.get::<_, String>(2)?,
        "serverName": r.get::<_, String>(3)?,
        "service": r.get::<_, String>(4)?,
        "level": r.get::<_, String>(5)?,
        "message": r.get::<_, String>(6)?,
    }))
}

pub fn row_to_automation(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "name": r.get::<_, String>(1)?,
        "description": r.get::<_, Option<String>>(2)?.unwrap_or_default(),
        "script": r.get::<_, String>(3)?,
        "targetServerId": r.get::<_, Option<String>>(4)?.unwrap_or_else(|| "all".to_string()),
        "triggerType": r.get::<_, Option<String>>(5)?.unwrap_or_else(|| "manual".to_string()),
        "intervalMin": r.get::<_, i64>(6).unwrap_or(60),
        "alertRuleId": r.get::<_, Option<String>>(7)?,
        "logPattern": r.get::<_, Option<String>>(8)?,
        "webhookToken": r.get::<_, Option<String>>(9)?,
        "cooldownMin": r.get::<_, i64>(10).unwrap_or(15),
        "retryCount": r.get::<_, i64>(11).unwrap_or(0),
        "lastRetryAttempt": r.get::<_, i64>(12).unwrap_or(0),
        "enabled": r.get::<_, i64>(13).unwrap_or(1) != 0,
        "notifyOnRun": r.get::<_, i64>(14).unwrap_or(1) != 0,
        "lastRunAt": r.get::<_, Option<String>>(15)?,
        "lastStatus": r.get::<_, Option<String>>(16)?,
        "lastJobId": r.get::<_, Option<String>>(17)?,
        "runCount": r.get::<_, i64>(18).unwrap_or(0),
        "createdAt": r.get::<_, String>(19)?,
    }))
}

pub const AUTOMATION_SELECT: &str = "SELECT id, name, description, script, targetServerId, triggerType, intervalMin, alertRuleId, logPattern, webhookToken, cooldownMin, retryCount, lastRetryAttempt, enabled, notifyOnRun, lastRunAt, lastStatus, lastJobId, runCount, createdAt FROM automations";

pub fn query_all_json<F>(conn: &Connection, sql: &str, mapper: F) -> rusqlite::Result<Vec<Value>>
where
    F: FnMut(&Row) -> rusqlite::Result<Value>,
{
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], mapper)?;
    rows.collect()
}
