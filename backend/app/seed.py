import os
from datetime import datetime, timedelta, timezone
from sqlalchemy.orm import Session
from app.models import (
    AIProviderModel,
    AlertRuleModel,
    AlertSilenceModel,
    ApprovalModel,
    AuditEntryModel,
    ChatSessionModel,
    IncidentModel,
    JobModel,
    LogEntryModel,
    NotificationChannelModel,
    PolicySettingsModel,
    RecipeModel,
    ReportModel,
    ServerModel,
    UptimeMonitorModel,
    UserModel,
)
from app.security import encrypt_channel_config, hash_password


def _ago(minutes: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat()


def _future(minutes: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat()


def _make_uptime_history(base_latency: int, fail_idx: int | None = None) -> list[dict]:
    pts = []
    for i in range(24):
        mins_ago = (23 - i) * 5
        ok = False if (fail_idx is not None and i == fail_idx) else True
        pts.append({
            "at": _ago(mins_ago),
            "ok": ok,
            "latencyMs": base_latency + ((i * 7) % 23),
            "statusCode": 200 if ok else 502,
        })
    return pts


def _seed_observability(db: Session) -> None:
    if db.query(UptimeMonitorModel).count() == 0:
        monitors = [
            UptimeMonitorModel(
                id="MON-01",
                name="HyperView API (Local)",
                type="http",
                target="http://127.0.0.1:8000/api/health",
                intervalSec=30,
                status="up",
                latencyMs=12,
                statusCode=200,
                sslDaysLeft=None,
                sslIssuer=None,
                uptimePct=100.0,
                lastChecked=_ago(0.5),
                lastError=None,
                history=_make_uptime_history(12),
            ),
            UptimeMonitorModel(
                id="MON-02",
                name="Cloudflare DNS HTTPS",
                type="http",
                target="https://1.1.1.1",
                intervalSec=60,
                status="up",
                latencyMs=48,
                statusCode=200,
                sslDaysLeft=64,
                sslIssuer="DigiCert Inc",
                uptimePct=100.0,
                lastChecked=_ago(1),
                lastError=None,
                history=_make_uptime_history(45),
            ),
            UptimeMonitorModel(
                id="MON-03",
                name="GitHub HTTPS",
                type="http",
                target="https://github.com",
                intervalSec=60,
                status="up",
                latencyMs=142,
                statusCode=200,
                sslDaysLeft=88,
                sslIssuer="Sectigo Limited",
                uptimePct=100.0,
                lastChecked=_ago(1),
                lastError=None,
                history=_make_uptime_history(135),
            ),
            UptimeMonitorModel(
                id="MON-04",
                name="Google HTTPS",
                type="http",
                target="https://www.google.com",
                intervalSec=60,
                status="up",
                latencyMs=96,
                statusCode=200,
                sslDaysLeft=52,
                sslIssuer="Google Trust Services",
                uptimePct=95.83,
                lastChecked=_ago(1),
                lastError=None,
                history=_make_uptime_history(92, fail_idx=18),
            ),
        ]
        db.add_all(monitors)
        db.commit()

    if db.query(AlertSilenceModel).count() == 0:
        db.add(
            AlertSilenceModel(
                id="SIL-01",
                target="env:lab",
                targetLabel="Environment: lab",
                reason="Scheduled recipe testing in VirtualBox lab",
                startsAt=_ago(15),
                endsAt=_future(105),
                createdBy="admin",
            )
        )
        db.commit()

    if db.query(LogEntryModel).count() == 0:
        raw_logs = [
            # cbt-server php-fpm spike (repeating pattern)
            (1, "srv-03", "cbt-server", "php-fpm", "error", "server reached pm.max_children setting (50), consider raising it"),
            (2, "srv-03", "cbt-server", "php-fpm", "warn", "script execution duration exceeded 31.4s in /var/www/cbt/submit.php"),
            (3, "srv-03", "cbt-server", "php-fpm", "warn", "script execution duration exceeded 34.8s in /var/www/cbt/submit.php"),
            (4, "srv-03", "cbt-server", "php-fpm", "error", "server reached pm.max_children setting (50), consider raising it"),
            (5, "srv-03", "cbt-server", "mariadb", "warn", "Aborted connection 9412 to db 'cbt' (Got timeout reading communication packets)"),
            (6, "srv-03", "cbt-server", "apache2", "error", "proxy_fcgi:error AH01067: Failed to read FastCGI header from 127.0.0.1:9000"),
            (7, "srv-03", "cbt-server", "php-fpm", "warn", "script execution duration exceeded 38.2s in /var/www/cbt/submit.php"),
            (8, "srv-03", "cbt-server", "apache2", "error", "proxy_fcgi:error AH01067: Failed to read FastCGI header from 127.0.0.1:9000"),
            (9, "srv-03", "cbt-server", "php-fpm", "error", "server reached pm.max_children setting (50), consider raising it"),
            (10, "srv-03", "cbt-server", "mariadb", "warn", "Slow query: SELECT * FROM jawaban WHERE peserta_id=1842 took 4.82s"),
            (11, "srv-03", "cbt-server", "mariadb", "warn", "Slow query: SELECT * FROM jawaban WHERE peserta_id=1905 took 5.14s"),
            (12, "srv-03", "cbt-server", "hyperview-agent", "info", "telemetry pushed cpu=97.0% ram=93.0% swap=52.0%"),
            # vps-sg-01 ssh brute-force pattern
            (14, "srv-04", "vps-sg-01", "sshd", "warn", "Failed password for invalid user admin from 45.142.120.11 port 41822 ssh2"),
            (15, "srv-04", "vps-sg-01", "sshd", "warn", "Failed password for invalid user root from 45.142.120.11 port 41904 ssh2"),
            (16, "srv-04", "vps-sg-01", "sshd", "warn", "Failed password for invalid user ubuntu from 103.75.118.42 port 55102 ssh2"),
            (17, "srv-04", "vps-sg-01", "sshd", "warn", "Failed password for invalid user deploy from 103.75.118.42 port 55210 ssh2"),
            (18, "srv-04", "vps-sg-01", "caddy", "info", "certificate renewed automatically for vps-sg-01.example.net"),
            (20, "srv-04", "vps-sg-01", "dockerd", "info", "container api-gateway healthcheck passed (200 OK)"),
            # db-prod-01
            (22, "srv-02", "db-prod-01", "mysql", "warn", "InnoDB buffer pool utilization reached 88.0% (11.2 GB / 16.0 GB)"),
            (25, "srv-02", "db-prod-01", "mysql", "info", "checkpoint flushed 1420 dirty pages in 184ms"),
            (28, "srv-02", "db-prod-01", "hyperview-agent", "info", "telemetry pushed cpu=41.0% ram=88.0% disk=72.0%"),
            # web-prod-01
            (30, "srv-01", "web-prod-01", "nginx", "info", "GET /api/status 200 4ms upstream=127.0.0.1:9000"),
            (33, "srv-01", "web-prod-01", "nginx", "info", "GET /assets/app.js 200 2ms"),
            (36, "srv-01", "web-prod-01", "php8.3-fpm", "info", "pool www child 412 exited cleanly after max_requests=500"),
            (40, "srv-01", "web-prod-01", "hyperview-agent", "info", "telemetry pushed cpu=34.0% ram=61.0% disk=47.0%"),
            # staging-api
            (43, "srv-05", "staging-api", "pm2-api", "error", "UnhandledPromiseRejection: ECONNREFUSED 127.0.0.1:6379"),
            (45, "srv-05", "staging-api", "pm2-api", "info", "Worker 0 restarted gracefully in 312ms"),
            (48, "srv-05", "staging-api", "nginx", "info", "GET /healthz 200 1ms"),
            # lab-ubuntu-01
            (51, "srv-06", "lab-ubuntu-01", "systemd", "info", "Started HyperView Monitoring Agent v0.1.0"),
            (54, "srv-06", "lab-ubuntu-01", "hyperview-agent", "info", "telemetry pushed cpu=9.0% ram=38.0% disk=31.0%"),
            # backup-nas
            (57, "srv-08", "backup-nas", "restic", "info", "snapshot 8a4f2b1c saved: 412 files, 1.82 GiB added"),
            (59, "srv-08", "backup-nas", "smbd", "info", "share backup mounted by 192.168.1.22"),
        ]
        entries = [
            LogEntryModel(
                id=f"LOG-{1000 + idx}",
                ts=_ago(mins),
                serverId=sid,
                serverName=sname,
                service=svc,
                level=lvl,
                message=msg,
            )
            for idx, (mins, sid, sname, svc, lvl, msg) in enumerate(raw_logs)
        ]
        db.add_all(entries)
        db.commit()


def _ensure_notification_channels(db: Session) -> None:
    defaults = [
        {
            "id": "ch-telegram",
            "type": "telegram",
            "enabled": True,
            "available": True,
            "config": {"botToken": "7012...:AAH...x9Q", "chatId": "123456789"},
            "events": ["incident", "approval", "ai_action", "report", "agent_offline"],
        },
        {
            "id": "ch-email",
            "type": "email",
            "enabled": False,
            "available": True,
            "config": {
                "smtpHost": "smtp.gmail.com",
                "smtpPort": "587",
                "username": "",
                "appPassword": "",
                "toEmail": "",
            },
            "events": ["incident", "agent_offline", "report"],
        },
        {
            "id": "ch-discord",
            "type": "discord",
            "enabled": False,
            "available": True,
            "config": {"webhookUrl": "", "username": "HyperView Alerts"},
            "events": ["incident", "agent_offline", "report"],
        },
        {
            "id": "ch-whatsapp",
            "type": "whatsapp",
            "enabled": False,
            "available": True,
            "config": {
                "provider": "fonnte",
                "phone": "",
                "apiToken": "",
                "apiUrl": "",
                "session": "default",
            },
            "events": ["incident", "agent_offline"],
        },
    ]
    changed = False
    for spec in defaults:
        row = db.query(NotificationChannelModel).filter_by(id=spec["id"]).first()
        if not row:
            db.add(NotificationChannelModel(**spec))
            changed = True
            continue
        if not row.available:
            row.available = True
            changed = True
        if spec["type"] != "telegram":
            if not row.config:
                row.config = dict(spec["config"])
                changed = True
            if not row.events:
                row.events = list(spec["events"])
                changed = True
        enc_cfg = encrypt_channel_config(row.config)
        if enc_cfg != (row.config or {}):
            row.config = enc_cfg
            changed = True
    if changed:
        db.commit()


def _ensure_default_admin(db: Session) -> None:
    if db.query(UserModel).count() == 0:
        default_pw = os.getenv("ADMIN_DEFAULT_PASSWORD", "hyperview").strip() or "hyperview"
        db.add(
            UserModel(
                id="usr-admin",
                username="admin",
                email="admin@hyperview.local",
                role="admin",
                passwordHash=hash_password(default_pw),
                createdAt=datetime.now(timezone.utc).isoformat(),
            )
        )
        db.commit()


def seed_database(db: Session) -> None:
    _ensure_notification_channels(db)
    _ensure_default_admin(db)

    if not db.query(PolicySettingsModel).filter_by(id="global").first():
        db.add(
            PolicySettingsModel(
                id="global",
                globalMode="supervised",
                envModes={"production": "supervised", "staging": "supervised", "lab": "autonomous"},
                supervisedMatrix={"read": "auto", "low": "auto", "medium": "approval", "high": "approval"},
                rateLimitPerHour=10,
                circuitBreakerFailures=2,
                maintenanceWindow={"enabled": False, "start": "01:00", "end": "05:00"},
                autoSnapshotBeforeHigh=True,
                hardDeny=[
                    "rm -rf /",
                    "mkfs",
                    "dd of=/dev/*",
                    "iptables -F",
                    "userdel / passwd root",
                    "systemctl stop hyperview-agent",
                    "shutdown / poweroff",
                    "curl | sh",
                ],
                killSwitch=False,
            )
        )
        db.commit()

    if db.query(AlertRuleModel).count() == 0:
        db.add_all([
            AlertRuleModel(id="AR-1", name="HighCPU", metric="cpu", operator=">", threshold=90, durationMin=5, severity="critical", scope="all", enabled=True, aiAutoInvestigate=True),
            AlertRuleModel(id="AR-2", name="HighRAM", metric="ram", operator=">", threshold=85, durationMin=5, severity="warning", scope="all", enabled=True, aiAutoInvestigate=True),
            AlertRuleModel(id="AR-3", name="DiskFull", metric="disk", operator=">", threshold=90, durationMin=1, severity="warning", scope="all", enabled=True, aiAutoInvestigate=True),
        ])
        db.commit()

    if os.getenv("SEED_DEMO_DATA", "false").lower() != "true":
        return

    if db.query(ServerModel).count() > 0:
        _seed_observability(db)
        return

    servers = [
        ServerModel(
            id="srv-01", name="web-prod-01", hostname="web-prod-01.home.lan", ip="192.168.1.21",
            os="Ubuntu 24.04 LTS", provider="proxmox", env="production", status="online",
            location="Home Lab · Proxmox pve-01", agentVersion="0.1.0", uptimeSec=86400 * 23 + 3600 * 4,
            cpuCores=4, ramTotalGb=8, diskTotalGb=80,
            metrics={"cpu": 34, "ram": 61, "disk": 47, "swap": 3, "load1": 1.12, "netIn": 12.4, "netOut": 28.9},
            tags=["nginx", "php", "web"], lastSeen=_ago(0.2), modeOverride=None,
            services=[
                {"name": "nginx", "status": "running", "port": 443},
                {"name": "php8.3-fpm", "status": "running"},
                {"name": "redis-server", "status": "running", "port": 6379},
                {"name": "hyperview-agent", "status": "running"},
            ],
        ),
        ServerModel(
            id="srv-02", name="db-prod-01", hostname="db-prod-01.home.lan", ip="192.168.1.22",
            os="Ubuntu 22.04 LTS", provider="proxmox", env="production", status="warning",
            location="Home Lab · Proxmox pve-01", agentVersion="0.1.0", uptimeSec=86400 * 41 + 3600 * 9,
            cpuCores=4, ramTotalGb=16, diskTotalGb=200,
            metrics={"cpu": 41, "ram": 88, "disk": 72, "swap": 18, "load1": 2.4, "netIn": 6.2, "netOut": 9.8},
            tags=["mysql", "database"], lastSeen=_ago(0.1), modeOverride="manual",
            services=[
                {"name": "mysql", "status": "running", "port": 3306},
                {"name": "hyperview-agent", "status": "running"},
            ],
        ),
        ServerModel(
            id="srv-03", name="cbt-server", hostname="cbt.home.lan", ip="192.168.1.30",
            os="Debian 12", provider="proxmox", env="production", status="critical",
            location="Home Lab · Proxmox pve-02", agentVersion="0.1.0", uptimeSec=86400 * 6 + 3600 * 2,
            cpuCores=2, ramTotalGb=4, diskTotalGb=60,
            metrics={"cpu": 97, "ram": 93, "disk": 58, "swap": 52, "load1": 6.8, "netIn": 44.1, "netOut": 61.5},
            tags=["php", "cbt", "exam"], lastSeen=_ago(0.3), modeOverride=None,
            services=[
                {"name": "apache2", "status": "running", "port": 80},
                {"name": "php8.2-fpm", "status": "running"},
                {"name": "mariadb", "status": "running", "port": 3306},
                {"name": "hyperview-agent", "status": "running"},
            ],
        ),
        ServerModel(
            id="srv-04", name="vps-sg-01", hostname="vps-sg-01.example.net", ip="159.89.10.44",
            os="Ubuntu 24.04 LTS", provider="vps", env="production", status="online",
            location="Singapore · DigitalOcean", agentVersion="0.1.0", uptimeSec=86400 * 88,
            cpuCores=2, ramTotalGb=4, diskTotalGb=80,
            metrics={"cpu": 18, "ram": 52, "disk": 39, "swap": 0, "load1": 0.42, "netIn": 3.1, "netOut": 7.7},
            tags=["docker", "api"], lastSeen=_ago(0.2), modeOverride=None,
            services=[
                {"name": "docker", "status": "running"},
                {"name": "caddy", "status": "running", "port": 443},
                {"name": "hyperview-agent", "status": "running"},
            ],
        ),
        ServerModel(
            id="srv-05", name="staging-api", hostname="staging-api.example.net", ip="159.89.10.51",
            os="Rocky Linux 9", provider="vps", env="staging", status="online",
            location="Singapore · DigitalOcean", agentVersion="0.1.0", uptimeSec=86400 * 12,
            cpuCores=2, ramTotalGb=2, diskTotalGb=50,
            metrics={"cpu": 22, "ram": 67, "disk": 44, "swap": 6, "load1": 0.7, "netIn": 1.4, "netOut": 2.2},
            tags=["nodejs", "pm2"], lastSeen=_ago(0.4), modeOverride=None,
            services=[
                {"name": "pm2-api", "status": "running", "port": 3000},
                {"name": "nginx", "status": "running", "port": 80},
                {"name": "hyperview-agent", "status": "running"},
            ],
        ),
        ServerModel(
            id="srv-06", name="lab-ubuntu-01", hostname="lab-ubuntu-01", ip="192.168.56.101",
            os="Ubuntu 24.04 LTS", provider="virtualbox", env="lab", status="online",
            location="Laptop · VirtualBox", agentVersion="0.1.0", uptimeSec=3600 * 5,
            cpuCores=2, ramTotalGb=2, diskTotalGb=25,
            metrics={"cpu": 9, "ram": 38, "disk": 31, "swap": 0, "load1": 0.12, "netIn": 0.4, "netOut": 0.3},
            tags=["testing"], lastSeen=_ago(0.1), modeOverride=None,
            services=[
                {"name": "ssh", "status": "running", "port": 22},
                {"name": "hyperview-agent", "status": "running"},
            ],
        ),
        ServerModel(
            id="srv-07", name="lab-debian-02", hostname="lab-debian-02", ip="192.168.56.102",
            os="Debian 12", provider="virtualbox", env="lab", status="offline",
            location="Laptop · VirtualBox", agentVersion="0.1.0", uptimeSec=0,
            cpuCores=1, ramTotalGb=1, diskTotalGb=20,
            metrics={"cpu": 0, "ram": 0, "disk": 22, "swap": 0, "load1": 0, "netIn": 0, "netOut": 0},
            tags=["testing"], lastSeen=_ago(185), modeOverride=None,
            services=[{"name": "hyperview-agent", "status": "stopped"}],
        ),
        ServerModel(
            id="srv-08", name="backup-nas", hostname="nas.home.lan", ip="192.168.1.5",
            os="Debian 12", provider="baremetal", env="production", status="online",
            location="Home Lab · Rak", agentVersion="0.1.0", uptimeSec=86400 * 130,
            cpuCores=4, ramTotalGb=8, diskTotalGb=4000,
            metrics={"cpu": 6, "ram": 29, "disk": 81, "swap": 0, "load1": 0.3, "netIn": 0.9, "netOut": 0.2},
            tags=["backup", "samba"], lastSeen=_ago(0.2), modeOverride="manual",
            services=[
                {"name": "smbd", "status": "running", "port": 445},
                {"name": "restic-backup.timer", "status": "running"},
                {"name": "hyperview-agent", "status": "running"},
            ],
        ),
    ]
    db.add_all(servers)

    incidents = [
        IncidentModel(
            id="INC-1042", serverId="srv-03",
            title={"id": "CPU & RAM tinggi di cbt-server", "en": "High CPU & RAM on cbt-server"},
            severity="critical", status="waiting_approval", metric="cpu", value=97,
            startedAt=_ago(14), resolvedAt=None,
            aiSummary={
                "id": "Worker php-fpm menumpuk karena query lambat di `submit.php`. Pool php-fpm penuh (max_children tercapai) dan swap mulai terpakai.",
                "en": "php-fpm workers are piling up due to slow queries in `submit.php`. The php-fpm pool is saturated (max_children reached) and swap is in use.",
            },
            rootCause={"id": "Query tanpa index pada tabel `jawaban` saat ujian serentak.", "en": "Unindexed query on the `jawaban` table during a concurrent exam."},
            timeline=[
                {"at": _ago(14), "type": "alert", "message": {"id": "Alert HighCPU menyala (97% selama 5 menit)", "en": "HighCPU alert fired (97% for 5 minutes)"}},
                {"at": _ago(13), "type": "ai", "message": {"id": "AI mulai investigasi: mengambil metrik, proses teratas, dan log", "en": "AI started investigating: fetching metrics, top processes and logs"}},
                {"at": _ago(12), "type": "ai", "message": {"id": 'AI menemukan 48 worker php-fpm aktif dan error "max_children reached"', "en": 'AI found 48 active php-fpm workers and "max_children reached" errors'}},
                {"at": _ago(11), "type": "approval", "message": {"id": "AI mengusulkan reload php-fpm (risiko low) — menunggu approval karena server production", "en": "AI proposed php-fpm reload (low risk) — waiting for approval because server is production"}},
            ],
        ),
        IncidentModel(
            id="INC-1041", serverId="srv-02",
            title={"id": "Penggunaan RAM tinggi di db-prod-01", "en": "High RAM usage on db-prod-01"},
            severity="warning", status="investigating", metric="ram", value=88,
            startedAt=_ago(42), resolvedAt=None,
            aiSummary={
                "id": "InnoDB buffer pool memakai 11 GB dari 16 GB. Masih wajar tapi tren naik 6% dalam 24 jam terakhir.",
                "en": "InnoDB buffer pool uses 11 GB of 16 GB. Still normal but trending up 6% in the last 24 hours.",
            },
            rootCause=None,
            timeline=[
                {"at": _ago(42), "type": "alert", "message": {"id": "Alert HighRAM menyala (88%)", "en": "HighRAM alert fired (88%)"}},
                {"at": _ago(41), "type": "ai", "message": {"id": "AI investigasi — server dalam mode Manual, AI hanya memberi saran", "en": "AI investigating — server is in Manual mode, AI will only suggest"}},
            ],
        ),
        IncidentModel(
            id="INC-1040", serverId="srv-06",
            title={"id": "Disk hampir penuh di lab-ubuntu-01", "en": "Disk almost full on lab-ubuntu-01"},
            severity="warning", status="resolved", metric="disk", value=91,
            startedAt=_ago(300), resolvedAt=_ago(297),
            aiSummary={
                "id": "Log journald dan cache apt memakan 6 GB. AI menjalankan pembersihan otomatis (mode Full Access) dan disk turun ke 31%.",
                "en": "journald logs and apt cache used 6 GB. AI ran automatic cleanup (Full Access mode) and disk dropped to 31%.",
            },
            rootCause={"id": "Log journald tidak dibatasi.", "en": "Unbounded journald logs."},
            timeline=[
                {"at": _ago(300), "type": "alert", "message": {"id": "Alert DiskFull menyala (91%)", "en": "DiskFull alert fired (91%)"}},
                {"at": _ago(299), "type": "ai", "message": {"id": "AI menemukan /var/log/journal 4.8 GB dan /var/cache/apt 1.2 GB", "en": "AI found /var/log/journal 4.8 GB and /var/cache/apt 1.2 GB"}},
                {"at": _ago(298), "type": "action", "message": {"id": "Auto-eksekusi: journalctl --vacuum-size=200M && apt-get clean", "en": "Auto-executed: journalctl --vacuum-size=200M && apt-get clean"}},
                {"at": _ago(297), "type": "resolved", "message": {"id": "Verifikasi: disk 31%. Insiden ditutup otomatis", "en": "Verified: disk at 31%. Incident closed automatically"}},
            ],
        ),
        IncidentModel(
            id="INC-1039", serverId="srv-07",
            title={"id": "Agent offline: lab-debian-02", "en": "Agent offline: lab-debian-02"},
            severity="info", status="open", metric="cpu", value=0,
            startedAt=_ago(185), resolvedAt=None,
            aiSummary={"id": "Agent tidak mengirim heartbeat selama 3 jam. Kemungkinan VM dimatikan di VirtualBox.", "en": "Agent has not sent a heartbeat for 3 hours. The VM was probably powered off in VirtualBox."},
            rootCause=None,
            timeline=[{"at": _ago(185), "type": "alert", "message": {"id": "Heartbeat agent hilang", "en": "Agent heartbeat lost"}}],
        ),
    ]
    db.add_all(incidents)

    approvals = [
        ApprovalModel(
            id="APR-301", serverId="srv-03", incidentId="INC-1042", tool="reload_service",
            params={"service": "php8.2-fpm"}, risk="low",
            reason={
                "id": "Pool php-fpm penuh (48/50 worker) dan banyak worker hang > 30 detik. Reload akan mengganti worker secara graceful tanpa memutus request aktif.",
                "en": "php-fpm pool is saturated (48/50 workers) with many workers hung > 30s. A reload gracefully replaces workers without dropping active requests.",
            },
            plan=[
                {"id": "Cek status php8.2-fpm", "en": "Check php8.2-fpm status"},
                {"id": "Jalankan systemctl reload php8.2-fpm", "en": "Run systemctl reload php8.2-fpm"},
                {"id": "Verifikasi CPU turun < 70% dalam 2 menit", "en": "Verify CPU drops below 70% within 2 minutes"},
            ],
            preview="systemctl reload php8.2-fpm", rollback="systemctl restart php8.2-fpm",
            requestedAt=_ago(11), requestedBy="ai", status="pending", decidedAt=None,
        ),
        ApprovalModel(
            id="APR-302", serverId="srv-03", incidentId="INC-1042", tool="edit_config",
            params={"file": "/etc/php/8.2/fpm/pool.d/www.conf"}, risk="medium",
            reason={
                "id": "Supaya tidak terulang saat ujian serentak, naikkan pm.max_children dari 50 ke 64 dan aktifkan request_terminate_timeout.",
                "en": "To prevent recurrence during concurrent exams, raise pm.max_children from 50 to 64 and enable request_terminate_timeout.",
            },
            plan=[
                {"id": "Backup www.conf", "en": "Backup www.conf"},
                {"id": "Terapkan perubahan konfigurasi", "en": "Apply configuration change"},
                {"id": "Uji konfigurasi: php-fpm8.2 -t", "en": "Test config: php-fpm8.2 -t"},
                {"id": "Reload php8.2-fpm", "en": "Reload php8.2-fpm"},
            ],
            preview="--- /etc/php/8.2/fpm/pool.d/www.conf\n+++ /etc/php/8.2/fpm/pool.d/www.conf\n-pm.max_children = 50\n+pm.max_children = 64\n-;request_terminate_timeout = 0\n+request_terminate_timeout = 60s",
            rollback="cp /etc/php/8.2/fpm/pool.d/www.conf.bak /etc/php/8.2/fpm/pool.d/www.conf && systemctl reload php8.2-fpm",
            requestedAt=_ago(10), requestedBy="ai", status="pending", decidedAt=None,
        ),
        ApprovalModel(
            id="APR-303", serverId="srv-02", incidentId="INC-1041", tool="run_script",
            params={"description": "Flush query cache & analyze tables"}, risk="high",
            reason={
                "id": "Server dalam mode Manual. AI menyarankan ANALYZE TABLE pada 3 tabel terbesar untuk memperbarui statistik optimizer.",
                "en": "Server is in Manual mode. AI suggests ANALYZE TABLE on the 3 largest tables to refresh optimizer statistics.",
            },
            plan=[
                {"id": "Snapshot data (mysqldump struktur)", "en": "Snapshot (mysqldump schema)"},
                {"id": "ANALYZE TABLE jawaban, peserta, soal", "en": "ANALYZE TABLE jawaban, peserta, soal"},
                {"id": "Bandingkan memori sebelum/sesudah", "en": "Compare memory before/after"},
            ],
            preview='mysqldump --no-data cbt > /var/backups/cbt-schema-$(date +%F).sql\nmysql -e "ANALYZE TABLE cbt.jawaban, cbt.peserta, cbt.soal;"',
            rollback=None, requestedAt=_ago(38), requestedBy="ai", status="pending", decidedAt=None,
        ),
        ApprovalModel(
            id="APR-298", serverId="srv-01", incidentId=None, tool="restart_service",
            params={"service": "php8.3-fpm"}, risk="low",
            reason={"id": "php8.3-fpm crash, menyebabkan 502.", "en": "php8.3-fpm crashed, causing 502s."},
            plan=[{"id": "Restart php8.3-fpm", "en": "Restart php8.3-fpm"}],
            preview="systemctl restart php8.3-fpm", rollback=None,
            requestedAt=_ago(1558), requestedBy="ai", status="approved", decidedAt=_ago(1553),
        ),
    ]
    db.add_all(approvals)

    jobs = [
        JobModel(
            id="JOB-5012", serverId="srv-06",
            title={"id": "Pembersihan disk otomatis", "en": "Automatic disk cleanup"},
            kind="action", tool="clear_cache", status="success", triggeredBy="ai", approvalId=None,
            startedAt=_ago(298), finishedAt=_ago(297),
            log=[
                "[policy] mode=autonomous risk=low decision=ALLOW",
                "$ journalctl --vacuum-size=200M",
                "Vacuuming done, freed 4.6G of archived journals from /var/log/journal.",
                "$ apt-get clean",
                "[verify] disk usage: 91% -> 31%",
                "[done] exit code 0",
            ],
        ),
        JobModel(
            id="JOB-5011", serverId="srv-06",
            title={"id": "Recipe: nginx", "en": "Recipe: nginx"},
            kind="recipe", tool="run_recipe", status="success", triggeredBy="admin", approvalId=None,
            startedAt=_ago(320), finishedAt=_ago(317),
            log=[
                "[recipe] nginx v1.0.0 params={server_name: lab.local, enable_ssl: false}",
                "[check] nginx not installed, port 80 free",
                "[apply] apt-get install -y nginx && systemctl enable --now nginx",
                "[verify] curl -sI http://localhost -> HTTP/1.1 200 OK",
                "[done] recipe finished in 2m 41s",
            ],
        ),
        JobModel(
            id="JOB-5010", serverId="srv-01",
            title={"id": "Restart php8.3-fpm", "en": "Restart php8.3-fpm"},
            kind="action", tool="restart_service", status="success", triggeredBy="ai", approvalId="APR-298",
            startedAt=_ago(1553), finishedAt=_ago(1553),
            log=[
                "[policy] mode=supervised risk=low env=production decision=REQUIRE_APPROVAL",
                "[approval] APR-298 approved by admin",
                "$ systemctl restart php8.3-fpm",
                "[verify] php8.3-fpm active (running)",
                "[done] exit code 0",
            ],
        ),
    ]
    db.add_all(jobs)

    recipes = [
        RecipeModel(
            id="nginx", name="nginx",
            description={"id": "Pasang dan konfigurasi Nginx sebagai web server / reverse proxy.", "en": "Install and configure Nginx as a web server / reverse proxy."},
            category="web", version="1.0.0", risk="medium", os=["Ubuntu", "Debian"],
            params=[
                {"name": "server_name", "type": "string", "required": True, "description": {"id": "Domain atau hostname", "en": "Domain or hostname"}},
                {"name": "enable_ssl", "type": "boolean", "default": False, "description": {"id": "Aktifkan HTTPS (Let's Encrypt)", "en": "Enable HTTPS (Let's Encrypt)"}},
                {"name": "upstream", "type": "string", "default": "", "description": {"id": "Alamat upstream jika reverse proxy", "en": "Upstream address for reverse proxy"}},
            ],
            steps={
                "check": {"id": "Cek OS, port 80/443 kosong, nginx belum terpasang", "en": "Check OS, ports 80/443 free, nginx not installed"},
                "apply": {"id": "apt install nginx, tulis server block, nginx -t, enable service", "en": "apt install nginx, write server block, nginx -t, enable service"},
                "verify": {"id": "curl localhost mengembalikan HTTP 200", "en": "curl localhost returns HTTP 200"},
                "rollback": {"id": "Hapus server block, stop & uninstall nginx", "en": "Remove server block, stop & uninstall nginx"},
            },
            builtin=True,
        ),
        RecipeModel(
            id="lemp-stack", name="lemp-stack",
            description={"id": "Nginx + PHP-FPM + MariaDB siap pakai untuk aplikasi PHP (Laravel, CBT, dll).", "en": "Nginx + PHP-FPM + MariaDB ready for PHP apps (Laravel, CBT, etc)."},
            category="web", version="1.1.0", risk="medium", os=["Ubuntu", "Debian"],
            params=[
                {"name": "server_name", "type": "string", "required": True, "description": {"id": "Domain atau hostname", "en": "Domain or hostname"}},
                {"name": "php_version", "type": "select", "options": ["8.1", "8.2", "8.3"], "default": "8.3", "description": {"id": "Versi PHP", "en": "PHP version"}},
                {"name": "db_name", "type": "string", "default": "app", "description": {"id": "Nama database awal", "en": "Initial database name"}},
            ],
            steps={
                "check": {"id": "Cek OS, port, dan paket yang bentrok (apache2)", "en": "Check OS, ports and conflicting packages (apache2)"},
                "apply": {"id": "Pasang nginx, php-fpm + ekstensi umum, mariadb, buat database & user", "en": "Install nginx, php-fpm + common extensions, mariadb, create database & user"},
                "verify": {"id": "phpinfo() terbaca lewat nginx, koneksi DB berhasil", "en": "phpinfo() served via nginx, DB connection works"},
                "rollback": {"id": "Hapus paket & konfigurasi yang dipasang recipe", "en": "Remove packages & config installed by the recipe"},
            },
            builtin=True,
        ),
        RecipeModel(
            id="docker", name="docker",
            description={"id": "Docker Engine + Compose plugin dari repo resmi Docker.", "en": "Docker Engine + Compose plugin from the official Docker repo."},
            category="container", version="1.0.0", risk="medium", os=["Ubuntu", "Debian", "Rocky"],
            params=[
                {"name": "add_user", "type": "string", "default": "", "description": {"id": "User yang dimasukkan ke grup docker", "en": "User to add to the docker group"}},
            ],
            steps={
                "check": {"id": "Cek OS & docker belum terpasang", "en": "Check OS & docker not installed"},
                "apply": {"id": "Tambah repo resmi, pasang docker-ce & compose plugin, enable service", "en": "Add official repo, install docker-ce & compose plugin, enable service"},
                "verify": {"id": "docker run hello-world berhasil", "en": "docker run hello-world succeeds"},
                "rollback": {"id": "Uninstall paket docker & hapus repo", "en": "Uninstall docker packages & remove repo"},
            },
            builtin=True,
        ),
        RecipeModel(
            id="ufw-basic", name="ufw-basic",
            description={"id": "Firewall dasar dengan UFW. Port agent HyperView selalu diizinkan.", "en": "Basic firewall with UFW. The HyperView agent port is always allowed."},
            category="security", version="1.0.0", risk="high", os=["Ubuntu", "Debian"],
            params=[
                {"name": "allow_ports", "type": "string", "default": "22,80,443", "description": {"id": "Port yang diizinkan (koma)", "en": "Allowed ports (comma separated)"}},
            ],
            steps={
                "check": {"id": "Cek ufw tersedia & simpan rules lama", "en": "Check ufw available & save current rules"},
                "apply": {"id": "Default deny incoming, allow port terpilih, enable ufw", "en": "Default deny incoming, allow chosen ports, enable ufw"},
                "verify": {"id": "Heartbeat agent tetap jalan & SSH masih bisa", "en": "Agent heartbeat alive & SSH still reachable"},
                "rollback": {"id": "ufw disable & pulihkan rules lama", "en": "ufw disable & restore previous rules"},
            },
            builtin=True,
        ),
        RecipeModel(
            id="nodejs-pm2", name="nodejs-pm2",
            description={"id": "Node.js LTS + PM2 untuk menjalankan aplikasi Node di background.", "en": "Node.js LTS + PM2 to run Node apps in the background."},
            category="runtime", version="1.0.0", risk="medium", os=["Ubuntu", "Debian"],
            params=[
                {"name": "node_version", "type": "select", "options": ["20", "22", "24"], "default": "22", "description": {"id": "Versi Node.js", "en": "Node.js version"}},
            ],
            steps={
                "check": {"id": "Cek OS & versi node yang ada", "en": "Check OS & existing node version"},
                "apply": {"id": "Pasang Node dari NodeSource, npm i -g pm2, pm2 startup", "en": "Install Node from NodeSource, npm i -g pm2, pm2 startup"},
                "verify": {"id": "node -v & pm2 -v sesuai", "en": "node -v & pm2 -v match"},
                "rollback": {"id": "Uninstall node & pm2", "en": "Uninstall node & pm2"},
            },
            builtin=True,
        ),
        RecipeModel(
            id="hardening-basic", name="hardening-basic",
            description={"id": "Hardening dasar: fail2ban, unattended-upgrades, nonaktifkan login root SSH.", "en": "Basic hardening: fail2ban, unattended-upgrades, disable SSH root login."},
            category="security", version="0.9.0", risk="high", os=["Ubuntu", "Debian"],
            params=[
                {"name": "disable_password_auth", "type": "boolean", "default": False, "description": {"id": "Matikan login SSH dengan password", "en": "Disable SSH password login"}},
            ],
            steps={
                "check": {"id": "Pastikan ada user non-root dengan sudo & SSH key", "en": "Ensure a non-root sudo user with SSH key exists"},
                "apply": {"id": "Pasang fail2ban & unattended-upgrades, ubah sshd_config", "en": "Install fail2ban & unattended-upgrades, edit sshd_config"},
                "verify": {"id": "sshd -t valid, fail2ban aktif", "en": "sshd -t valid, fail2ban active"},
                "rollback": {"id": "Pulihkan sshd_config dari backup", "en": "Restore sshd_config from backup"},
            },
            builtin=True,
        ),
    ]
    db.add_all(recipes)

    reports = [
        ReportModel(
            id="RPT-0310", type="daily",
            title={"id": "Laporan Harian — Kemarin", "en": "Daily Report — Yesterday"},
            periodStart=_ago(60 * 48), periodEnd=_ago(60 * 24), createdAt=_ago(60 * 17),
            summary={
                "id": "Infrastruktur secara umum sehat. 2 insiden terjadi, 1 diselesaikan otomatis oleh AI. db-prod-01 perlu perhatian karena tren RAM naik.",
                "en": "Infrastructure is generally healthy. 2 incidents occurred, 1 resolved automatically by AI. db-prod-01 needs attention due to rising RAM trend.",
            },
            highlights=[
                {"label": {"id": "Uptime rata-rata", "en": "Average uptime"}, "value": "99.94%", "trend": "flat"},
                {"label": {"id": "Insiden", "en": "Incidents"}, "value": "2", "trend": "down"},
                {"label": {"id": "Aksi AI", "en": "AI actions"}, "value": "5", "trend": "up"},
                {"label": {"id": "CPU rata-rata", "en": "Average CPU"}, "value": "27%", "trend": "flat"},
            ],
            content={
                "id": "## Ringkasan\nInfrastruktur secara umum **sehat**. 7 dari 8 server online sepanjang hari.\n\n## Perhatian\n- **db-prod-01**: RAM naik 6% dalam 24 jam (sekarang 88%).\n- **backup-nas**: disk 81%. Perkiraan penuh dalam ±38 hari.",
                "en": "## Summary\nInfrastructure is generally **healthy**. 7 of 8 servers were online all day.\n\n## Attention\n- **db-prod-01**: RAM up 6% in 24h (now 88%).\n- **backup-nas**: disk at 81%. Estimated full in ~38 days.",
            },
        ),
        ReportModel(
            id="RPT-0309", type="weekly",
            title={"id": "Laporan Mingguan — Minggu 49", "en": "Weekly Report — Week 49"},
            periodStart=_ago(60 * 24 * 8), periodEnd=_ago(60 * 24), createdAt=_ago(60 * 24),
            summary={
                "id": "9 insiden minggu ini (turun 25%). AI menangani 6 secara otomatis atau dengan approval.",
                "en": "9 incidents this week (down 25%). AI handled 6 automatically or with approval.",
            },
            highlights=[
                {"label": {"id": "Insiden", "en": "Incidents"}, "value": "9", "trend": "down"},
                {"label": {"id": "MTTR", "en": "MTTR"}, "value": "6m 12s", "trend": "down"},
                {"label": {"id": "Aksi AI", "en": "AI actions"}, "value": "21", "trend": "up"},
                {"label": {"id": "Biaya AI", "en": "AI cost"}, "value": "$0.84", "trend": "flat"},
            ],
            content={
                "id": "## Ringkasan Minggu Ini\n- 9 insiden (minggu lalu 12)\n- Waktu pemulihan rata-rata (MTTR) **6 menit 12 detik**\n- Tidak ada downtime di server production",
                "en": "## This Week\n- 9 incidents (last week 12)\n- Mean time to recovery (MTTR) **6 min 12 s**\n- No downtime on production servers",
            },
        ),
    ]
    db.add_all(reports)

    rules = [
        AlertRuleModel(id="AR-1", name="HighCPU", metric="cpu", operator=">", threshold=90, durationMin=5, severity="critical", scope="all", enabled=True, aiAutoInvestigate=True),
        AlertRuleModel(id="AR-2", name="HighRAM", metric="ram", operator=">", threshold=85, durationMin=5, severity="warning", scope="all", enabled=True, aiAutoInvestigate=True),
        AlertRuleModel(id="AR-3", name="DiskFull", metric="disk", operator=">", threshold=90, durationMin=1, severity="warning", scope="all", enabled=True, aiAutoInvestigate=True),
        AlertRuleModel(id="AR-4", name="SwapHeavy", metric="swap", operator=">", threshold=50, durationMin=10, severity="warning", scope="production", enabled=True, aiAutoInvestigate=False),
        AlertRuleModel(id="AR-5", name="HighLoad", metric="load1", operator=">", threshold=4, durationMin=10, severity="info", scope="production", enabled=False, aiAutoInvestigate=False),
    ]
    db.add_all(rules)

    audits = [
        AuditEntryModel(id="AU-9031", at=_ago(10), actor="ai", actorName="HyperView AI", action="approval.request", target="cbt-server", decision="REQUIRE_APPROVAL", detail={"id": "edit_config www.conf (medium) — server production mode Sebagian", "en": "edit_config www.conf (medium) — production server in Supervised mode"}, ip=None),
        AuditEntryModel(id="AU-9030", at=_ago(11), actor="ai", actorName="HyperView AI", action="approval.request", target="cbt-server", decision="REQUIRE_APPROVAL", detail={"id": "reload_service php8.2-fpm (low) — env production mewajibkan approval", "en": "reload_service php8.2-fpm (low) — production env requires approval"}, ip=None),
        AuditEntryModel(id="AU-9024", at=_ago(120), actor="ai", actorName="HyperView AI", action="tool.call", target="vps-sg-01", decision="DENY", detail={"id": 'run_script "iptables -F" diblokir hard-deny list', "en": 'run_script "iptables -F" blocked by hard-deny list'}, ip=None),
        AuditEntryModel(id="AU-9022", at=_ago(298), actor="ai", actorName="HyperView AI", action="job.execute", target="lab-ubuntu-01", decision="ALLOW", detail={"id": "clear_cache (low) — mode Full Access", "en": "clear_cache (low) — Full Access mode"}, ip=None),
        AuditEntryModel(id="AU-9021", at=_ago(320), actor="admin", actorName="admin", action="recipe.run", target="lab-ubuntu-01", decision="ALLOW", detail={"id": "Recipe nginx v1.0.0", "en": "Recipe nginx v1.0.0"}, ip="192.168.1.10"),
    ]
    db.add_all(audits)

    providers = [
        AIProviderModel(
            id="prov-1", name="OpenRouter", type="openrouter", baseUrl="https://openrouter.ai/api/v1",
            model="anthropic/claude-sonnet-4.5", apiKeyEncrypted="", apiKeyMasked="sk-or-...demo",
            role="agent", supportsTools=True, isDefault=True, status="ok", tokensToday=182400, costTodayUsd=0.62,
        ),
        AIProviderModel(
            id="prov-2", name="DeepSeek", type="deepseek", baseUrl="https://api.deepseek.com",
            model="deepseek-chat", apiKeyEncrypted="", apiKeyMasked="sk-...demo",
            role="summary", supportsTools=True, isDefault=False, status="ok", tokensToday=54100, costTodayUsd=0.03,
        ),
    ]
    db.add_all(providers)

    channels = [
        NotificationChannelModel(id="ch-telegram", type="telegram", enabled=True, available=True, config={"botToken": "7012...:AAH...x9Q", "chatId": "123456789"}, events=["incident", "approval", "ai_action", "report", "agent_offline"]),
        NotificationChannelModel(id="ch-email", type="email", enabled=False, available=True, config={"smtpHost": "smtp.gmail.com", "smtpPort": "587", "username": "", "appPassword": "", "toEmail": ""}, events=["incident", "agent_offline", "report"]),
        NotificationChannelModel(id="ch-discord", type="discord", enabled=False, available=True, config={"webhookUrl": "", "username": "HyperView Alerts"}, events=["incident", "agent_offline", "report"]),
        NotificationChannelModel(id="ch-whatsapp", type="whatsapp", enabled=False, available=True, config={"provider": "fonnte", "phone": "", "apiToken": "", "apiUrl": "", "session": "default"}, events=["incident", "agent_offline"]),
    ]
    db.add_all(channels)

    db.add(
        PolicySettingsModel(
            id="global",
            globalMode="supervised",
            envModes={"production": "supervised", "staging": "supervised", "lab": "autonomous"},
            supervisedMatrix={"read": "auto", "low": "auto", "medium": "approval", "high": "approval"},
            rateLimitPerHour=10,
            circuitBreakerFailures=2,
            maintenanceWindow={"enabled": False, "start": "01:00", "end": "05:00"},
            autoSnapshotBeforeHigh=True,
            hardDeny=[
                "rm -rf /",
                "mkfs",
                "dd of=/dev/*",
                "iptables -F",
                "userdel / passwd root",
                "systemctl stop hyperview-agent",
                "shutdown / poweroff",
                "curl | sh",
            ],
            killSwitch=False,
        )
    )

    db.add(
        ChatSessionModel(
            id="chat-welcome",
            title="HyperView Ops #1",
            createdAt=_ago(10),
            targetServerId=None,
            messages=[],
        )
    )

    db.commit()
    _seed_observability(db)
