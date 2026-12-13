import math
import random
import uuid
from datetime import datetime, timedelta, timezone
import httpx
from sqlalchemy.orm import Session
from app.models import (
    AgentAuthModel,
    ApprovalModel,
    AuditEntryModel,
    IncidentModel,
    JobModel,
    LogEntryModel,
    MetricSampleModel,
    NotificationChannelModel,
    PolicySettingsModel,
    RecipeModel,
    ServerModel,
)
from app.policy import evaluate_policy


async def send_telegram_message(db: Session, text: str) -> tuple[bool, str]:
    ch = db.query(NotificationChannelModel).filter_by(type="telegram").first()
    if not ch or not ch.enabled:
        return False, "Telegram channel disabled"
    cfg = ch.config or {}
    token = str(cfg.get("botToken", "")).strip()
    chat_id = str(cfg.get("chatId", "")).strip()
    if not token or not chat_id or "..." in token or chat_id == "123456789":
        return False, "Telegram demo config (set real botToken & chatId)"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            res = await client.post(
                f"https://api.telegram.org/bot{token}/sendMessage",
                json={"chat_id": chat_id, "text": text, "parse_mode": "HTML"},
            )
            res.raise_for_status()
        return True, "Sent"
    except Exception as e:
        return False, str(e)


def _recipe_shell_command(recipe_id: str, params: dict) -> str:
    if recipe_id == "nginx":
        return "export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y nginx && systemctl enable --now nginx && nginx -t"
    if recipe_id == "lemp-stack":
        php_v = str(params.get("php_version", "8.3"))
        return f"export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y nginx mariadb-server php{php_v}-fpm php{php_v}-mysql || apt-get install -y nginx mariadb-server php-fpm php-mysql; systemctl enable --now nginx mariadb"
    if recipe_id == "docker":
        return "export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y docker.io && systemctl enable --now docker && docker --version"
    if recipe_id == "ufw-basic":
        ports = str(params.get("allow_ports", "22,80,443")).split(",")
        allows = " && ".join(f"ufw allow {p.strip()}/tcp" for p in ports if p.strip().isdigit())
        return f"export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y ufw && ufw allow 22/tcp && {allows or 'ufw allow 80/tcp'} && ufw --force enable && ufw status"
    if recipe_id == "nodejs-pm2":
        return "export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y nodejs npm && npm install -g pm2 && node -v && pm2 -v"
    if recipe_id == "hardening-basic":
        return "export DEBIAN_FRONTEND=noninteractive && apt-get update -qq && apt-get install -y fail2ban unattended-upgrades && systemctl enable --now fail2ban && fail2ban-client status"
    return f"echo 'Executed recipe {recipe_id}'"


def _queue_real_agent_job(
    db: Session,
    *,
    server_id: str,
    title: dict,
    kind: str,
    tool: str,
    command: str,
    triggered_by: str,
    approval_id: str | None = None,
    initial_logs: list[str] | None = None,
) -> JobModel | None:
    auth = db.query(AgentAuthModel).filter_by(serverId=server_id, isReal=True).first()
    if not auth:
        return None
    job_id = f"JOB-{random.randint(6000, 9999)}"
    job = JobModel(
        id=job_id,
        serverId=server_id,
        title=title,
        kind=kind,
        tool=tool,
        status="queued",
        triggeredBy=triggered_by,
        approvalId=approval_id,
        startedAt=now_iso(),
        finishedAt=None,
        log=(initial_logs or []) + [f"[queue] waiting for VM agent to pick up task {job_id}...", f"$ {command}"],
    )
    db.add(job)
    cmds = list(auth.pendingCommands or [])
    cmds.append({"jobId": job_id, "command": command, "kind": kind})
    auth.pendingCommands = cmds
    db.commit()
    db.refresh(job)
    return job


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def append_audit(
    db: Session,
    *,
    actor: str,
    actor_name: str,
    action: str,
    target: str,
    decision: str | None,
    detail: dict,
    ip: str | None = None,
) -> AuditEntryModel:
    entry = AuditEntryModel(
        id=f"AU-{uuid.uuid4().hex[:6].upper()}",
        at=now_iso(),
        actor=actor,
        actorName=actor_name,
        action=action,
        target=target,
        decision=decision,
        detail=detail,
        ip=ip,
    )
    db.add(entry)
    db.commit()
    return entry


