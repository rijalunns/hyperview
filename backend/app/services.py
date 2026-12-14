import asyncio
import math
import random
import re
import smtplib
import ssl
import uuid
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import httpx
from sqlalchemy.orm import Session
from app.models import (
    AgentAuthModel,
    AlertRuleModel,
    AlertSilenceModel,
    AlertStateModel,
    ApprovalModel,
    AuditEntryModel,
    AutomationModel,
    IncidentModel,
    JobModel,
    LogEntryModel,
    MetricSampleModel,
    NotificationChannelModel,
    PolicySettingsModel,
    RecipeModel,
    ServerModel,
)
from app.policy import evaluate_policy, match_hard_deny
from app.security import decrypt_channel_config


async def send_telegram_message(db: Session, text: str) -> tuple[bool, str]:
    ch = db.query(NotificationChannelModel).filter_by(type="telegram").first()
    if not ch or not ch.enabled:
        return False, "Telegram channel disabled"
    cfg = decrypt_channel_config(ch.config)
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


async def send_discord_message(
    db: Session,
    *,
    title: str,
    message: str,
    severity: str = "info",
) -> tuple[bool, str]:
    ch = db.query(NotificationChannelModel).filter_by(type="discord").first()
    if not ch or not ch.enabled:
        return False, "Discord channel disabled"
    cfg = decrypt_channel_config(ch.config)
    webhook_url = str(cfg.get("webhookUrl", "")).strip()
    if not webhook_url.startswith(("http://", "https://")):
        return False, "Invalid or empty Discord Webhook URL"
    username = str(cfg.get("username", "")).strip() or "HyperView Alerts"
    color_map = {
        "critical": 0xC25555,
        "warning": 0xC58B3B,
        "resolved": 0x4D8B7D,
        "info": 0x4F7CAC,
    }
    payload = {
        "username": username,
        "embeds": [
            {
                "title": title[:256],
                "description": message[:4000],
                "color": color_map.get(severity, 0x4F7CAC),
                "footer": {"text": "HyperView Monitoring"},
            }
        ],
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            res = await client.post(webhook_url, json=payload)
            res.raise_for_status()
        return True, "Sent to Discord"
    except Exception as e:
        return False, str(e)


def _send_smtp_sync(
    *,
    smtp_host: str,
    smtp_port: int,
    username: str,
    app_password: str,
    to_email: str,
    subject: str,
    body_text: str,
    body_html: str | None = None,
) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = username
    msg["To"] = to_email
    msg.set_content(body_text)
    if body_html:
        msg.add_alternative(body_html, subtype="html")

    clean_pw = app_password.replace(" ", "")
    if smtp_port == 465:
        ctx = ssl.create_default_context()
        with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15, context=ctx) as server:
            server.login(username, clean_pw)
            server.send_message(msg)
    else:
        ctx = ssl.create_default_context()
        with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
            server.ehlo()
            server.starttls(context=ctx)
            server.ehlo()
            server.login(username, clean_pw)
            server.send_message(msg)


async def send_email_message(
    db: Session,
    *,
    subject: str,
    body_text: str,
    body_html: str | None = None,
) -> tuple[bool, str]:
    ch = db.query(NotificationChannelModel).filter_by(type="email").first()
    if not ch or not ch.enabled:
        return False, "Gmail/Email channel disabled"
    cfg = decrypt_channel_config(ch.config)
    smtp_host = str(cfg.get("smtpHost", "")).strip() or "smtp.gmail.com"
    try:
        smtp_port = int(cfg.get("smtpPort") or 587)
    except ValueError:
        smtp_port = 587
    username = str(cfg.get("username", "")).strip()
    app_password = str(cfg.get("appPassword", "")).strip()
    to_email = str(cfg.get("toEmail", "")).strip() or username
    if not username or not app_password:
        return False, "Gmail address and App Password are required"
    try:
        await asyncio.to_thread(
            _send_smtp_sync,
            smtp_host=smtp_host,
            smtp_port=smtp_port,
            username=username,
            app_password=app_password,
            to_email=to_email,
            subject=subject,
            body_text=body_text,
            body_html=body_html,
        )
        return True, f"Sent to {to_email}"
    except Exception as e:
        return False, str(e)


async def send_whatsapp_message(
    db: Session,
    *,
    title: str,
    message: str,
) -> tuple[bool, str]:
    ch = db.query(NotificationChannelModel).filter_by(type="whatsapp").first()
    if not ch or not ch.enabled:
        return False, "WhatsApp channel disabled"
    cfg = decrypt_channel_config(ch.config)
    provider = str(cfg.get("provider", "fonnte")).strip().lower()
    phone = str(cfg.get("phone", "")).strip().replace(" ", "").lstrip("+")
    token = str(cfg.get("apiToken", "")).strip()
    api_url = str(cfg.get("apiUrl", "")).strip()
    session_name = str(cfg.get("session", "")).strip() or "default"
    if not phone:
        return False, "Destination WhatsApp number is required"

    full_text = f"*{title}*\n{message}"
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            if provider == "fonnte":
                if not token:
                    return False, "Fonnte API Token is required"
                res = await client.post(
                    "https://api.fonnte.com/send",
                    headers={"Authorization": token},
                    data={"target": phone, "message": full_text},
                )
                res.raise_for_status()
                data = res.json() if "application/json" in (res.headers.get("content-type") or "").lower() else {}
                if isinstance(data, dict) and data.get("status") is False:
                    return False, str(data.get("reason") or "Fonnte rejected message")
            elif provider == "waha":
                base = (api_url or "http://localhost:3000").rstrip("/")
                headers = {"Content-Type": "application/json"}
                if token:
                    headers["X-Api-Key"] = token
                chat_id = phone if "@" in phone else f"{phone}@c.us"
                res = await client.post(
                    f"{base}/api/sendText",
                    headers=headers,
                    json={"session": session_name, "chatId": chat_id, "text": full_text},
                )
                res.raise_for_status()
            elif provider == "callmebot":
                if not token:
                    return False, "CallMeBot API Key is required"
                res = await client.get(
                    "https://api.callmebot.com/whatsapp.php",
                    params={"phone": phone, "text": full_text, "apikey": token},
                )
                res.raise_for_status()
            elif provider == "webhook":
                if not api_url.startswith(("http://", "https://")):
                    return False, "WhatsApp Webhook URL must start with http:// or https://"
                headers = {"Content-Type": "application/json"}
                if token:
                    headers["Authorization"] = f"Bearer {token}"
                res = await client.post(
                    api_url,
                    headers=headers,
                    json={"to": phone, "title": title, "message": message, "text": full_text},
                )
                res.raise_for_status()
            else:
                return False, f"Unsupported WhatsApp provider: {provider}"
        return True, f"Sent via WhatsApp ({provider})"
    except Exception as e:
        return False, str(e)