def get_policy_dict(db: Session) -> dict:
    p = db.query(PolicySettingsModel).filter_by(id="global").first()
    if not p:
        return {}
    return {
        "globalMode": p.globalMode,
        "envModes": p.envModes,
        "supervisedMatrix": p.supervisedMatrix,
        "rateLimitPerHour": p.rateLimitPerHour,
        "circuitBreakerFailures": p.circuitBreakerFailures,
        "maintenanceWindow": p.maintenanceWindow,
        "autoSnapshotBeforeHigh": p.autoSnapshotBeforeHigh,
        "hardDeny": p.hardDeny,
        "killSwitch": p.killSwitch,
    }


def get_metric_series(srv: ServerModel, metric: str, range_str: str, db: Session | None = None) -> list[list[float]]:
    if db is not None:
        range_ms = {"1h": 3_600_000, "6h": 21_600_000, "24h": 86_400_000, "7d": 604_800_000}.get(range_str, 3_600_000)
        cutoff = (datetime.now(timezone.utc).timestamp() * 1000) - range_ms
        samples = (
            db.query(MetricSampleModel)
            .filter(MetricSampleModel.serverId == srv.id, MetricSampleModel.ts >= cutoff)
            .order_by(MetricSampleModel.ts.asc())
            .all()
        )
        if samples:
            return [[s.ts, float(getattr(s, metric, 0.0))] for s in samples[-120:]]

    current = float((srv.metrics or {}).get(metric, 0))
    counts = {"1h": 30, "6h": 36, "24h": 48, "7d": 56}
    step_ms = {"1h": 120_000, "6h": 600_000, "24h": 1_800_000, "7d": 10_800_000}
    n = counts.get(range_str, 30)
    step = step_ms.get(range_str, 120_000)
    end_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    seed = sum(ord(c) for c in f"{srv.id}:{metric}:{range_str}")
    pts: list[list[float]] = []

    for i in range(n):
        t = end_ms - (n - 1 - i) * step
        if srv.status == "offline":
            pts.append([t, current if metric == "disk" else 0.0])
            continue
        progress = i / max(1, n - 1)
        wave = math.sin((i + seed) * 0.45) * 6.0 + math.cos((i + seed) * 0.22) * 3.5
        if srv.id == "srv-03" and metric in ("cpu", "ram"):
            base = 36 + wave * 0.8 if progress < 0.55 else 40 + ((progress - 0.55) / 0.45) * (current - 40)
        elif srv.id == "srv-02" and metric == "ram":
            base = current - (1 - progress) * 8 + wave * 0.3
        elif metric == "disk":
            base = current - (1 - progress) * 0.8
        else:
            base = current + wave * (0.08 if metric == "load1" else 1.0)
        hi = 150.0 if metric in ("netIn", "netOut") else (10.0 if metric == "load1" else 100.0)
        val = current if i == n - 1 else max(0.0, min(hi, base))
        pts.append([t, round(val, 2 if metric == "load1" else 1)])
    return pts


def get_server_processes(srv: ServerModel, db: Session | None = None) -> list[dict]:
    if db is not None:
        auth = db.query(AgentAuthModel).filter_by(serverId=srv.id, isReal=True).first()
        if auth and auth.latestProcesses:
            return list(auth.latestProcesses)
    if srv.status == "offline":
        return []
    if srv.id == "srv-03":
        return [
            {"pid": 4821, "user": "www-data", "cpu": 39.4, "mem": 18.2, "command": "php-fpm: pool www (/var/www/cbt/submit.php)"},
            {"pid": 4822, "user": "www-data", "cpu": 28.1, "mem": 16.8, "command": "php-fpm: pool www (/var/www/cbt/submit.php)"},
            {"pid": 1205, "user": "mysql", "cpu": 19.6, "mem": 38.4, "command": "/usr/sbin/mariadbd --basedir=/usr"},
            {"pid": 4830, "user": "www-data", "cpu": 8.2, "mem": 9.1, "command": "/usr/sbin/apache2 -k start"},
            {"pid": 912, "user": "root", "cpu": 0.4, "mem": 0.8, "command": "/usr/local/bin/hyperview-agent --config /etc/hyperview/agent.yaml"},
        ]
    if srv.id == "srv-02":
        return [
            {"pid": 1104, "user": "mysql", "cpu": 34.2, "mem": 72.1, "command": "/usr/sbin/mysqld --innodb-buffer-pool-size=11G"},
            {"pid": 902, "user": "root", "cpu": 2.1, "mem": 1.4, "command": "/usr/local/bin/hyperview-agent"},
        ]
    cpu = float((srv.metrics or {}).get("cpu", 10))
    svc_name = (srv.services[0]["name"] if srv.services else "app")
    return [
        {"pid": 2140, "user": "www-data", "cpu": round(cpu * 0.45, 1), "mem": 14.2, "command": f"{svc_name}: worker process"},
        {"pid": 1408, "user": "root", "cpu": round(cpu * 0.2, 1), "mem": 8.6, "command": "/usr/bin/dockerd -H fd://"},
        {"pid": 882, "user": "root", "cpu": 0.4, "mem": 1.1, "command": "/usr/local/bin/hyperview-agent --config /etc/hyperview/agent.yaml"},
    ]


def get_server_logs(srv: ServerModel, db: Session | None = None) -> list[str]:
    if db is not None:
        real_logs = (
            db.query(LogEntryModel)
            .filter_by(serverId=srv.id)
            .order_by(LogEntryModel.ts.desc())
            .limit(40)
            .all()
        )
        if real_logs:
            return [f"[{e.level.upper()}] {e.service}: {e.message}" for e in reversed(real_logs)]
    if srv.status == "offline":
        return ["[hyperview] Agent unreachable — last heartbeat received >3 hours ago."]
    if srv.id == "srv-03":
        return [
            "Dec 11 00:12:14 cbt-server php-fpm[4821]: [WARNING] [pool www] server reached pm.max_children setting (50), consider raising it",
            "Dec 11 00:12:19 cbt-server php-fpm[4821]: [WARNING] script execution duration exceeded 30s in /var/www/cbt/submit.php",
            'Dec 11 00:12:25 cbt-server mariadbd[1205]: [Warning] Aborted connection 9412 to db: "cbt" user: "cbt_app" (Got timeout reading communication packets)',
            "Dec 11 00:13:02 cbt-server apache2[4830]: [proxy_fcgi:error] AH01067: Failed to read FastCGI header",
            "Dec 11 00:13:40 cbt-server hyperview-agent[912]: telemetry pushed cpu=97.0% ram=93.0% swap=52.0%",
        ]
    m = srv.metrics or {}
    return [
        f"Dec 11 00:15:01 {srv.name} systemd[1]: Started hyperview-agent telemetry heartbeat.",
        f"Dec 11 00:16:12 {srv.name} hyperview-agent[882]: metrics pushed cpu={m.get('cpu', 0)}% ram={m.get('ram', 0)}% disk={m.get('disk', 0)}%",
        f"Dec 11 00:17:04 {srv.name} sshd[512]: Accepted publickey for admin from 192.168.1.10 port 54122",
    ]


def execute_service_action(
    db: Session,
    *,
    server_id: str,
    service: str,
    action: str,
    triggered_by: str = "admin",
) -> dict:
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if not srv:
        return {"decision": "DENY", "reason": {"id": "Server tidak ditemukan.", "en": "Server not found."}}

    risk = "high" if action == "stop" else "low"
    cmd = f"systemctl {action} {service}"
    policy = get_policy_dict(db)
    res = evaluate_policy(
        server_name=srv.name,
        server_env=srv.env,
        server_mode_override=srv.modeOverride,
        risk=risk,
        command=cmd,
        policy=policy,
    )

    append_audit(
        db,
        actor=triggered_by,
        actor_name="HyperView AI" if triggered_by == "ai" else "admin",
        action=f"service.{action}",
        target=f"{srv.name}:{service}",
        decision=res["decision"],
        detail=res["reason"],
        ip="192.168.1.10" if triggered_by == "admin" else None,
    )

    if res["decision"] == "DENY":
        return {"decision": "DENY", "reason": res["reason"]}

    if res["decision"] == "REQUIRE_APPROVAL" and triggered_by == "ai":
        apr = ApprovalModel(
            id=f"APR-{random.randint(310, 999)}",
            serverId=server_id,
            incidentId=None,
            tool=f"{action}_service",
            params={"service": service},
            risk=risk,
            reason={"id": f"AI meminta {action} layanan {service} di {srv.name}.", "en": f"AI requested to {action} service {service} on {srv.name}."},
            plan=[
                {"id": f"Periksa status {service}", "en": f"Check {service} status"},
                {"id": f"Jalankan {cmd}", "en": f"Run {cmd}"},
                {"id": "Verifikasi layanan aktif kembali", "en": "Verify service health"},
            ],
            preview=cmd,
            rollback=f"systemctl start {service}" if action == "stop" else None,
            requestedAt=now_iso(),
            requestedBy="ai",
            status="pending",
            decidedAt=None,
        )
        db.add(apr)
        db.commit()
        return {"decision": "REQUIRE_APPROVAL", "reason": res["reason"], "approvalId": apr.id}

    queued = _queue_real_agent_job(
        db,
        server_id=server_id,
        title={"id": f"{action.upper()} {service}", "en": f"{action.upper()} {service}"},
        kind="action",
        tool=f"{action}_service",
        command=cmd,
        triggered_by=triggered_by,
        initial_logs=[f"[policy] mode={res['effectiveMode']} decision={res['decision']}"],
    )
    if queued:
        return {"decision": "ALLOW", "reason": res["reason"], "jobId": queued.id}

    next_status = "stopped" if action == "stop" else "running"
    services = list(srv.services or [])
    for sv in services:
        if sv.get("name") == service:
            sv["status"] = next_status
    srv.services = services

    job = JobModel(
        id=f"JOB-{random.randint(5020, 5999)}",
        serverId=server_id,
        title={"id": f"{action.upper()} {service}", "en": f"{action.upper()} {service}"},
        kind="action",
        tool=f"{action}_service",
        status="success",
        triggeredBy=triggered_by,
        approvalId=None,
        startedAt=now_iso(),
        finishedAt=now_iso(),
        log=[
            f"[policy] mode={res['effectiveMode']} decision={res['decision']}",
            f"$ {cmd}",
            f"[agent] executing signed command on {srv.name}...",
            f"[verify] {service} is {next_status}",
            "[done] exit code 0",
        ],
    )
    db.add(job)
    db.commit()
    return {"decision": "ALLOW", "reason": res["reason"], "jobId": job.id}