async def dispatch_alert_notifications(
    db: Session,
    *,
    event: str,
    title: str,
    message: str,
    html: str | None = None,
    severity: str = "info",
    **_ignored,
) -> dict[str, dict]:
    channels = (
        db.query(NotificationChannelModel)
        .filter_by(enabled=True, available=True)
        .all()
    )
    results: dict[str, dict] = {}
    tg_text = html or f"<b>{title}</b>\n{message}"
    email_html = (
        f"<div style='font-family:sans-serif;line-height:1.5'><h3>{title}</h3>"
        f"<pre style='font-family:monospace;white-space:pre-wrap'>{message}</pre></div>"
    )
    for ch in channels:
        events = list(ch.events or [])
        if events and event not in events:
            continue
        try:
            if ch.type == "telegram":
                ok, detail = await send_telegram_message(db, tg_text)
            elif ch.type == "discord":
                ok, detail = await send_discord_message(db, title=title, message=message, severity=severity)
            elif ch.type == "email":
                ok, detail = await send_email_message(
                    db,
                    subject=f"[HyperView] {title}",
                    body_text=message,
                    body_html=email_html,
                )
            elif ch.type == "whatsapp":
                ok, detail = await send_whatsapp_message(db, title=title, message=message)
            else:
                continue
        except Exception as e:
            ok, detail = False, str(e)
        results[ch.type] = {"ok": ok, "detail": detail}
    return results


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


# ---------------------------------------------------------------------------
# Non-AI Script Automation Engine (0 AI Tokens)
# ---------------------------------------------------------------------------
def _resolve_automation_targets(
    db: Session,
    target: str,
    override_server_id: str | None = None,
    *,
    online_only: bool = True,
) -> list[ServerModel]:
    if override_server_id:
        srv = db.query(ServerModel).filter_by(id=override_server_id).first()
        if not srv:
            return []
        if online_only and srv.status == "offline":
            return []
        return [srv]

    q = db.query(ServerModel)
    if target == "all":
        rows = q.all()
    elif target.startswith("env:"):
        rows = q.filter_by(env=target[4:]).all()
    else:
        rows = q.filter_by(id=target).all()

    if online_only:
        online_rows = [s for s in rows if s.status != "offline"]
        if online_rows:
            return online_rows
        return []
    return rows


def execute_automation(
    db: Session,
    auto: AutomationModel,
    *,
    override_server_id: str | None = None,
    triggered_by: str = "admin",
    now_dt: datetime | None = None,
    is_retry: bool = False,
) -> dict:
    now_dt = now_dt or datetime.now(timezone.utc)
    ts = now_dt.isoformat()
    if not is_retry:
        auto.lastRetryAttempt = 0

    denied = match_hard_deny(auto.script)
    if denied:
        auto.lastStatus = "blocked"
        auto.lastRunAt = ts
        append_audit(
            db,
            actor=triggered_by,
            actor_name="Scheduler" if triggered_by == "schedule" else ("AutoScript" if triggered_by == "automation" else "admin"),
            action="automation.blocked",
            target=auto.name,
            decision="DENY",
            detail=denied,
            ip="192.168.1.10" if triggered_by == "admin" else None,
        )
        db.commit()
        return {"ok": False, "decision": "DENY", "reason": denied, "jobs": [], "notifications": []}

    online_only = triggered_by in ("schedule", "automation")
    targets = _resolve_automation_targets(
        db,
        auto.targetServerId,
        override_server_id,
        online_only=True,
    )
    if not targets and not online_only:
        # Manual run fallback if target server happens to be offline but exists
        targets = _resolve_automation_targets(
            db,
            auto.targetServerId,
            override_server_id,
            online_only=False,
        )

    if not targets:
        return {
            "ok": False,
            "decision": "ALLOW",
            "reason": {"id": "Tidak ada server target online.", "en": "No online target server found."},
            "jobs": [],
            "notifications": [],
        }

    jobs: list[JobModel] = []
    for srv in targets:
        queued = _queue_real_agent_job(
            db,
            server_id=srv.id,
            title={"id": f"Script: {auto.name}", "en": f"Script: {auto.name}"},
            kind="script",
            tool="run_script",
            command=auto.script,
            triggered_by=triggered_by,
            initial_logs=[f"[automation] {auto.id} ({auto.triggerType}) — 0 AI tokens"],
        )
        if queued:
            jobs.append(queued)
        else:
            job = JobModel(
                id=f"JOB-{random.randint(6000, 9999)}",
                serverId=srv.id,
                title={"id": f"Script: {auto.name}", "en": f"Script: {auto.name}"},
                kind="script",
                tool="run_script",
                status="success",
                triggeredBy=triggered_by,
                approvalId=None,
                startedAt=ts,
                finishedAt=ts,
                log=[
                    f"[automation] {auto.id} ({auto.triggerType}) — 0 AI tokens",
                    f"$ {auto.script}",
                    f"[runner] executed on {srv.name}",
                    "[done] exit code 0",
                ],
            )
            db.add(job)
            jobs.append(job)

    auto.lastRunAt = ts
    auto.lastStatus = jobs[-1].status
    auto.lastJobId = jobs[-1].id
    auto.runCount = (auto.runCount or 0) + 1

    actor_name = (
        "Scheduler"
        if triggered_by == "schedule"
        else (
            "Webhook"
            if triggered_by == "webhook"
            else ("AutoScript" if triggered_by == "automation" else "admin")
        )
    )
    target_names = ", ".join(s.name for s in targets)
    job_ids = [j.id for j in jobs]
    append_audit(
        db,
        actor=triggered_by,
        actor_name=actor_name,
        action="automation.run",
        target=f"{auto.name} ({target_names})",
        decision="ALLOW",
        detail={
            "id": f"Script '{auto.name}' dijalankan ({triggered_by}, 0 token AI) → {', '.join(job_ids)}",
            "en": f"Script '{auto.name}' ran ({triggered_by}, 0 AI tokens) → {', '.join(job_ids)}",
        },
        ip="192.168.1.10" if triggered_by == "admin" else None,
    )

    notes: list[dict] = []
    if auto.notifyOnRun and triggered_by in ("schedule", "admin", "webhook"):
        notes.append(
            {
                "event": "ai_action" if triggered_by == "automation" else "incident",
                "title": f"[SCRIPT] {auto.name}",
                "message": (
                    f"Trigger: {triggered_by} (0 AI tokens)\n"
                    f"Target: {target_names}\n"
                    f"Job: {', '.join(job_ids)} ({auto.lastStatus})"
                ),
                "html": (
                    f"⚙️ <b>[SCRIPT] {auto.name}</b>\n"
                    f"Trigger: <code>{triggered_by}</code> (0 token AI)\n"
                    f"Target: <code>{target_names}</code>\n"
                    f"Job: <code>{', '.join(job_ids)}</code> ({auto.lastStatus})"
                ),
                "severity": "info",
            }
        )

    db.commit()
    db.refresh(auto)
    return {
        "ok": True,
        "decision": "ALLOW",
        "jobs": job_ids,
        "status": auto.lastStatus,
        "notifications": notes,
    }