def execute_recipe(
    db: Session,
    *,
    recipe_id: str,
    server_id: str,
    params: dict,
    triggered_by: str = "admin",
) -> dict:
    recipe = db.query(RecipeModel).filter_by(id=recipe_id).first()
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if not recipe or not srv:
        return {"decision": "DENY", "reason": {"id": "Recipe atau server tidak ditemukan.", "en": "Recipe or server not found."}}

    policy = get_policy_dict(db)
    res = evaluate_policy(
        server_name=srv.name,
        server_env=srv.env,
        server_mode_override=srv.modeOverride,
        risk=recipe.risk,
        command=f"recipe:{recipe.name}",
        policy=policy,
    )

    param_str = ", ".join(f"{k}={v}" for k, v in params.items())
    append_audit(
        db,
        actor=triggered_by,
        actor_name="HyperView AI" if triggered_by == "ai" else "admin",
        action="recipe.trigger",
        target=f"{srv.name}:{recipe.name}",
        decision=res["decision"],
        detail={
            "id": f"Recipe {recipe.name} ({param_str or 'default'}) → {res['decision']}",
            "en": f"Recipe {recipe.name} ({param_str or 'default'}) → {res['decision']}",
        },
        ip="192.168.1.10" if triggered_by == "admin" else None,
    )

    if res["decision"] == "DENY":
        return {"decision": "DENY", "reason": res["reason"]}

    if res["decision"] == "REQUIRE_APPROVAL":
        cli_params = " ".join(f"--{k}={v}" for k, v in params.items())
        apr = ApprovalModel(
            id=f"APR-{random.randint(310, 999)}",
            serverId=server_id,
            incidentId=None,
            tool="run_recipe",
            params={"recipe": recipe.name, **params},
            risk=recipe.risk,
            reason={"id": f'Menjalankan recipe "{recipe.name}" di {srv.name} ({srv.env}).', "en": f'Run recipe "{recipe.name}" on {srv.name} ({srv.env}).'},
            plan=[recipe.steps["check"], recipe.steps["apply"], recipe.steps["verify"]],
            preview=f"hyperview-recipe run {recipe.name} --target {srv.name} {cli_params}".strip(),
            rollback=f"hyperview-recipe rollback {recipe.name} --target {srv.name}",
            requestedAt=now_iso(),
            requestedBy="ai",
            status="pending",
            decidedAt=None,
        )
        db.add(apr)
        db.commit()
        return {"decision": "REQUIRE_APPROVAL", "reason": res["reason"], "approvalId": apr.id}

    queued = _queue_real_agent_job(
        db,
        server_id=server_id,
        title={"id": f"Recipe: {recipe.name}", "en": f"Recipe: {recipe.name}"},
        kind="recipe",
        tool="run_recipe",
        command=_recipe_shell_command(recipe.id, params),
        triggered_by=triggered_by,
        initial_logs=[f"[recipe] {recipe.name} v{recipe.version} params={{{param_str}}}"],
    )
    if queued:
        return {"decision": "ALLOW", "reason": res["reason"], "jobId": queued.id}

    tags = list(srv.tags or [])
    if recipe.name not in tags:
        tags.append(recipe.name)
        srv.tags = tags

    job = JobModel(
        id=f"JOB-{random.randint(5020, 5999)}",
        serverId=server_id,
        title={"id": f"Recipe: {recipe.name}", "en": f"Recipe: {recipe.name}"},
        kind="recipe",
        tool="run_recipe",
        status="success",
        triggeredBy=triggered_by,
        approvalId=None,
        startedAt=now_iso(),
        finishedAt=now_iso(),
        log=[
            f"[recipe] {recipe.name} v{recipe.version} params={{{param_str}}}",
            f"[check] verifying {srv.os} compatibility and prerequisites... OK",
            f"[apply] applying {recipe.name} configuration...",
            "[apply] enabling systemd services and testing config...",
            "[verify] health check passed!",
            f"[done] recipe {recipe.name} finished with exit code 0",
        ],
    )
    db.add(job)
    db.commit()
    return {"decision": "ALLOW", "reason": res["reason"], "jobId": job.id}


def approve_request(db: Session, approval_id: str) -> JobModel | None:
    apr = db.query(ApprovalModel).filter_by(id=approval_id).first()
    if not apr or apr.status != "pending":
        return None
    srv = db.query(ServerModel).filter_by(id=apr.serverId).first()
    ts = now_iso()
    apr.status = "approved"
    apr.decidedAt = ts

    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="approval.approve",
        target=srv.name if srv else apr.serverId,
        decision="ALLOW",
        detail={"id": f"{apr.id} ({apr.tool}) disetujui admin", "en": f"{apr.id} ({apr.tool}) approved by admin"},
        ip="192.168.1.10",
    )

    first_line = (apr.preview or "").splitlines()[0] if apr.preview else apr.tool
    real_cmd = apr.preview or first_line
    if apr.tool == "run_recipe":
        rec_id = str((apr.params or {}).get("recipe", ""))
        if rec_id:
            real_cmd = _recipe_shell_command(rec_id, apr.params or {})
    queued = _queue_real_agent_job(
        db,
        server_id=apr.serverId,
        title={"id": f"{apr.tool} ({apr.id})", "en": f"{apr.tool} ({apr.id})"},
        kind="recipe" if apr.tool == "run_recipe" else ("script" if apr.tool == "run_script" else "action"),
        tool=apr.tool,
        command=real_cmd,
        triggered_by="ai",
        approval_id=apr.id,
        initial_logs=[f"[approval] {apr.id} approved by admin"],
    )
    if queued:
        return queued

    job = JobModel(
        id=f"JOB-{random.randint(5030, 5999)}",
        serverId=apr.serverId,
        title={"id": f"{apr.tool} ({apr.id})", "en": f"{apr.tool} ({apr.id})"},
        kind="recipe" if apr.tool == "run_recipe" else ("script" if apr.tool == "run_script" else "action"),
        tool=apr.tool,
        status="success",
        triggeredBy="ai",
        approvalId=apr.id,
        startedAt=ts,
        finishedAt=ts,
        log=[
            f"[approval] {apr.id} approved by admin",
            "[agent] verifying Ed25519 command signature... OK",
            f"$ {first_line}",
            f"[agent] executing on {srv.name if srv else apr.serverId}...",
            "[verify] post-action telemetry check passed",
            "[done] exit code 0",
        ],
    )
    db.add(job)

    if apr.serverId == "srv-03" and srv:
        srv.status = "online"
        m = dict(srv.metrics or {})
        m.update({"cpu": 29, "ram": 56, "swap": 12, "load1": 1.05})
        srv.metrics = m
        inc = db.query(IncidentModel).filter_by(id="INC-1042").first()
        if inc:
            inc.status = "resolved"
            inc.resolvedAt = ts
            inc.timeline = list(inc.timeline or []) + [
                {
                    "at": ts,
                    "type": "resolved",
                    "message": {
                        "id": f"Admin menyetujui {apr.id}. CPU turun ke 29%, insiden selesai.",
                        "en": f"Admin approved {apr.id}. CPU dropped to 29%, incident resolved.",
                    },
                }
            ]
    elif apr.incidentId:
        inc = db.query(IncidentModel).filter_by(id=apr.incidentId).first()
        if inc:
            inc.status = "resolved"
            inc.resolvedAt = ts
            inc.timeline = list(inc.timeline or []) + [
                {
                    "at": ts,
                    "type": "resolved",
                    "message": {
                        "id": f"Tindakan {apr.id} selesai dijalankan. Insiden ditutup.",
                        "en": f"Action {apr.id} completed. Incident closed.",
                    },
                }
            ]

    db.commit()
    db.refresh(job)
    return job