def run_due_scheduled_automations(db: Session, now_dt: datetime | None = None) -> list[dict]:
    now_dt = now_dt or datetime.now(timezone.utc)
    rows = db.query(AutomationModel).filter_by(enabled=True, triggerType="schedule").all()
    notes: list[dict] = []
    for auto in rows:
        interval_sec = max(1, int(auto.intervalMin or 60)) * 60
        due = auto.lastRunAt is None
        if not due and auto.lastRunAt:
            last_dt = _parse_iso(auto.lastRunAt, now_dt)
            due = (now_dt - last_dt).total_seconds() >= interval_sec
        if due:
            res = execute_automation(db, auto, triggered_by="schedule", now_dt=now_dt)
            notes.extend(res.get("notifications") or [])
    return notes


def _trigger_alert_automations(
    db: Session,
    srv: ServerModel,
    rule: AlertRuleModel,
    inc: IncidentModel,
    now_dt: datetime,
) -> list[str]:
    autos = (
        db.query(AutomationModel)
        .filter_by(enabled=True, triggerType="alert", alertRuleId=rule.id)
        .all()
    )
    remedy_notes: list[str] = []
    for auto in autos:
        if auto.targetServerId not in ("all", srv.id, f"env:{srv.env}"):
            continue
        cooldown_sec = max(1, int(auto.cooldownMin or 15)) * 60
        if auto.lastRunAt:
            last_dt = _parse_iso(auto.lastRunAt, now_dt)
            if (now_dt - last_dt).total_seconds() < cooldown_sec:
                continue
        res = execute_automation(
            db,
            auto,
            override_server_id=srv.id,
            triggered_by="automation",
            now_dt=now_dt,
        )
        if res.get("ok") and res.get("jobs"):
            jid = res["jobs"][0]
            tl = list(inc.timeline or [])
            tl.append(
                {
                    "at": now_dt.isoformat(),
                    "type": "action",
                    "message": {
                        "id": f"Auto-remediasi script '{auto.name}' dijalankan ({jid} · 0 token AI)",
                        "en": f"Auto-remediation script '{auto.name}' triggered ({jid} · 0 AI tokens)",
                    },
                }
            )
            inc.timeline = tl
            remedy_notes.append(f"Auto-remediasi: {auto.name} ({jid} · 0 token AI)")
    return remedy_notes


def evaluate_log_automations(
    db: Session,
    srv: ServerModel,
    logs: list[dict],
    now_dt: datetime | None = None,
) -> list[dict]:
    if not logs:
        return []
    now_dt = now_dt or datetime.now(timezone.utc)
    autos = db.query(AutomationModel).filter_by(enabled=True, triggerType="log").all()
    notes: list[dict] = []
    for auto in autos:
        pattern = (auto.logPattern or "").strip()
        if not pattern:
            continue
        if auto.targetServerId not in ("all", srv.id, f"env:{srv.env}"):
            continue
        cooldown_sec = max(1, int(auto.cooldownMin or 15)) * 60
        if auto.lastRunAt:
            last_dt = _parse_iso(auto.lastRunAt, now_dt)
            if (now_dt - last_dt).total_seconds() < cooldown_sec:
                continue

        try:
            rx = re.compile(pattern, re.I)
            matched_line = next(
                (
                    f"{lg.get('service', '')}: {lg.get('message', '')}"
                    for lg in logs
                    if rx.search(f"{lg.get('service', '')} {lg.get('message', '')}")
                ),
                None,
            )
        except re.error:
            low_pat = pattern.lower()
            matched_line = next(
                (
                    f"{lg.get('service', '')}: {lg.get('message', '')}"
                    for lg in logs
                    if low_pat in f"{lg.get('service', '')} {lg.get('message', '')}".lower()
                ),
                None,
            )

        if not matched_line:
            continue

        res = execute_automation(
            db,
            auto,
            override_server_id=srv.id,
            triggered_by="automation",
            now_dt=now_dt,
        )
        if res.get("ok") and res.get("jobs") and auto.notifyOnRun:
            jid = res["jobs"][0]
            notes.append(
                {
                    "event": "incident",
                    "title": f"[LOG SCRIPT] {auto.name} — {srv.name}",
                    "message": (
                        f"Server: {srv.name} ({srv.ip})\n"
                        f"Pola cocok: {pattern}\n"
                        f"Log: {matched_line[:180]}\n"
                        f"Job: {jid} (0 AI tokens)"
                    ),
                    "html": (
                        f"⚡ <b>[LOG SCRIPT] {auto.name}</b>\n"
                        f"Server: <code>{srv.name}</code> ({srv.ip})\n"
                        f"Pola: <code>{pattern}</code>\n"
                        f"Job: <code>{jid}</code> (0 token AI)"
                    ),
                    "severity": "warning",
                }
            )
    return notes


# ---------------------------------------------------------------------------
# Telemetry Auto-Pruning, Docker Containers & Quick Command Runner
# ---------------------------------------------------------------------------
def prune_old_telemetry(db: Session, retention_days: int = 14) -> dict:
    now_dt = datetime.now(timezone.utc)
    cutoff_dt = now_dt - timedelta(days=max(1, retention_days))
    cutoff_ms = cutoff_dt.timestamp() * 1000
    cutoff_iso = cutoff_dt.isoformat()

    del_metrics = (
        db.query(MetricSampleModel)
        .filter(MetricSampleModel.ts < cutoff_ms)
        .delete(synchronize_session=False)
    )
    del_logs = (
        db.query(LogEntryModel)
        .filter(LogEntryModel.ts < cutoff_iso)
        .delete(synchronize_session=False)
    )
    if del_metrics or del_logs:
        db.commit()
    return {"deletedMetrics": del_metrics, "deletedLogs": del_logs}


def execute_container_action(
    db: Session,
    *,
    server_id: str,
    container: str,
    action: str,
    triggered_by: str = "admin",
) -> dict:
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if not srv:
        return {"decision": "DENY", "reason": {"id": "Server tidak ditemukan.", "en": "Server not found."}}
    if action not in ("start", "restart", "stop"):
        return {"decision": "DENY", "reason": {"id": "Aksi container tidak valid.", "en": "Invalid container action."}}
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", container or ""):
        return {"decision": "DENY", "reason": {"id": "Nama container tidak valid.", "en": "Invalid container name."}}

    risk = "high" if action == "stop" else "low"
    cmd = f"docker {action} {container}"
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
        action=f"container.{action}",
        target=f"{srv.name}:{container}",
        decision=res["decision"],
        detail=res["reason"],
        ip="192.168.1.10" if triggered_by == "admin" else None,
    )

    if res["decision"] == "DENY":
        return {"decision": "DENY", "reason": res["reason"]}

    queued = _queue_real_agent_job(
        db,
        server_id=server_id,
        title={"id": f"Docker {action}: {container}", "en": f"Docker {action}: {container}"},
        kind="action",
        tool=f"docker_{action}",
        command=cmd,
        triggered_by=triggered_by,
        initial_logs=[f"[policy] mode={res['effectiveMode']} decision={res['decision']}"],
    )
    if queued:
        return {"decision": "ALLOW", "reason": res["reason"], "jobId": queued.id}

    job = JobModel(
        id=f"JOB-{random.randint(6000, 9999)}",
        serverId=server_id,
        title={"id": f"Docker {action}: {container}", "en": f"Docker {action}: {container}"},
        kind="action",
        tool=f"docker_{action}",
        status="success",
        triggeredBy=triggered_by,
        approvalId=None,
        startedAt=now_iso(),
        finishedAt=now_iso(),
        log=[f"$ {cmd}", f"[docker] {container}: {action} ok", "[done] exit code 0"],
    )
    db.add(job)
    db.commit()
    return {"decision": "ALLOW", "reason": res["reason"], "jobId": job.id}


def execute_quick_command(
    db: Session,
    *,
    server_id: str,
    command: str,
    triggered_by: str = "admin",
) -> dict:
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if not srv:
        return {"decision": "DENY", "reason": {"id": "Server tidak ditemukan.", "en": "Server not found."}}
    clean_cmd = (command or "").strip()
    if not clean_cmd:
        return {"decision": "DENY", "reason": {"id": "Perintah tidak boleh kosong.", "en": "Command cannot be empty."}}

    denied = match_hard_deny(clean_cmd)
    if denied:
        append_audit(
            db,
            actor=triggered_by,
            actor_name="admin",
            action="server.command",
            target=srv.name,
            decision="DENY",
            detail=denied,
            ip="192.168.1.10",
        )
        return {"decision": "DENY", "reason": denied}

    policy = get_policy_dict(db)
    res = evaluate_policy(
        server_name=srv.name,
        server_env=srv.env,
        server_mode_override=srv.modeOverride,
        risk="medium",
        command=clean_cmd,
        policy=policy,
    )

    append_audit(
        db,
        actor=triggered_by,
        actor_name="admin",
        action="server.command",
        target=srv.name,
        decision="ALLOW",
        detail={"id": f"Quick command di {srv.name}: {clean_cmd[:80]}", "en": f"Quick command on {srv.name}: {clean_cmd[:80]}"},
        ip="192.168.1.10",
    )

    queued = _queue_real_agent_job(
        db,
        server_id=server_id,
        title={"id": f"Cmd: {clean_cmd[:36]}", "en": f"Cmd: {clean_cmd[:36]}"},
        kind="script",
        tool="run_script",
        command=clean_cmd,
        triggered_by=triggered_by,
        initial_logs=[f"[quick-cmd] {clean_cmd}"],
    )
    if queued:
        return {"decision": "ALLOW", "reason": res["reason"], "jobId": queued.id}

    job = JobModel(
        id=f"JOB-{random.randint(6000, 9999)}",
        serverId=server_id,
        title={"id": f"Cmd: {clean_cmd[:36]}", "en": f"Cmd: {clean_cmd[:36]}"},
        kind="script",
        tool="run_script",
        status="success",
        triggeredBy=triggered_by,
        approvalId=None,
        startedAt=now_iso(),
        finishedAt=now_iso(),
        log=[f"$ {clean_cmd}", f"[runner] executed on {srv.name}", "[done] exit code 0"],
    )
    db.add(job)
    db.commit()
    return {"decision": "ALLOW", "reason": res["reason"], "jobId": job.id}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso(ts_str: str | None, fallback: datetime) -> datetime:
    if not ts_str:
        return fallback
    try:
        dt = datetime.fromisoformat(ts_str.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return fallback


def evaluate_server_alerts(
    db: Session,
    srv: ServerModel,
    metrics: dict,
    now_dt: datetime | None = None,
) -> list[dict]:
    """Evaluate Prometheus-style pending -> firing -> resolved alert state machine."""
    now_dt = now_dt or datetime.now(timezone.utc)
    ts = now_dt.isoformat()

    silences = db.query(AlertSilenceModel).all()
    is_silenced = False
    for sil in silences:
        if sil.target in ("all", f"env:{srv.env}", f"srv:{srv.id}"):
            if _parse_iso(sil.endsAt, now_dt - timedelta(seconds=1)) > now_dt:
                is_silenced = True
                break

    alert_notifications: list[dict] = []

    def _ensure_incident(rule: AlertRuleModel, val: float) -> IncidentModel:
        existing_inc = (
            db.query(IncidentModel)
            .filter(
                IncidentModel.serverId == srv.id,
                IncidentModel.metric == rule.metric,
                IncidentModel.status.in_(["open", "investigating", "waiting_approval"]),
            )
            .first()
        )
        if existing_inc:
            return existing_inc
        inc = IncidentModel(
            id=f"INC-{random.randint(2000, 9999)}",
            serverId=srv.id,
            title={"id": f"{rule.name} pada {srv.name} ({val})", "en": f"{rule.name} on {srv.name} ({val})"},
            severity=rule.severity,
            status="open",
            metric=rule.metric,
            value=val,
            startedAt=ts,
            resolvedAt=None,
            aiSummary={
                "id": f"Alert {rule.name} menyala dari metrik real VM ({rule.metric}={val}).",
                "en": f"Alert {rule.name} fired from live VM metrics ({rule.metric}={val}).",
            },
            rootCause=None,
            timeline=[
                {
                    "at": ts,
                    "type": "alert",
                    "message": {
                        "id": f"Alert {rule.name} menyala ({val})",
                        "en": f"Alert {rule.name} fired ({val})",
                    },
                }
            ],
        )
        db.add(inc)
        return inc

    rules = db.query(AlertRuleModel).filter_by(enabled=True).all()
    for rule in rules:
        if rule.scope not in ("all", srv.env, srv.id):
            continue

        val = float((metrics or {}).get(rule.metric, 0))
        breached = (val > rule.threshold) if rule.operator == ">" else (val < rule.threshold)
        state_id = f"{rule.id}:{srv.id}"
        st = db.query(AlertStateModel).filter_by(id=state_id).first()
        required_sec = max(0, int(rule.durationMin or 0)) * 60

        if breached and not is_silenced:
            if st is None:
                st = AlertStateModel(
                    id=state_id,
                    ruleId=rule.id,
                    serverId=srv.id,
                    state="ok",
                    pendingSince=None,
                    firedAt=None,
                    resolvedAt=None,
                    lastValue=val,
                    incidentId=None,
                    updatedAt=ts,
                )
                db.add(st)

            if st.state in ("ok", "resolved"):
                if required_sec == 0:
                    inc = _ensure_incident(rule, val)
                    st.state = "firing"
                    st.pendingSince = ts
                    st.firedAt = ts
                    st.resolvedAt = None
                    st.lastValue = val
                    st.incidentId = inc.id
                    st.updatedAt = ts
                    db.add(
                        AuditEntryModel(
                            id=f"AU-{uuid.uuid4().hex[:6].upper()}",
                            at=ts,
                            actor="system",
                            actorName="AlertEngine",
                            action="alert.firing",
                            target=srv.name,
                            decision=None,
                            detail={
                                "id": f"Alert {rule.name} FIRING ({rule.metric}={val})",
                                "en": f"Alert {rule.name} FIRING ({rule.metric}={val})",
                            },
                            ip=srv.ip,
                        )
                    )
                    remedy_notes = _trigger_alert_automations(db, srv, rule, inc, now_dt)
                    extra_msg = ("\n" + "\n".join(remedy_notes)) if remedy_notes else ""
                    extra_html = ("\n" + "\n".join(f"⚡ {n}" for n in remedy_notes)) if remedy_notes else ""
                    alert_notifications.append(
                        {
                            "event": "incident",
                            "title": f"[FIRING] {rule.name} — {srv.name}",
                            "message": f"Server: {srv.name} ({srv.ip})\nMetrik: {rule.metric}={val} (batas {rule.operator} {rule.threshold}){extra_msg}",
                            "html": f"🚨 <b>[FIRING] {rule.name}</b>\nServer: <code>{srv.name}</code> ({srv.ip})\nMetrik: <code>{rule.metric}={val}</code> (batas {rule.operator} {rule.threshold}){extra_html}",
                            "severity": rule.severity,
                            "aiAutoInvestigate": bool(rule.aiAutoInvestigate),
                            "incidentId": inc.id,
                        }
                    )
                else:
                    st.state = "pending"
                    st.pendingSince = ts
                    st.firedAt = None
                    st.resolvedAt = None
                    st.lastValue = val
                    st.updatedAt = ts
            elif st.state == "pending":
                st.lastValue = val
                st.updatedAt = ts
                pending_dt = _parse_iso(st.pendingSince, now_dt)
                elapsed = (now_dt - pending_dt).total_seconds()
                if elapsed >= required_sec:
                    inc = _ensure_incident(rule, val)
                    st.state = "firing"
                    st.firedAt = ts
                    st.resolvedAt = None
                    st.incidentId = inc.id
                    db.add(
                        AuditEntryModel(
                            id=f"AU-{uuid.uuid4().hex[:6].upper()}",
                            at=ts,
                            actor="system",
                            actorName="AlertEngine",
                            action="alert.firing",
                            target=srv.name,
                            decision=None,
                            detail={
                                "id": f"Alert {rule.name} FIRING setelah {rule.durationMin}m ({rule.metric}={val})",
                                "en": f"Alert {rule.name} FIRING after {rule.durationMin}m ({rule.metric}={val})",
                            },
                            ip=srv.ip,
                        )
                    )
                    remedy_notes = _trigger_alert_automations(db, srv, rule, inc, now_dt)
                    extra_msg = ("\n" + "\n".join(remedy_notes)) if remedy_notes else ""
                    extra_html = ("\n" + "\n".join(f"⚡ {n}" for n in remedy_notes)) if remedy_notes else ""
                    alert_notifications.append(
                        {
                            "event": "incident",
                            "title": f"[FIRING] {rule.name} — {srv.name}",
                            "message": f"Server: {srv.name} ({srv.ip})\nMetrik: {rule.metric}={val} (melewati {rule.operator} {rule.threshold} selama {rule.durationMin}m){extra_msg}",
                            "html": f"🚨 <b>[FIRING] {rule.name}</b>\nServer: <code>{srv.name}</code> ({srv.ip})\nMetrik: <code>{rule.metric}={val}</code> (melewati {rule.operator} {rule.threshold} selama {rule.durationMin}m){extra_html}",
                            "severity": rule.severity,
                            "aiAutoInvestigate": bool(rule.aiAutoInvestigate),
                            "incidentId": inc.id,
                        }
                    )
            elif st.state == "firing":
                st.lastValue = val
                st.updatedAt = ts
        elif not breached:
            if st is not None and st.state == "pending":
                st.state = "ok"
                st.pendingSince = None
                st.lastValue = val
                st.updatedAt = ts
            elif st is not None and st.state == "firing":
                st.state = "resolved"
                st.resolvedAt = ts
                st.pendingSince = None
                st.lastValue = val
                st.updatedAt = ts

                inc = None
                if st.incidentId:
                    inc = db.query(IncidentModel).filter_by(id=st.incidentId).first()
                if not inc:
                    inc = (
                        db.query(IncidentModel)
                        .filter(
                            IncidentModel.serverId == srv.id,
                            IncidentModel.metric == rule.metric,
                            IncidentModel.status.in_(["open", "investigating", "waiting_approval"]),
                        )
                        .first()
                    )
                if inc and inc.status not in ("resolved", "ignored"):
                    inc.status = "resolved"
                    inc.resolvedAt = ts
                    tl = list(inc.timeline or [])
                    tl.append(
                        {
                            "at": ts,
                            "type": "resolved",
                            "message": {
                                "id": f"Alert {rule.name} pulih otomatis ({rule.metric}={val})",
                                "en": f"Alert {rule.name} auto-resolved ({rule.metric}={val})",
                            },
                        }
                    )
                    inc.timeline = tl

                db.add(
                    AuditEntryModel(
                        id=f"AU-{uuid.uuid4().hex[:6].upper()}",
                        at=ts,
                        actor="system",
                        actorName="AlertEngine",
                        action="alert.resolved",
                        target=srv.name,
                        decision=None,
                        detail={
                            "id": f"Alert {rule.name} RESOLVED ({rule.metric}={val})",
                            "en": f"Alert {rule.name} RESOLVED ({rule.metric}={val})",
                        },
                        ip=srv.ip,
                    )
                )
                alert_notifications.append(
                    {
                        "event": "incident",
                        "title": f"[RESOLVED] {rule.name} — {srv.name}",
                        "message": f"Server: {srv.name} ({srv.ip})\nMetrik kembali normal: {rule.metric}={val} (batas {rule.operator} {rule.threshold})",
                        "html": f"✅ <b>[RESOLVED] {rule.name}</b>\nServer: <code>{srv.name}</code> ({srv.ip})\nMetrik kembali normal: <code>{rule.metric}={val}</code> (batas {rule.operator} {rule.threshold})",
                        "severity": "resolved",
                    }
                )

    return alert_notifications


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
        range_ms = {
            "5m": 300_000,
            "15m": 900_000,
            "1h": 3_600_000,
            "6h": 21_600_000,
            "24h": 86_400_000,
            "7d": 604_800_000,
        }.get(range_str, 3_600_000)
        cutoff = (datetime.now(timezone.utc).timestamp() * 1000) - range_ms
        samples = (
            db.query(MetricSampleModel)
            .filter(MetricSampleModel.serverId == srv.id, MetricSampleModel.ts >= cutoff)
            .order_by(MetricSampleModel.ts.asc())
            .all()
        )
        if samples:
            return [[s.ts, float(getattr(s, metric, 0.0))] for s in samples[-240:]]

    current = float((srv.metrics or {}).get(metric, 0))
    counts = {"5m": 20, "15m": 30, "1h": 30, "6h": 36, "24h": 48, "7d": 56}
    step_ms = {"5m": 15_000, "15m": 30_000, "1h": 120_000, "6h": 600_000, "24h": 1_800_000, "7d": 10_800_000}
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


# ---------------------------------------------------------------------------
# Non-AI Script Automation Engine (0 AI Tokens)
# ---------------------------------------------------------------------------
def _resolve_automation_targets(
    db: Session,
    target: str,
    override_server_id: str | None = None,
    *,
    online_only: bool = True,
) -> list[ServerModel]:
    if override_server_id:
        srv = db.query(ServerModel).filter_by(id=override_server_id).first()
        if not srv:
            return []
        if online_only and srv.status == "offline":
            return []
        return [srv]

    q = db.query(ServerModel)
    if target == "all":
        rows = q.all()
    elif target.startswith("env:"):
        rows = q.filter_by(env=target[4:]).all()
    else:
        rows = q.filter_by(id=target).all()

    if online_only:
        online_rows = [s for s in rows if s.status != "offline"]
        if online_rows:
            return online_rows
        return []
    return rows


def execute_automation(
    db: Session,
    auto: AutomationModel,
    *,
    override_server_id: str | None = None,
    triggered_by: str = "admin",
    now_dt: datetime | None = None,
    is_retry: bool = False,
) -> dict:
    now_dt = now_dt or datetime.now(timezone.utc)
    ts = now_dt.isoformat()
    if not is_retry:
        auto.lastRetryAttempt = 0

    denied = match_hard_deny(auto.script)
    if denied:
        auto.lastStatus = "blocked"
        auto.lastRunAt = ts
        append_audit(
            db,
            actor=triggered_by,
            actor_name="Scheduler" if triggered_by == "schedule" else ("AutoScript" if triggered_by == "automation" else "admin"),
            action="automation.blocked",
            target=auto.name,
            decision="DENY",
            detail=denied,
            ip="192.168.1.10" if triggered_by == "admin" else None,
        )
        db.commit()
        return {"ok": False, "decision": "DENY", "reason": denied, "jobs": [], "notifications": []}

    online_only = triggered_by in ("schedule", "automation")
    targets = _resolve_automation_targets(
        db,
        auto.targetServerId,
        override_server_id,
        online_only=True,
    )
    if not targets and not online_only:
        # Manual run fallback if target server happens to be offline but exists
        targets = _resolve_automation_targets(
            db,
            auto.targetServerId,
            override_server_id,
            online_only=False,
        )

    if not targets:
        return {
            "ok": False,
            "decision": "ALLOW",
            "reason": {"id": "Tidak ada server target online.", "en": "No online target server found."},
            "jobs": [],
            "notifications": [],
        }

    jobs: list[JobModel] = []
    for srv in targets:
        queued = _queue_real_agent_job(
            db,
            server_id=srv.id,
            title={"id": f"Script: {auto.name}", "en": f"Script: {auto.name}"},
            kind="script",
            tool="run_script",
            command=auto.script,
            triggered_by=triggered_by,
            initial_logs=[f"[automation] {auto.id} ({auto.triggerType}) — 0 AI tokens"],
        )
        if queued:
            jobs.append(queued)
        else:
            job = JobModel(
                id=f"JOB-{random.randint(6000, 9999)}",
                serverId=srv.id,
                title={"id": f"Script: {auto.name}", "en": f"Script: {auto.name}"},
                kind="script",
                tool="run_script",
                status="success",
                triggeredBy=triggered_by,
                approvalId=None,
                startedAt=ts,
                finishedAt=ts,
                log=[
                    f"[automation] {auto.id} ({auto.triggerType}) — 0 AI tokens",
                    f"$ {auto.script}",
                    f"[runner] executed on {srv.name}",
                    "[done] exit code 0",
                ],
            )
            db.add(job)
            jobs.append(job)

    auto.lastRunAt = ts
    auto.lastStatus = jobs[-1].status
    auto.lastJobId = jobs[-1].id
    auto.runCount = (auto.runCount or 0) + 1

    actor_name = (
        "Scheduler"
        if triggered_by == "schedule"
        else (
            "Webhook"
            if triggered_by == "webhook"
            else ("AutoScript" if triggered_by == "automation" else "admin")
        )
    )
    target_names = ", ".join(s.name for s in targets)
    job_ids = [j.id for j in jobs]
    append_audit(
        db,
        actor=triggered_by,
        actor_name=actor_name,
        action="automation.run",
        target=f"{auto.name} ({target_names})",
        decision="ALLOW",
        detail={
            "id": f"Script '{auto.name}' dijalankan ({triggered_by}, 0 token AI) → {', '.join(job_ids)}",
            "en": f"Script '{auto.name}' ran ({triggered_by}, 0 AI tokens) → {', '.join(job_ids)}",
        },
        ip="192.168.1.10" if triggered_by == "admin" else None,
    )

    notes: list[dict] = []
    if auto.notifyOnRun and triggered_by in ("schedule", "admin", "webhook"):
        notes.append(
            {
                "event": "ai_action" if triggered_by == "automation" else "incident",
                "title": f"[SCRIPT] {auto.name}",
                "message": (
                    f"Trigger: {triggered_by} (0 AI tokens)\n"
                    f"Target: {target_names}\n"
                    f"Job: {', '.join(job_ids)} ({auto.lastStatus})"
                ),
                "html": (
                    f"⚙️ <b>[SCRIPT] {auto.name}</b>\n"
                    f"Trigger: <code>{triggered_by}</code> (0 token AI)\n"
                    f"Target: <code>{target_names}</code>\n"
                    f"Job: <code>{', '.join(job_ids)}</code> ({auto.lastStatus})"
                ),
                "severity": "info",
            }
        )

    db.commit()
    db.refresh(auto)
    return {
        "ok": True,
        "decision": "ALLOW",
        "jobs": job_ids,
        "status": auto.lastStatus,
        "notifications": notes,
    }


def run_due_scheduled_automations(db: Session, now_dt: datetime | None = None) -> list[dict]:
    now_dt = now_dt or datetime.now(timezone.utc)
    rows = db.query(AutomationModel).filter_by(enabled=True, triggerType="schedule").all()
    notes: list[dict] = []
    for auto in rows:
        interval_sec = max(1, int(auto.intervalMin or 60)) * 60
        due = auto.lastRunAt is None
        if not due and auto.lastRunAt:
            last_dt = _parse_iso(auto.lastRunAt, now_dt)
            due = (now_dt - last_dt).total_seconds() >= interval_sec
        if due:
            res = execute_automation(db, auto, triggered_by="schedule", now_dt=now_dt)
            notes.extend(res.get("notifications") or [])
    return notes


def _trigger_alert_automations(
    db: Session,
    srv: ServerModel,
    rule: AlertRuleModel,
    inc: IncidentModel,
    now_dt: datetime,
) -> list[str]:
    autos = (
        db.query(AutomationModel)
        .filter_by(enabled=True, triggerType="alert", alertRuleId=rule.id)
        .all()
    )
    remedy_notes: list[str] = []
    for auto in autos:
        if auto.targetServerId not in ("all", srv.id, f"env:{srv.env}"):
            continue
        cooldown_sec = max(1, int(auto.cooldownMin or 15)) * 60
        if auto.lastRunAt:
            last_dt = _parse_iso(auto.lastRunAt, now_dt)
            if (now_dt - last_dt).total_seconds() < cooldown_sec:
                continue
        res = execute_automation(
            db,
            auto,
            override_server_id=srv.id,
            triggered_by="automation",
            now_dt=now_dt,
        )
        if res.get("ok") and res.get("jobs"):
            jid = res["jobs"][0]
            tl = list(inc.timeline or [])
            tl.append(
                {
                    "at": now_dt.isoformat(),
                    "type": "action",
                    "message": {
                        "id": f"Auto-remediasi script '{auto.name}' dijalankan ({jid} · 0 token AI)",
                        "en": f"Auto-remediation script '{auto.name}' triggered ({jid} · 0 AI tokens)",
                    },
                }
            )
            inc.timeline = tl
            remedy_notes.append(f"Auto-remediasi: {auto.name} ({jid} · 0 token AI)")
    return remedy_notes


def evaluate_log_automations(
    db: Session,
    srv: ServerModel,
    logs: list[dict],
    now_dt: datetime | None = None,
) -> list[dict]:
    if not logs:
        return []
    now_dt = now_dt or datetime.now(timezone.utc)
    autos = db.query(AutomationModel).filter_by(enabled=True, triggerType="log").all()
    notes: list[dict] = []
    for auto in autos:
        pattern = (auto.logPattern or "").strip()
        if not pattern:
            continue
        if auto.targetServerId not in ("all", srv.id, f"env:{srv.env}"):
            continue
        cooldown_sec = max(1, int(auto.cooldownMin or 15)) * 60
        if auto.lastRunAt:
            last_dt = _parse_iso(auto.lastRunAt, now_dt)
            if (now_dt - last_dt).total_seconds() < cooldown_sec:
                continue

        try:
            rx = re.compile(pattern, re.I)
            matched_line = next(
                (
                    f"{lg.get('service', '')}: {lg.get('message', '')}"
                    for lg in logs
                    if rx.search(f"{lg.get('service', '')} {lg.get('message', '')}")
                ),
                None,
            )
        except re.error:
            low_pat = pattern.lower()
            matched_line = next(
                (
                    f"{lg.get('service', '')}: {lg.get('message', '')}"
                    for lg in logs
                    if low_pat in f"{lg.get('service', '')} {lg.get('message', '')}".lower()
                ),
                None,
            )

        if not matched_line:
            continue

        res = execute_automation(
            db,
            auto,
            override_server_id=srv.id,
            triggered_by="automation",
            now_dt=now_dt,
        )
        if res.get("ok") and res.get("jobs") and auto.notifyOnRun:
            jid = res["jobs"][0]
            notes.append(
                {
                    "event": "incident",
                    "title": f"[LOG SCRIPT] {auto.name} — {srv.name}",
                    "message": (
                        f"Server: {srv.name} ({srv.ip})\n"
                        f"Pola cocok: {pattern}\n"
                        f"Log: {matched_line[:180]}\n"
                        f"Job: {jid} (0 AI tokens)"
                    ),
                    "html": (
                        f"⚡ <b>[LOG SCRIPT] {auto.name}</b>\n"
                        f"Server: <code>{srv.name}</code> ({srv.ip})\n"
                        f"Pola: <code>{pattern}</code>\n"
                        f"Job: <code>{jid}</code> (0 token AI)"
                    ),
                    "severity": "warning",
                }
            )
    return notes


# ---------------------------------------------------------------------------
# Telemetry Auto-Pruning, Docker Containers & Quick Command Runner
# ---------------------------------------------------------------------------
def prune_old_telemetry(db: Session, retention_days: int = 14) -> dict:
    now_dt = datetime.now(timezone.utc)
    cutoff_dt = now_dt - timedelta(days=max(1, retention_days))
    cutoff_ms = cutoff_dt.timestamp() * 1000
    cutoff_iso = cutoff_dt.isoformat()

    del_metrics = (
        db.query(MetricSampleModel)
        .filter(MetricSampleModel.ts < cutoff_ms)
        .delete(synchronize_session=False)
    )
    del_logs = (
        db.query(LogEntryModel)
        .filter(LogEntryModel.ts < cutoff_iso)
        .delete(synchronize_session=False)
    )
    if del_metrics or del_logs:
        db.commit()
    return {"deletedMetrics": del_metrics, "deletedLogs": del_logs}


def execute_container_action(
    db: Session,
    *,
    server_id: str,
    container: str,
    action: str,
    triggered_by: str = "admin",
) -> dict:
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if not srv:
        return {"decision": "DENY", "reason": {"id": "Server tidak ditemukan.", "en": "Server not found."}}
    if action not in ("start", "restart", "stop"):
        return {"decision": "DENY", "reason": {"id": "Aksi container tidak valid.", "en": "Invalid container action."}}
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", container or ""):
        return {"decision": "DENY", "reason": {"id": "Nama container tidak valid.", "en": "Invalid container name."}}

    risk = "high" if action == "stop" else "low"
    cmd = f"docker {action} {container}"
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
        action=f"container.{action}",
        target=f"{srv.name}:{container}",
        decision=res["decision"],
        detail=res["reason"],
        ip="192.168.1.10" if triggered_by == "admin" else None,
    )

    if res["decision"] == "DENY":
        return {"decision": "DENY", "reason": res["reason"]}

    queued = _queue_real_agent_job(
        db,
        server_id=server_id,
        title={"id": f"Docker {action}: {container}", "en": f"Docker {action}: {container}"},
        kind="action",
        tool=f"docker_{action}",
        command=cmd,
        triggered_by=triggered_by,
        initial_logs=[f"[policy] mode={res['effectiveMode']} decision={res['decision']}"],
    )
    if queued:
        return {"decision": "ALLOW", "reason": res["reason"], "jobId": queued.id}

    job = JobModel(
        id=f"JOB-{random.randint(6000, 9999)}",
        serverId=server_id,
        title={"id": f"Docker {action}: {container}", "en": f"Docker {action}: {container}"},
        kind="action",
        tool=f"docker_{action}",
        status="success",
        triggeredBy=triggered_by,
        approvalId=None,
        startedAt=now_iso(),
        finishedAt=now_iso(),
        log=[f"$ {cmd}", f"[docker] {container}: {action} ok", "[done] exit code 0"],
    )
    db.add(job)
    db.commit()
    return {"decision": "ALLOW", "reason": res["reason"], "jobId": job.id}


def execute_quick_command(
    db: Session,
    *,
    server_id: str,
    command: str,
    triggered_by: str = "admin",
) -> dict:
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if not srv:
        return {"decision": "DENY", "reason": {"id": "Server tidak ditemukan.", "en": "Server not found."}}
    clean_cmd = (command or "").strip()
    if not clean_cmd:
        return {"decision": "DENY", "reason": {"id": "Perintah tidak boleh kosong.", "en": "Command cannot be empty."}}

    denied = match_hard_deny(clean_cmd)
    if denied:
        append_audit(
            db,
            actor=triggered_by,
            actor_name="admin",
            action="server.command",
            target=srv.name,
            decision="DENY",
            detail=denied,
            ip="192.168.1.10",
        )
        return {"decision": "DENY", "reason": denied}

    policy = get_policy_dict(db)
    res = evaluate_policy(
        server_name=srv.name,
        server_env=srv.env,
        server_mode_override=srv.modeOverride,
        risk="medium",
        command=clean_cmd,
        policy=policy,
    )

    append_audit(
        db,
        actor=triggered_by,
        actor_name="admin",
        action="server.command",
        target=srv.name,
        decision="ALLOW",
        detail={"id": f"Quick command di {srv.name}: {clean_cmd[:80]}", "en": f"Quick command on {srv.name}: {clean_cmd[:80]}"},
        ip="192.168.1.10",
    )

    queued = _queue_real_agent_job(
        db,
        server_id=server_id,
        title={"id": f"Cmd: {clean_cmd[:36]}", "en": f"Cmd: {clean_cmd[:36]}"},
        kind="script",
        tool="run_script",
        command=clean_cmd,
        triggered_by=triggered_by,
        initial_logs=[f"[quick-cmd] {clean_cmd}"],
    )
    if queued:
        return {"decision": "ALLOW", "reason": res["reason"], "jobId": queued.id}

    job = JobModel(
        id=f"JOB-{random.randint(6000, 9999)}",
        serverId=server_id,
        title={"id": f"Cmd: {clean_cmd[:36]}", "en": f"Cmd: {clean_cmd[:36]}"},
        kind="script",
        tool="run_script",
        status="success",
        triggeredBy=triggered_by,
        approvalId=None,
        startedAt=now_iso(),
        finishedAt=now_iso(),
        log=[f"$ {clean_cmd}", f"[runner] executed on {srv.name}", "[done] exit code 0"],
    )
    db.add(job)
    db.commit()
    return {"decision": "ALLOW", "reason": res["reason"], "jobId": job.id}
