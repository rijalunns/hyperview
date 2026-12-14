import asyncio
import io
import os
import random
import secrets
import socket
import tarfile
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.agent_script import AGENT_PY_SOURCE, render_install_sh
from app.ai_orchestrator import auto_investigate_incident, run_ai_agent
from app.database import Base, SessionLocal, engine, get_db
from app.models import (
    AIProviderModel,
    AgentAuthModel,
    AlertRuleModel,
    AlertSilenceModel,
    AlertStateModel,
    ApprovalModel,
    AuditEntryModel,
    AutomationModel,
    ChatSessionModel,
    IncidentModel,
    JobModel,
    LogEntryModel,
    MetricSampleModel,
    NotificationChannelModel,
    PolicySettingsModel,
    RecipeModel,
    ReportModel,
    ServerModel,
    UptimeMonitorModel,
    UserModel,
)
from app.observability import (
    compute_log_histogram,
    compute_log_patterns,
    compute_server_forecast,
    probe_monitor,
)
from app.policy import match_hard_deny
from app.security import (
    create_auth_token,
    decrypt_channel_config,
    decrypt_secret,
    encrypt_channel_config,
    encrypt_secret,
    hash_password,
    mask_secret,
    verify_auth_token,
    verify_password,
)
from app.seed import seed_database
from app.services import (
    append_audit,
    approve_request,
    dispatch_alert_notifications,
    evaluate_log_automations,
    evaluate_server_alerts,
    execute_automation,
    execute_container_action,
    execute_quick_command,
    execute_recipe,
    execute_service_action,
    get_metric_series,
    get_server_logs,
    get_server_processes,
    now_iso,
    prune_old_telemetry,
    run_due_scheduled_automations,
    send_discord_message,
    send_email_message,
    send_telegram_message,
    send_whatsapp_message,
)

load_dotenv()

CORS_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if o.strip()
]


async def _automation_scheduler_loop():
    prune_tick = 0
    while True:
        try:
            await asyncio.sleep(30)
            prune_tick += 1
            db = SessionLocal()
            try:
                notes = run_due_scheduled_automations(db)
                for note in notes:
                    await dispatch_alert_notifications(db, **note)
                if prune_tick % 120 == 0:
                    prune_old_telemetry(db, retention_days=14)
            finally:
                db.close()
        except asyncio.CancelledError:
            break
        except Exception:
            await asyncio.sleep(5)


def _ensure_schema_upgrades() -> None:
    auto_cols = [
        ("logPattern", "VARCHAR(256)"),
        ("webhookToken", "VARCHAR(64)"),
        ("retryCount", "INTEGER DEFAULT 0"),
        ("lastRetryAttempt", "INTEGER DEFAULT 0"),
    ]
    with engine.begin() as conn:
        existing_auto = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(automations)")).fetchall()
        }
        for col_name, col_type in auto_cols:
            if col_name not in existing_auto:
                conn.execute(text(f"ALTER TABLE automations ADD COLUMN {col_name} {col_type}"))

        existing_auth = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(agent_auth)")).fetchall()
        }
        if "latestContainers" not in existing_auth:
            conn.execute(text("ALTER TABLE agent_auth ADD COLUMN latestContainers JSON DEFAULT '[]'"))

    db = SessionLocal()
    try:
        changed = False
        for row in db.query(AutomationModel).all():
            if not row.webhookToken:
                row.webhookToken = f"hv_wh_{secrets.token_hex(8)}"
                changed = True
        if changed:
            db.commit()
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    _ensure_schema_upgrades()
    db = SessionLocal()
    try:
        seed_database(db)
    finally:
        db.close()
    sched_task = asyncio.create_task(_automation_scheduler_loop())
    try:
        yield
    finally:
        sched_task.cancel()
        try:
            await sched_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="HyperView Control Plane API", version="0.1.0", lifespan=lifespan)


@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    path = request.url.path
    if (
        request.method == "OPTIONS"
        or not path.startswith("/api/")
        or path in ("/api/health", "/api/auth/login")
        or path.startswith("/api/agent/")
        or (path.startswith("/api/automations/") and path.endswith("/webhook"))
    ):
        return await call_next(request)

    auth_hdr = request.headers.get("Authorization", "")
    token = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
    claims = verify_auth_token(token) if token else None
    if not claims:
        return JSONResponse(status_code=401, content={"detail": "Authentication required"})
    request.state.user = claims
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _to_dict(obj) -> dict:
    return {c.name: getattr(obj, c.name) for c in obj.__table__.columns}


def _provider_public(p: AIProviderModel) -> dict:
    has_key = bool(p.apiKeyEncrypted and not (p.apiKeyMasked or "").endswith("demo"))
    return {
        "id": p.id,
        "name": p.name,
        "type": p.type,
        "baseUrl": p.baseUrl,
        "model": p.model,
        "apiKeyMasked": p.apiKeyMasked,
        "hasApiKey": has_key,
        "role": p.role,
        "supportsTools": p.supportsTools,
        "isDefault": p.isDefault,
        "status": p.status,
        "tokensToday": p.tokensToday,
        "costTodayUsd": p.costTodayUsd,
    }


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "hyperview-backend", "version": "0.1.0"}


class LoginBody(BaseModel):
    username: str
    password: str


class ChangePasswordBody(BaseModel):
    currentPassword: str
    newPassword: str


@app.post("/api/auth/login")
def login_endpoint(body: LoginBody, db: Session = Depends(get_db)):
    usr = db.query(UserModel).filter_by(username=body.username.strip()).first()
    if not usr or not verify_password(body.password, usr.passwordHash):
        raise HTTPException(401, "Invalid username or password")
    token = create_auth_token(usr.username, usr.role)
    append_audit(
        db,
        actor="admin",
        actor_name=usr.username,
        action="auth.login",
        target=usr.username,
        decision="ALLOW",
        detail={"id": f"Admin {usr.username} masuk ke dashboard", "en": f"Admin {usr.username} signed in"},
        ip="192.168.1.10",
    )
    return {
        "token": token,
        "user": {"username": usr.username, "email": usr.email, "role": usr.role},
    }


@app.get("/api/auth/me")
def auth_me(request: Request, db: Session = Depends(get_db)):
    claims = getattr(request.state, "user", None) or {}
    usr = db.query(UserModel).filter_by(username=claims.get("sub", "")).first()
    if not usr:
        raise HTTPException(401, "User not found")
    return {"username": usr.username, "email": usr.email, "role": usr.role}


@app.post("/api/auth/change-password")
def change_password_endpoint(body: ChangePasswordBody, request: Request, db: Session = Depends(get_db)):
    claims = getattr(request.state, "user", None) or {}
    usr = db.query(UserModel).filter_by(username=claims.get("sub", "admin")).first()
    if not usr or not verify_password(body.currentPassword, usr.passwordHash):
        raise HTTPException(400, "Current password is incorrect")
    if len(body.newPassword.strip()) < 6:
        raise HTTPException(400, "New password must be at least 6 characters")
    usr.passwordHash = hash_password(body.newPassword.strip())
    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name=usr.username,
        action="auth.password_change",
        target=usr.username,
        decision="ALLOW",
        detail={"id": f"Password {usr.username} diperbarui", "en": f"Password for {usr.username} updated"},
        ip="192.168.1.10",
    )
    return {"ok": True}


@app.get("/api/bootstrap")
def bootstrap(db: Session = Depends(get_db)):
    policy = db.query(PolicySettingsModel).filter_by(id="global").first()
    servers = db.query(ServerModel).all()
    forecasts = {s.id: compute_server_forecast(s) for s in servers}
    fleet_cpu = {s.id: get_metric_series(s, "cpu", "1h", db=db) for s in servers if s.status != "offline"}
    return {
        "servers": [_to_dict(x) for x in servers],
        "fleetCpuSeries": fleet_cpu,
        "incidents": [_to_dict(x) for x in db.query(IncidentModel).order_by(IncidentModel.startedAt.desc()).all()],
        "approvals": [_to_dict(x) for x in db.query(ApprovalModel).order_by(ApprovalModel.requestedAt.desc()).all()],
        "jobs": [_to_dict(x) for x in db.query(JobModel).order_by(JobModel.startedAt.desc()).all()],
        "recipes": [_to_dict(x) for x in db.query(RecipeModel).all()],
        "reports": [_to_dict(x) for x in db.query(ReportModel).order_by(ReportModel.createdAt.desc()).all()],
        "alertRules": [_to_dict(x) for x in db.query(AlertRuleModel).all()],
        "alertStates": [_to_dict(x) for x in db.query(AlertStateModel).order_by(AlertStateModel.updatedAt.desc()).all()],
        "alertSilences": [_to_dict(x) for x in db.query(AlertSilenceModel).order_by(AlertSilenceModel.startsAt.desc()).all()],
        "automations": [_to_dict(x) for x in db.query(AutomationModel).order_by(AutomationModel.createdAt.desc()).all()],
        "uptimeMonitors": [_to_dict(x) for x in db.query(UptimeMonitorModel).all()],
        "forecasts": forecasts,
        "auditLog": [_to_dict(x) for x in db.query(AuditEntryModel).order_by(AuditEntryModel.at.desc()).limit(200).all()],
        "aiProviders": [_provider_public(x) for x in db.query(AIProviderModel).all()],
        "notificationChannels": [
            {**_to_dict(x), "config": decrypt_channel_config(x.config)}
            for x in db.query(NotificationChannelModel).all()
        ],
        "policy": _to_dict(policy) if policy else None,
        "chatSessions": [_to_dict(x) for x in db.query(ChatSessionModel).order_by(ChatSessionModel.createdAt.desc()).all()],
    }


# ---------------------------------------------------------------------------
# Servers
# ---------------------------------------------------------------------------
class EnrollServerBody(BaseModel):
    name: str
    env: str = "lab"
    provider: str = "virtualbox"


@app.post("/api/servers/enroll")
def enroll_server(body: EnrollServerBody, db: Session = Depends(get_db)):
    srv = ServerModel(
        id=f"srv-{random.randint(10, 99)}{uuid.uuid4().hex[:2]}",
        name=body.name.strip() or "new-node",
        hostname=f"{body.name.strip() or 'new-node'}.local",
        ip=f"192.168.56.{random.randint(105, 199)}" if body.provider == "virtualbox" else f"192.168.1.{random.randint(40, 140)}",
        os="Ubuntu 24.04 LTS",
        provider=body.provider,
        env=body.env,
        status="online",
        location="Laptop · VirtualBox" if body.provider == "virtualbox" else ("Home Lab · Proxmox" if body.provider == "proxmox" else "Remote VPS"),
        agentVersion="0.1.0",
        uptimeSec=120,
        cpuCores=2,
        ramTotalGb=4,
        diskTotalGb=40,
        metrics={"cpu": 11, "ram": 34, "disk": 21, "swap": 0, "load1": 0.18, "netIn": 0.7, "netOut": 0.5},
        tags=["new", body.env],
        lastSeen=now_iso(),
        modeOverride=None,
        services=[{"name": "ssh", "status": "running", "port": 22}, {"name": "hyperview-agent", "status": "running"}],
    )
    db.add(srv)
    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="agent.enroll",
        target=srv.name,
        decision=None,
        detail={"id": f"Agent baru {srv.name} ({srv.provider}) terdaftar", "en": f"New agent {srv.name} ({srv.provider}) enrolled"},
        ip=srv.ip,
    )
    return _to_dict(srv)


@app.post("/api/servers/tick")
def tick_servers(db: Session = Depends(get_db)):
    real_ids = {a.serverId for a in db.query(AgentAuthModel).filter_by(isReal=True).all()}
    rows = db.query(ServerModel).all()
    now_dt = datetime.now(timezone.utc)
    for srv in rows:
        if srv.id in real_ids:
            try:
                last_dt = datetime.fromisoformat(srv.lastSeen.replace("Z", "+00:00"))
                if (now_dt - last_dt).total_seconds() > 8:
                    srv.status = "offline"
                    srv.uptimeSec = 0
                    m = dict(srv.metrics or {})
                    m.update({"cpu": 0, "ram": 0, "swap": 0, "load1": 0, "netIn": 0, "netOut": 0})
                    srv.metrics = m
            except Exception:
                pass
            continue
        if srv.status == "offline":
            continue
        m = dict(srv.metrics or {})
        is_crit = srv.status == "critical"
        cpu_min, cpu_max = (90, 99) if is_crit else (4, 78)
        m["cpu"] = round(max(cpu_min, min(cpu_max, float(m.get("cpu", 10)) + (random.random() - 0.5) * 4.5)))
        m["ram"] = round(max(15, min(97 if is_crit else 90, float(m.get("ram", 30)) + (random.random() - 0.5) * 1.8)))
        m["load1"] = round(max(0.05, min(8.5, float(m.get("load1", 0.5)) + (random.random() - 0.5) * 0.18)), 2)
        m["netIn"] = round(max(0.1, min(80.0, float(m.get("netIn", 1.0)) + (random.random() - 0.5) * 1.4)), 1)
        m["netOut"] = round(max(0.1, min(120.0, float(m.get("netOut", 1.0)) + (random.random() - 0.5) * 2.1)), 1)
        srv.metrics = m
        srv.uptimeSec = (srv.uptimeSec or 0) + 5
        srv.lastSeen = now_iso()
    db.commit()
    return [_to_dict(x) for x in rows]


@app.delete("/api/servers/{server_id}")
def delete_server(server_id: str, db: Session = Depends(get_db)):
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if srv:
        sname = srv.name
        db.query(AgentAuthModel).filter_by(serverId=server_id).delete()
        db.query(MetricSampleModel).filter_by(serverId=server_id).delete()
        db.query(AlertStateModel).filter_by(serverId=server_id).delete()
        db.delete(srv)
        db.commit()
        append_audit(
            db,
            actor="admin",
            actor_name="admin",
            action="server.delete",
            target=sname,
            decision=None,
            detail={"id": f"Server {sname} dihapus", "en": f"Server {sname} deleted"},
            ip="192.168.1.10",
        )
    return {"ok": True}


class ModeOverrideBody(BaseModel):
    mode: str | None = None


@app.patch("/api/servers/{server_id}/mode")
def set_server_mode(server_id: str, body: ModeOverrideBody, db: Session = Depends(get_db)):
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if not srv:
        raise HTTPException(404, "Server not found")
    srv.modeOverride = body.mode
    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="policy.server_override",
        target=srv.name,
        decision=None,
        detail={
            "id": f"Override mode server {srv.name} diubah ke {body.mode or 'Inherit'}",
            "en": f"Server {srv.name} mode override set to {body.mode or 'Inherit'}",
        },
        ip="192.168.1.10",
    )
    return _to_dict(srv)


@app.get("/api/servers/{server_id}/telemetry")
def server_telemetry(server_id: str, metric: str = "cpu", range: str = "1h", db: Session = Depends(get_db)):
    srv = db.query(ServerModel).filter_by(id=server_id).first()
    if not srv:
        raise HTTPException(404, "Server not found")
    range_sec_map = {
        "5m": 300,
        "15m": 900,
        "1h": 3600,
        "6h": 6 * 3600,
        "24h": 24 * 3600,
        "7d": 7 * 86400,
    }
    cutoff_dt = datetime.now(timezone.utc) - timedelta(seconds=range_sec_map.get(range, 3600))

    def _in_range(ts_str: str | None) -> bool:
        if not ts_str:
            return False
        try:
            dt = datetime.fromisoformat(ts_str.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt >= cutoff_dt
        except Exception:
            return False

    incs = db.query(IncidentModel).filter_by(serverId=server_id).all()
    jobs = db.query(JobModel).filter_by(serverId=server_id).all()
    annotations = []
    for inc in incs:
        if _in_range(inc.startedAt):
            title_txt = (inc.title or {}).get("id") or (inc.title or {}).get("en") or inc.metric
            annotations.append({"at": inc.startedAt, "type": "incident", "label": inc.id, "detail": title_txt})
        if inc.resolvedAt and _in_range(inc.resolvedAt):
            annotations.append({"at": inc.resolvedAt, "type": "resolved", "label": f"{inc.id} resolved", "detail": inc.metric})
    for j in jobs:
        if _in_range(j.startedAt):
            ann_type = "ai_action" if j.triggeredBy == "ai" else "job"
            annotations.append({"at": j.startedAt, "type": ann_type, "label": f"{j.id} ({j.tool})", "detail": j.status})
    auth_rec = db.query(AgentAuthModel).filter_by(serverId=server_id, isReal=True).first()
    return {
        "series": get_metric_series(srv, metric, range, db=db),
        "seriesMap": {
            "cpu": get_metric_series(srv, "cpu", range, db=db),
            "ram": get_metric_series(srv, "ram", range, db=db),
            "swap": get_metric_series(srv, "swap", range, db=db),
            "netIn": get_metric_series(srv, "netIn", range, db=db),
            "netOut": get_metric_series(srv, "netOut", range, db=db),
        },
        "processes": get_server_processes(srv, db=db),
        "containers": list(auth_rec.latestContainers or []) if auth_rec else [],
        "logs": get_server_logs(srv, db=db),
        "annotations": annotations,
        "forecast": compute_server_forecast(srv),
    }


class ContainerActionBody(BaseModel):
    container: str
    action: str


class QuickCommandBody(BaseModel):
    command: str


@app.post("/api/servers/{server_id}/container")
def container_action(server_id: str, body: ContainerActionBody, db: Session = Depends(get_db)):
    return execute_container_action(
        db,
        server_id=server_id,
        container=body.container,
        action=body.action,
        triggered_by="admin",
    )


@app.post("/api/servers/{server_id}/command")
def quick_command(server_id: str, body: QuickCommandBody, db: Session = Depends(get_db)):
    return execute_quick_command(
        db,
        server_id=server_id,
        command=body.command,
        triggered_by="admin",
    )


class ServiceActionBody(BaseModel):
    service: str
    action: str
    triggeredBy: str = "admin"


@app.post("/api/servers/{server_id}/service")
def service_action(server_id: str, body: ServiceActionBody, db: Session = Depends(get_db)):
    return execute_service_action(
        db,
        server_id=server_id,
        service=body.service,
        action=body.action,
        triggered_by=body.triggeredBy,
    )


# ---------------------------------------------------------------------------
# Incidents
# ---------------------------------------------------------------------------
class SimulateIncidentBody(BaseModel):
    serverId: str | None = None


@app.post("/api/incidents/simulate")
def simulate_incident(body: SimulateIncidentBody, db: Session = Depends(get_db)):
    target = (
        db.query(ServerModel).filter_by(id=body.serverId).first()
        if body.serverId
        else db.query(ServerModel).filter_by(status="online").first()
    ) or db.query(ServerModel).first()
    if not target:
        raise HTTPException(404, "No server")

    inc_id = f"INC-{random.randint(1050, 1999)}"
    ts = now_iso()
    inc = IncidentModel(
        id=inc_id,
        serverId=target.id,
        title={"id": f"Lonjakan CPU mendadak di {target.name}", "en": f"Sudden CPU spike on {target.name}"},
        severity="critical",
        status="waiting_approval",
        metric="cpu",
        value=94,
        startedAt=ts,
        resolvedAt=None,
        aiSummary={
            "id": f"AI mendeteksi beban CPU 94% pada {target.name}. Worker aplikasi memakai resource berlebih dan perlu restart graceful.",
            "en": f"AI detected 94% CPU load on {target.name}. Application worker is consuming excessive resources and needs a graceful restart.",
        },
        rootCause={"id": "Lonjakan request serentak / worker hang.", "en": "Concurrent request spike / hung worker."},
        timeline=[
            {"at": ts, "type": "alert", "message": {"id": "Alert HighCPU menyala (94%)", "en": "HighCPU alert fired (94%)"}},
            {"at": ts, "type": "ai", "message": {"id": "AI selesai menginvestigasi & menyiapkan usulan mitigasi", "en": "AI finished investigation & prepared mitigation proposal"}},
        ],
    )
    db.add(inc)
    svc_name = (target.services[0]["name"] if target.services else "nginx")
    apr = ApprovalModel(
        id=f"APR-{random.randint(310, 999)}",
        serverId=target.id,
        incidentId=inc_id,
        tool="restart_service",
        params={"service": svc_name},
        risk="low",
        reason={"id": f"Mitigasi insiden {inc_id}: restart {svc_name} di {target.name}.", "en": f"Mitigate incident {inc_id}: restart {svc_name} on {target.name}."},
        plan=[{"id": f"Cek proses {svc_name}", "en": f"Check {svc_name}"}, {"id": f"Restart {svc_name}", "en": f"Restart {svc_name}"}],
        preview=f"systemctl restart {svc_name}",
        rollback=None,
        requestedAt=ts,
        requestedBy="ai",
        status="pending",
        decidedAt=None,
    )
    db.add(apr)
    target.status = "warning"
    m = dict(target.metrics or {})
    m.update({"cpu": 94, "load1": 4.9})
    target.metrics = m
    db.commit()
    append_audit(
        db,
        actor="system",
        actor_name="alert-engine",
        action="incident.open",
        target=target.name,
        decision=None,
        detail={"id": f"{inc_id} simulasi HighCPU 94%", "en": f"{inc_id} simulated HighCPU 94%"},
    )
    return _to_dict(inc)


@app.post("/api/incidents/{inc_id}/resolve")
def resolve_incident(inc_id: str, db: Session = Depends(get_db)):
    inc = db.query(IncidentModel).filter_by(id=inc_id).first()
    if not inc:
        raise HTTPException(404, "Incident not found")
    ts = now_iso()
    inc.status = "resolved"
    inc.resolvedAt = ts
    inc.timeline = list(inc.timeline or []) + [{"at": ts, "type": "resolved", "message": {"id": "Ditandai selesai oleh admin", "en": "Marked resolved by admin"}}]
    db.commit()
    return _to_dict(inc)


@app.post("/api/incidents/{inc_id}/ignore")
def ignore_incident(inc_id: str, db: Session = Depends(get_db)):
    inc = db.query(IncidentModel).filter_by(id=inc_id).first()
    if not inc:
        raise HTTPException(404, "Incident not found")
    ts = now_iso()
    inc.status = "ignored"
    inc.timeline = list(inc.timeline or []) + [{"at": ts, "type": "note", "message": {"id": "Diabaikan oleh admin", "en": "Ignored by admin"}}]
    db.commit()
    return _to_dict(inc)


# ---------------------------------------------------------------------------
# Approvals & Recipes
# ---------------------------------------------------------------------------
@app.post("/api/approvals/{approval_id}/approve")
def approve(approval_id: str, db: Session = Depends(get_db)):
    job = approve_request(db, approval_id)
    if not job:
        raise HTTPException(404, "Pending approval not found")
    return _to_dict(job)


@app.post("/api/approvals/{approval_id}/reject")
def reject(approval_id: str, db: Session = Depends(get_db)):
    apr = db.query(ApprovalModel).filter_by(id=approval_id).first()
    if not apr or apr.status != "pending":
        raise HTTPException(404, "Pending approval not found")
    srv = db.query(ServerModel).filter_by(id=apr.serverId).first()
    apr.status = "rejected"
    apr.decidedAt = now_iso()
    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="approval.reject",
        target=srv.name if srv else apr.serverId,
        decision="DENY",
        detail={"id": f"{apr.id} ({apr.tool}) ditolak admin", "en": f"{apr.id} ({apr.tool}) rejected by admin"},
        ip="192.168.1.10",
    )
    return _to_dict(apr)


class RunRecipeBody(BaseModel):
    serverId: str
    params: dict = {}
    triggeredBy: str = "admin"


@app.post("/api/recipes/{recipe_id}/run")
def run_recipe_endpoint(recipe_id: str, body: RunRecipeBody, db: Session = Depends(get_db)):
    return execute_recipe(
        db,
        recipe_id=recipe_id,
        server_id=body.serverId,
        params=body.params,
        triggered_by=body.triggeredBy,
    )


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------
class GenerateReportBody(BaseModel):
    type: str = "daily"


@app.post("/api/reports/generate")
def generate_report(body: GenerateReportBody, db: Session = Depends(get_db)):
    servers = db.query(ServerModel).all()
    incidents = db.query(IncidentModel).all()
    approvals = db.query(ApprovalModel).all()
    online_srvs = [s for s in servers if s.status != "offline"]
    avg_cpu = round(sum(float(s.metrics.get("cpu", 0)) for s in online_srvs) / max(1, len(online_srvs)))
    avg_ram = round(sum(float(s.metrics.get("ram", 0)) for s in online_srvs) / max(1, len(online_srvs)))
    open_inc = sum(1 for i in incidents if i.status not in ("resolved", "ignored"))
    pend_apr = sum(1 for a in approvals if a.status == "pending")
    ts = now_iso()
    days = 1 if body.type == "daily" else 7
    rpt = ReportModel(
        id=f"RPT-{random.randint(320, 999)}",
        type=body.type,
        title={
            "id": f"Laporan {'Harian' if body.type == 'daily' else 'Mingguan'} (Dibuat Langsung)",
            "en": f"{'Daily' if body.type == 'daily' else 'Weekly'} Report (Generated Now)",
        },
        periodStart=(datetime.now(timezone.utc) - timedelta(days=days)).isoformat(),
        periodEnd=ts,
        createdAt=ts,
        summary={
            "id": f"{len(online_srvs)}/{len(servers)} server online, {open_inc} insiden aktif, rata-rata CPU {avg_cpu}% & RAM {avg_ram}%.",
            "en": f"{len(online_srvs)}/{len(servers)} servers online, {open_inc} open incidents, avg CPU {avg_cpu}% & RAM {avg_ram}%.",
        },
        highlights=[
            {"label": {"id": "Server Online", "en": "Online Servers"}, "value": f"{len(online_srvs)}/{len(servers)}", "trend": "flat"},
            {"label": {"id": "CPU Rata-rata", "en": "Avg CPU"}, "value": f"{avg_cpu}%", "trend": "flat"},
            {"label": {"id": "RAM Rata-rata", "en": "Avg RAM"}, "value": f"{avg_ram}%", "trend": "flat"},
            {"label": {"id": "Insiden Aktif", "en": "Open Incidents"}, "value": str(open_inc), "trend": "up" if open_inc > 0 else "down"},
        ],
        content={
            "id": f"## Ringkasan Fleet Saat Ini\n- **Total Server:** {len(servers)} ({len(online_srvs)} online)\n- **Rata-rata CPU:** {avg_cpu}% | **Rata-rata RAM:** {avg_ram}%\n- **Insiden Aktif:** {open_inc} | **Approval Menunggu:** {pend_apr}",
            "en": f"## Current Fleet Summary\n- **Total Servers:** {len(servers)} ({len(online_srvs)} online)\n- **Average CPU:** {avg_cpu}% | **Average RAM:** {avg_ram}%\n- **Open Incidents:** {open_inc} | **Pending Approvals:** {pend_apr}",
        },
    )
    db.add(rpt)
    db.commit()
    return _to_dict(rpt)


@app.delete("/api/reports/{report_id}")
def delete_report(report_id: str, db: Session = Depends(get_db)):
    rpt = db.query(ReportModel).filter_by(id=report_id).first()
    if rpt:
        db.delete(rpt)
        db.commit()
        append_audit(
            db,
            actor="admin",
            actor_name="admin",
            action="report.delete",
            target=report_id,
            decision=None,
            detail={"id": f"Laporan {report_id} dihapus", "en": f"Report {report_id} deleted"},
            ip="192.168.1.10",
        )
    return {"ok": True}


# ---------------------------------------------------------------------------
# Alert Rules
# ---------------------------------------------------------------------------
class AlertRuleBody(BaseModel):
    name: str
    metric: str
    operator: str
    threshold: float
    durationMin: int
    severity: str
    scope: str
    enabled: bool = True
    aiAutoInvestigate: bool = True


@app.post("/api/alerts")
def create_alert(body: AlertRuleBody, db: Session = Depends(get_db)):
    rule = AlertRuleModel(id=f"AR-{random.randint(10, 999)}", **body.model_dump())
    db.add(rule)
    db.commit()
    return _to_dict(rule)


@app.patch("/api/alerts/{rule_id}/toggle")
def toggle_alert(rule_id: str, field: str = "enabled", db: Session = Depends(get_db)):
    rule = db.query(AlertRuleModel).filter_by(id=rule_id).first()
    if not rule:
        raise HTTPException(404, "Alert rule not found")
    if field == "aiAutoInvestigate":
        rule.aiAutoInvestigate = not rule.aiAutoInvestigate
    else:
        rule.enabled = not rule.enabled
    db.commit()
    return _to_dict(rule)


@app.get("/api/alerts/states")
def list_alert_states(db: Session = Depends(get_db)):
    return [_to_dict(x) for x in db.query(AlertStateModel).order_by(AlertStateModel.updatedAt.desc()).all()]


@app.delete("/api/alerts/{rule_id}")
def delete_alert(rule_id: str, db: Session = Depends(get_db)):
    rule = db.query(AlertRuleModel).filter_by(id=rule_id).first()
    if rule:
        db.delete(rule)
    db.query(AlertStateModel).filter_by(ruleId=rule_id).delete()
    for auto in db.query(AutomationModel).filter_by(alertRuleId=rule_id).all():
        auto.alertRuleId = None
        if auto.triggerType == "alert":
            auto.enabled = False
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Non-AI Script Automations (Manual / Scheduled / Alert-Triggered)
# ---------------------------------------------------------------------------
class AutomationBody(BaseModel):
    name: str
    description: str = ""
    script: str
    targetServerId: str = "all"
    triggerType: str = "manual"
    intervalMin: int = 60
    alertRuleId: str | None = None
    logPattern: str | None = None
    cooldownMin: int = 15
    retryCount: int = 0
    enabled: bool = True
    notifyOnRun: bool = True


class AutomationPatchBody(BaseModel):
    name: str | None = None
    description: str | None = None
    script: str | None = None
    targetServerId: str | None = None
    triggerType: str | None = None
    intervalMin: int | None = None
    alertRuleId: str | None = None
    logPattern: str | None = None
    cooldownMin: int | None = None
    retryCount: int | None = None
    enabled: bool | None = None
    notifyOnRun: bool | None = None


class AutomationRunBody(BaseModel):
    serverId: str | None = None


class AutomationValidateBody(BaseModel):
    script: str


@app.get("/api/automations")
def list_automations(db: Session = Depends(get_db)):
    return [_to_dict(x) for x in db.query(AutomationModel).order_by(AutomationModel.createdAt.desc()).all()]


@app.post("/api/automations/validate")
def validate_automation_script(body: AutomationValidateBody):
    denied = match_hard_deny(body.script)
    return {"safe": denied is None, "blockedReason": denied}


@app.post("/api/automations")
def create_automation(body: AutomationBody, db: Session = Depends(get_db)):
    denied = match_hard_deny(body.script)
    if denied:
        raise HTTPException(400, f"Blocked by Hard-Deny Guardrail: {denied['en']} / {denied['id']}")
    trig = body.triggerType if body.triggerType in ("manual", "schedule", "alert", "log") else "manual"
    auto = AutomationModel(
        id=f"AUTO-{random.randint(100, 9999)}",
        name=body.name.strip() or "Custom Script",
        description=body.description.strip(),
        script=body.script.strip(),
        targetServerId=body.targetServerId.strip() or "all",
        triggerType=trig,
        intervalMin=max(1, body.intervalMin),
        alertRuleId=body.alertRuleId if trig == "alert" else None,
        logPattern=(body.logPattern.strip() if trig == "log" and body.logPattern else None),
        webhookToken=f"hv_wh_{secrets.token_hex(8)}",
        cooldownMin=max(1, body.cooldownMin),
        retryCount=max(0, min(3, body.retryCount)),
        lastRetryAttempt=0,
        enabled=body.enabled,
        notifyOnRun=body.notifyOnRun,
        lastRunAt=None,
        lastStatus=None,
        lastJobId=None,
        runCount=0,
        createdAt=now_iso(),
    )
    db.add(auto)
    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="automation.create",
        target=auto.name,
        decision="ALLOW",
        detail={"id": f"Membuat script otomatisasi '{auto.name}' ({auto.triggerType})", "en": f"Created script automation '{auto.name}' ({auto.triggerType})"},
        ip="192.168.1.10",
    )
    return _to_dict(auto)


@app.patch("/api/automations/{auto_id}")
def update_automation(auto_id: str, body: AutomationPatchBody, db: Session = Depends(get_db)):
    auto = db.query(AutomationModel).filter_by(id=auto_id).first()
    if not auto:
        raise HTTPException(404, "Automation not found")
    data = body.model_dump(exclude_unset=True)
    if "script" in data and data["script"] is not None:
        denied = match_hard_deny(data["script"])
        if denied:
            raise HTTPException(400, f"Blocked by Hard-Deny Guardrail: {denied['en']} / {denied['id']}")
    for k, v in data.items():
        if k == "intervalMin" and v is not None:
            v = max(1, int(v))
        elif k == "cooldownMin" and v is not None:
            v = max(1, int(v))
        elif k == "retryCount" and v is not None:
            v = max(0, min(3, int(v)))
        elif k == "logPattern" and isinstance(v, str):
            v = v.strip() or None
        setattr(auto, k, v)
    db.commit()
    db.refresh(auto)
    return _to_dict(auto)


@app.delete("/api/automations/{auto_id}")
def delete_automation(auto_id: str, db: Session = Depends(get_db)):
    auto = db.query(AutomationModel).filter_by(id=auto_id).first()
    if auto:
        name = auto.name
        db.delete(auto)
        db.commit()
        append_audit(
            db,
            actor="admin",
            actor_name="admin",
            action="automation.delete",
            target=name,
            decision=None,
            detail={"id": f"Menghapus script otomatisasi '{name}'", "en": f"Deleted script automation '{name}'"},
            ip="192.168.1.10",
        )
    return {"ok": True}


@app.post("/api/automations/{auto_id}/run")
async def run_automation_endpoint(auto_id: str, body: AutomationRunBody = AutomationRunBody(), db: Session = Depends(get_db)):
    auto = db.query(AutomationModel).filter_by(id=auto_id).first()
    if not auto:
        raise HTTPException(404, "Automation not found")
    res = execute_automation(
        db,
        auto,
        override_server_id=body.serverId,
        triggered_by="admin",
    )
    for note in res.get("notifications") or []:
        await dispatch_alert_notifications(db, **note)
    return {
        "ok": res["ok"],
        "decision": res["decision"],
        "reason": res.get("reason"),
        "jobs": res.get("jobs", []),
        "status": res.get("status"),
        "automation": _to_dict(auto),
    }


@app.post("/api/automations/{auto_id}/webhook")
async def webhook_automation_endpoint(
    auto_id: str,
    token: str = "",
    x_webhook_token: str | None = Header(default=None),
    body: AutomationRunBody | None = None,
    db: Session = Depends(get_db),
):
    auto = db.query(AutomationModel).filter_by(id=auto_id).first()
    if not auto:
        raise HTTPException(404, "Automation not found")
    provided = (x_webhook_token or token or "").strip()
    expected = (auto.webhookToken or "").strip()
    if not expected or not provided or not secrets.compare_digest(provided, expected):
        raise HTTPException(401, "Invalid webhook token")
    if not auto.enabled:
        raise HTTPException(403, "Automation is disabled")

    res = execute_automation(
        db,
        auto,
        override_server_id=body.serverId if body else None,
        triggered_by="webhook",
    )
    for note in res.get("notifications") or []:
        await dispatch_alert_notifications(db, **note)
    return {
        "ok": res["ok"],
        "decision": res["decision"],
        "reason": res.get("reason"),
        "jobs": res.get("jobs", []),
        "status": res.get("status"),
    }


# ---------------------------------------------------------------------------
# AI Providers, Notifications, Policy Settings
# ---------------------------------------------------------------------------
class ProviderBody(BaseModel):
    name: str
    type: str
    baseUrl: str
    model: str
    apiKey: str = ""
    role: str = "both"
    isDefault: bool = False


@app.post("/api/providers")
def add_provider(body: ProviderBody, db: Session = Depends(get_db)):
    if body.isDefault:
        db.query(AIProviderModel).update({AIProviderModel.isDefault: False})
    clean_key = body.apiKey.strip()
    prov = AIProviderModel(
        id=f"prov-{uuid.uuid4().hex[:6]}",
        name=body.name,
        type=body.type,
        baseUrl=body.baseUrl,
        model=body.model,
        apiKeyEncrypted=encrypt_secret(clean_key) if clean_key else "",
        apiKeyMasked=mask_secret(clean_key),
        role=body.role,
        supportsTools=True,
        isDefault=body.isDefault,
        status="untested",
        tokensToday=0,
        costTodayUsd=0.0,
    )
    db.add(prov)
    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="provider.create",
        target=prov.name,
        decision=None,
        detail={"id": f"Menambahkan provider LLM {prov.name} ({prov.model})", "en": f"Added LLM provider {prov.name} ({prov.model})"},
        ip="192.168.1.10",
    )
    return _provider_public(prov)


class ProviderPatchBody(BaseModel):
    name: str | None = None
    type: str | None = None
    baseUrl: str | None = None
    model: str | None = None
    apiKey: str | None = None
    role: str | None = None
    isDefault: bool | None = None


@app.patch("/api/providers/{prov_id}")
def update_provider(prov_id: str, body: ProviderPatchBody, db: Session = Depends(get_db)):
    prov = db.query(AIProviderModel).filter_by(id=prov_id).first()
    if not prov:
        raise HTTPException(404, "Provider not found")
    if body.isDefault is True:
        db.query(AIProviderModel).update({AIProviderModel.isDefault: False})
        prov.isDefault = True
    elif body.isDefault is False:
        prov.isDefault = False

    if body.name is not None:
        prov.name = body.name
    if body.type is not None:
        prov.type = body.type
    if body.baseUrl is not None:
        prov.baseUrl = body.baseUrl
    if body.model is not None:
        prov.model = body.model
    if body.role is not None:
        prov.role = body.role
    if body.apiKey is not None and body.apiKey.strip():
        clean_key = body.apiKey.strip()
        prov.apiKeyEncrypted = encrypt_secret(clean_key)
        prov.apiKeyMasked = mask_secret(clean_key)
        prov.status = "untested"

    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="provider.update",
        target=prov.name,
        decision=None,
        detail={"id": f"Memperbarui provider LLM {prov.name} ({prov.model})", "en": f"Updated LLM provider {prov.name} ({prov.model})"},
        ip="192.168.1.10",
    )
    return _provider_public(prov)


class FetchModelsBody(BaseModel):
    baseUrl: str
    apiKey: str = ""
    providerId: str | None = None


@app.post("/api/providers/fetch-models")
async def fetch_provider_models(body: FetchModelsBody, db: Session = Depends(get_db)):
    key = body.apiKey.strip()
    if not key and body.providerId:
        prov = db.query(AIProviderModel).filter_by(id=body.providerId).first()
        if prov and prov.apiKeyEncrypted:
            key = decrypt_secret(prov.apiKeyEncrypted)

    url = f"{body.baseUrl.rstrip('/')}/models"
    headers = {"Content-Type": "application/json"}
    if key and not key.endswith("demo"):
        headers["Authorization"] = f"Bearer {key}"

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            res = await client.get(url, headers=headers)
            res.raise_for_status()
            data = res.json()
    except Exception as e:
        raise HTTPException(502, f"Failed to fetch models: {e}")

    raw_items = data.get("data") if isinstance(data, dict) else None
    if raw_items is None and isinstance(data, dict):
        raw_items = data.get("models")
    models: list[str] = []
    if isinstance(raw_items, list):
        for item in raw_items:
            if isinstance(item, dict):
                mid = item.get("id") or item.get("name")
                if isinstance(mid, str) and mid.strip():
                    models.append(mid.strip())
            elif isinstance(item, str) and item.strip():
                models.append(item.strip())

    unique_sorted = sorted(set(models))[:150]
    return {"models": unique_sorted}


@app.post("/api/providers/{prov_id}/default")
def set_default_provider(prov_id: str, db: Session = Depends(get_db)):
    db.query(AIProviderModel).update({AIProviderModel.isDefault: False})
    prov = db.query(AIProviderModel).filter_by(id=prov_id).first()
    if not prov:
        raise HTTPException(404, "Provider not found")
    prov.isDefault = True
    db.commit()
    return _provider_public(prov)


@app.post("/api/providers/{prov_id}/test")
async def test_provider(prov_id: str, db: Session = Depends(get_db)):
    prov = db.query(AIProviderModel).filter_by(id=prov_id).first()
    if not prov:
        raise HTTPException(404, "Provider not found")
    key = decrypt_secret(prov.apiKeyEncrypted) if prov.apiKeyEncrypted else ""
    if not key or key.startswith("sk-...demo") or key.startswith("sk-or-...demo"):
        prov.status = "ok"
        db.commit()
        return {"ok": True, "latencyMs": 185, "supportsTools": True, "mode": "demo"}

    t0 = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            res = await client.post(
                f"{prov.baseUrl.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                json={"model": prov.model, "messages": [{"role": "user", "content": "ping"}], "max_tokens": 5, "stream": False},
            )
            res.raise_for_status()
        latency = int((time.monotonic() - t0) * 1000)
        prov.status = "ok"
        db.commit()
        return {"ok": True, "latencyMs": latency, "supportsTools": True, "mode": "live"}
    except Exception as e:
        prov.status = "error"
        db.commit()
        raise HTTPException(502, f"Provider test failed: {e}")


@app.delete("/api/providers/{prov_id}")
def delete_provider(prov_id: str, db: Session = Depends(get_db)):
    prov = db.query(AIProviderModel).filter_by(id=prov_id).first()
    if prov:
        db.delete(prov)
        db.commit()
    return {"ok": True}


class ChannelPatchBody(BaseModel):
    enabled: bool | None = None
    config: dict | None = None
    events: list[str] | None = None


@app.patch("/api/notifications/{channel_id}")
def update_channel(channel_id: str, body: ChannelPatchBody, db: Session = Depends(get_db)):
    ch = db.query(NotificationChannelModel).filter_by(id=channel_id).first()
    if not ch:
        raise HTTPException(404, "Channel not found")
    if body.enabled is not None:
        ch.enabled = body.enabled
    if body.config is not None:
        ch.config = encrypt_channel_config(body.config)
    if body.events is not None:
        ch.events = body.events
    db.commit()
    return {**_to_dict(ch), "config": decrypt_channel_config(ch.config)}


@app.post("/api/notifications/telegram/test")
async def test_telegram(db: Session = Depends(get_db)):
    ok, msg = await send_telegram_message(
        db,
        "✅ <b>HyperView</b>: Tes notifikasi Telegram berhasil terhubung!",
    )
    return {"ok": ok, "detail": msg}


@app.post("/api/notifications/{channel_id}/test")
async def test_notification_channel(channel_id: str, db: Session = Depends(get_db)):
    ch = (
        db.query(NotificationChannelModel).filter_by(id=channel_id).first()
        or db.query(NotificationChannelModel).filter_by(type=channel_id).first()
    )
    if not ch:
        raise HTTPException(404, "Notification channel not found")
    if not ch.enabled:
        return {"ok": False, "detail": f"Channel {ch.type} is disabled — enable toggle first", "channel": ch.type}

    if ch.type == "telegram":
        ok, detail = await send_telegram_message(
            db,
            "✅ <b>HyperView</b>: Tes notifikasi Telegram berhasil terhubung!",
        )
    elif ch.type == "discord":
        ok, detail = await send_discord_message(
            db,
            title="HyperView Test Alert",
            message="Tes notifikasi Discord Webhook dari HyperView berhasil terhubung.",
            severity="resolved",
        )
    elif ch.type == "email":
        ok, detail = await send_email_message(
            db,
            subject="[HyperView] Tes Notifikasi Gmail / SMTP",
            body_text="Tes notifikasi Gmail SMTP dari HyperView berhasil terhubung.",
            body_html="<p><strong>HyperView</strong>: Tes notifikasi Gmail SMTP berhasil terhubung.</p>",
        )
    elif ch.type == "whatsapp":
        ok, detail = await send_whatsapp_message(
            db,
            title="HyperView Test Alert",
            message="Tes notifikasi WhatsApp dari HyperView berhasil terhubung.",
        )
    else:
        return {"ok": False, "detail": f"Unsupported channel type: {ch.type}", "channel": ch.type}

    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="notification.test",
        target=ch.type,
        decision="ALLOW" if ok else "DENY",
        detail={"id": f"Tes notifikasi {ch.type}: {detail}", "en": f"Test notification {ch.type}: {detail}"},
        ip="192.168.1.10",
    )
    return {"ok": ok, "detail": detail, "channel": ch.type}


@app.post("/api/reports/{report_id}/send")
async def send_report_channels(report_id: str, db: Session = Depends(get_db)):
    rpt = db.query(ReportModel).filter_by(id=report_id).first()
    if not rpt:
        raise HTTPException(404, "Report not found")
    title = (rpt.title or {}).get("id", report_id)
    summary = (rpt.summary or {}).get("id", "")
    results = await dispatch_alert_notifications(
        db,
        event="report",
        title=title,
        message=summary,
        html=f"📊 <b>{title}</b>\n{summary}",
        severity="info",
    )
    return {"ok": any(v.get("ok") for v in results.values()), "results": results}


@app.post("/api/reports/{report_id}/send-telegram")
async def send_report_telegram(report_id: str, db: Session = Depends(get_db)):
    rpt = db.query(ReportModel).filter_by(id=report_id).first()
    if not rpt:
        raise HTTPException(404, "Report not found")
    title = (rpt.title or {}).get("id", report_id)
    summary = (rpt.summary or {}).get("id", "")
    ok, msg = await send_telegram_message(db, f"📊 <b>{title}</b>\n{summary}")
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="report.send_telegram",
        target=report_id,
        decision=None,
        detail={"id": f"Laporan {report_id} dikirim ke Telegram ({msg})", "en": f"Report {report_id} sent to Telegram ({msg})"},
        ip="192.168.1.10",
    )
    return {"ok": ok, "detail": msg}


@app.patch("/api/policy")
def update_policy(patch: dict, db: Session = Depends(get_db)):
    p = db.query(PolicySettingsModel).filter_by(id="global").first()
    if not p:
        raise HTTPException(404, "Policy not found")
    for k, v in patch.items():
        if hasattr(p, k) and k != "id":
            setattr(p, k, v)
    db.commit()
    if "killSwitch" in patch:
        append_audit(
            db,
            actor="admin",
            actor_name="admin",
            action="policy.kill_switch",
            target="global",
            decision="DENY" if patch["killSwitch"] else "ALLOW",
            detail={
                "id": "Kill Switch AI DIAKTIFKAN" if patch["killSwitch"] else "Kill Switch AI dinonaktifkan",
                "en": "AI Kill Switch ACTIVATED" if patch["killSwitch"] else "AI Kill Switch disabled",
            },
            ip="192.168.1.10",
        )
    elif "globalMode" in patch or "envModes" in patch or "supervisedMatrix" in patch:
        append_audit(
            db,
            actor="admin",
            actor_name="admin",
            action="policy.update",
            target="global",
            decision=None,
            detail={"id": "Kebijakan otonomi AI diperbarui", "en": "AI autonomy policy updated"},
            ip="192.168.1.10",
        )
    return _to_dict(p)


# ---------------------------------------------------------------------------
# AI Console Chat
# ---------------------------------------------------------------------------
class CreateSessionBody(BaseModel):
    targetServerId: str | None = None
    title: str = "HyperView Ops"


@app.post("/api/chat/sessions")
def create_chat_session(body: CreateSessionBody, db: Session = Depends(get_db)):
    sess = ChatSessionModel(
        id=f"chat-{uuid.uuid4().hex[:8]}",
        title=body.title,
        createdAt=now_iso(),
        targetServerId=body.targetServerId,
        messages=[],
    )
    db.add(sess)
    db.commit()
    return _to_dict(sess)


@app.delete("/api/chat/sessions/{session_id}")
def delete_chat_session(session_id: str, db: Session = Depends(get_db)):
    sess = db.query(ChatSessionModel).filter_by(id=session_id).first()
    if sess:
        db.delete(sess)
        db.commit()
    return {"ok": True}


class SendChatBody(BaseModel):
    text: str
    targetServerId: str | None = None
    lang: str = "id"
    providerId: str | None = None
    model: str | None = None


@app.post("/api/chat/sessions/{session_id}/message")
async def send_chat_message(session_id: str, body: SendChatBody, db: Session = Depends(get_db)):
    sess = db.query(ChatSessionModel).filter_by(id=session_id).first()
    if not sess:
        sess = ChatSessionModel(
            id=session_id,
            title="HyperView Ops",
            createdAt=now_iso(),
            targetServerId=body.targetServerId,
            messages=[],
        )
        db.add(sess)
        db.commit()

    user_msg = {
        "id": f"msg-u-{uuid.uuid4().hex[:8]}",
        "role": "user",
        "content": body.text,
        "createdAt": now_iso(),
    }
    assistant_msg = await run_ai_agent(
        db,
        prompt=body.text,
        target_server_id=body.targetServerId or sess.targetServerId,
        lang=body.lang,
        provider_id=body.providerId,
        model_override=body.model,
        history=list(sess.messages or [])[-8:],
    )

    msgs = list(sess.messages or [])
    if len(msgs) == 0:
        sess.title = body.text[:34] + ("..." if len(body.text) > 34 else "")
    if body.targetServerId is not None:
        sess.targetServerId = body.targetServerId
    msgs.extend([user_msg, assistant_msg])
    sess.messages = msgs
    db.commit()
    return {"session": _to_dict(sess), "userMessage": user_msg, "assistantMessage": assistant_msg}


# ---------------------------------------------------------------------------
# Uptime, Port & SSL Monitors (Live Check)
# ---------------------------------------------------------------------------
class UptimeMonitorBody(BaseModel):
    name: str
    type: str = "http"
    target: str
    intervalSec: int = 60


@app.get("/api/uptime")
def list_uptime(db: Session = Depends(get_db)):
    return [_to_dict(x) for x in db.query(UptimeMonitorModel).all()]


@app.post("/api/uptime")
async def create_uptime(body: UptimeMonitorBody, db: Session = Depends(get_db)):
    mon = UptimeMonitorModel(
        id=f"MON-{random.randint(10, 999)}",
        name=body.name.strip() or body.target.strip(),
        type=body.type if body.type in ("http", "tcp") else "http",
        target=body.target.strip(),
        intervalSec=max(10, body.intervalSec),
        status="up",
        latencyMs=0,
        statusCode=None,
        sslDaysLeft=None,
        sslIssuer=None,
        uptimePct=100.0,
        lastChecked=now_iso(),
        lastError=None,
        history=[],
    )
    await probe_monitor(mon)
    db.add(mon)
    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="uptime.create",
        target=mon.target,
        decision=None,
        detail={"id": f"Menambahkan monitor uptime {mon.name} ({mon.status})", "en": f"Added uptime monitor {mon.name} ({mon.status})"},
        ip="192.168.1.10",
    )
    return _to_dict(mon)


@app.post("/api/uptime/check-all")
async def check_all_uptime(db: Session = Depends(get_db)):
    monitors = db.query(UptimeMonitorModel).all()
    await asyncio.gather(*(probe_monitor(m) for m in monitors))
    db.commit()
    return [_to_dict(m) for m in monitors]


@app.post("/api/uptime/{mon_id}/check")
async def check_one_uptime(mon_id: str, db: Session = Depends(get_db)):
    mon = db.query(UptimeMonitorModel).filter_by(id=mon_id).first()
    if not mon:
        raise HTTPException(404, "Monitor not found")
    await probe_monitor(mon)
    db.commit()
    return _to_dict(mon)


@app.delete("/api/uptime/{mon_id}")
def delete_uptime(mon_id: str, db: Session = Depends(get_db)):
    mon = db.query(UptimeMonitorModel).filter_by(id=mon_id).first()
    if mon:
        db.delete(mon)
        db.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Log Explorer (Loki + Kibana style: stream, histogram, patterns)
# ---------------------------------------------------------------------------
@app.get("/api/logs")
def query_logs(
    serverId: str = "",
    level: str = "",
    service: str = "",
    q: str = "",
    range: str = "all",
    limit: int = 250,
    db: Session = Depends(get_db),
):
    all_entries = db.query(LogEntryModel).order_by(LogEntryModel.ts.desc()).all()
    services = sorted({e.service for e in all_entries})

    range_secs = {"15m": 900, "1h": 3600, "6h": 21600, "24h": 86400}
    cutoff_dt = (
        datetime.now(timezone.utc) - timedelta(seconds=range_secs[range])
        if range in range_secs
        else None
    )

    q_level = ""
    q_service = ""
    free_terms: list[str] = []
    for tok in q.strip().split():
        low_tok = tok.lower()
        if low_tok.startswith("level:") and len(low_tok) > 6:
            q_level = low_tok[6:]
        elif low_tok.startswith("service:") and len(low_tok) > 8:
            q_service = low_tok[8:]
        else:
            free_terms.append(low_tok)

    eff_level = level.strip().lower() or q_level
    eff_service = service.strip().lower() or q_service

    filtered = []
    for e in all_entries:
        if cutoff_dt is not None:
            try:
                edt = datetime.fromisoformat(e.ts.replace("Z", "+00:00"))
                if edt.tzinfo is None:
                    edt = edt.replace(tzinfo=timezone.utc)
                if edt < cutoff_dt:
                    continue
            except Exception:
                pass
        if serverId and e.serverId != serverId:
            continue
        if eff_level and e.level.lower() != eff_level:
            continue
        if eff_service and eff_service not in e.service.lower():
            continue
        if free_terms:
            hay = f"{e.message} {e.service} {e.serverName}".lower()
            if not all(term in hay for term in free_terms):
                continue
        filtered.append(e)

    capped = filtered[: max(1, min(limit, 1000))]
    return {
        "entries": [_to_dict(e) for e in capped],
        "histogram": compute_log_histogram(filtered, num_buckets=20, range_str=range),
        "patterns": compute_log_patterns(filtered),
        "services": services,
    }


# ---------------------------------------------------------------------------
# Alert Silences (Alertmanager style)
# ---------------------------------------------------------------------------
class SilenceBody(BaseModel):
    target: str
    targetLabel: str
    reason: str
    durationMin: int = 60


@app.get("/api/silences")
def list_silences(db: Session = Depends(get_db)):
    return [_to_dict(x) for x in db.query(AlertSilenceModel).order_by(AlertSilenceModel.startsAt.desc()).all()]


@app.post("/api/silences")
def create_silence(body: SilenceBody, db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    sil = AlertSilenceModel(
        id=f"SIL-{random.randint(10, 999)}",
        target=body.target,
        targetLabel=body.targetLabel,
        reason=body.reason.strip() or "Maintenance window",
        startsAt=now.isoformat(),
        endsAt=(now + timedelta(minutes=max(5, body.durationMin))).isoformat(),
        createdBy="admin",
    )
    db.add(sil)
    db.commit()
    append_audit(
        db,
        actor="admin",
        actor_name="admin",
        action="alert.silence",
        target=sil.targetLabel,
        decision=None,
        detail={
            "id": f"Alert dibungkam {body.durationMin}m pada {sil.targetLabel}: {sil.reason}",
            "en": f"Silenced alerts for {body.durationMin}m on {sil.targetLabel}: {sil.reason}",
        },
        ip="192.168.1.10",
    )
    return _to_dict(sil)


@app.delete("/api/silences/{silence_id}")
def delete_silence(silence_id: str, db: Session = Depends(get_db)):
    sil = db.query(AlertSilenceModel).filter_by(id=silence_id).first()
    if sil:
        label = sil.targetLabel
        db.delete(sil)
        db.commit()
        append_audit(
            db,
            actor="admin",
            actor_name="admin",
            action="alert.unsilence",
            target=label,
            decision=None,
            detail={"id": f"Silence {silence_id} ({label}) diakhiri", "en": f"Silence {silence_id} ({label}) expired/removed"},
            ip="192.168.1.10",
        )
    return {"ok": True}


# ---------------------------------------------------------------------------
# Real Linux Agent Protocol (VirtualBox / Proxmox / VPS)
# ---------------------------------------------------------------------------
RUST_AGENT_VERSION = "0.2.0-rs"


def _agent_root_dir() -> Path:
    return Path(__file__).resolve().parents[2] / "agent"


def _list_rust_binary_arches() -> list[str]:
    dist_dir = _agent_root_dir() / "dist"
    if not dist_dir.is_dir():
        return []
    arches: list[str] = []
    for p in dist_dir.glob("hyperview-agent-linux-*"):
        if p.is_file() and p.stat().st_size > 0:
            arches.append(p.name.removeprefix("hyperview-agent-linux-"))
    return sorted(arches)


@app.get("/api/agent/info")
def agent_host_info():
    candidates: list[str] = []
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127.") and not ip.startswith("169.254.") and ip not in candidates:
                candidates.append(ip)
    except Exception:
        pass
    # Prefer typical LAN / VirtualBox Host-Only IPs first
    candidates.sort(key=lambda x: (0 if x.startswith("192.168.") else (1 if x.startswith("10.") else 2), x))
    default_host = candidates[0] if candidates else "192.168.1.3"
    return {
        "defaultHost": default_host,
        "candidateHosts": candidates,
        "port": 8000,
        "rustBinaryArches": _list_rust_binary_arches(),
        "agentVersion": RUST_AGENT_VERSION,
    }


@app.get("/api/agent/install.sh", response_class=PlainTextResponse)
def get_install_script():
    return render_install_sh()


@app.get("/api/agent/agent.py", response_class=PlainTextResponse)
def get_agent_py():
    return AGENT_PY_SOURCE


@app.get("/api/agent/binary/{arch}")
def get_agent_rust_binary(arch: str):
    norm = {"amd64": "x86_64", "x86_64": "x86_64", "arm64": "aarch64", "aarch64": "aarch64"}.get(arch.lower())
    if not norm:
        raise HTTPException(400, f"Unsupported architecture: {arch}")
    bin_path = _agent_root_dir() / "dist" / f"hyperview-agent-linux-{norm}"
    if not bin_path.is_file():
        raise HTTPException(404, f"Rust binary for {norm} not built")
    return FileResponse(
        path=str(bin_path),
        media_type="application/octet-stream",
        filename=f"hyperview-agent-linux-{norm}",
    )


@app.get("/api/agent/agent-rs.tar.gz")
def get_agent_rust_source_tarball():
    agent_dir = _agent_root_dir()
    if not (agent_dir / "Cargo.toml").is_file():
        raise HTTPException(404, "Rust agent source not found")

    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for fname in ("Cargo.toml", "Cargo.lock", "README.md"):
            fpath = agent_dir / fname
            if fpath.is_file():
                tar.add(str(fpath), arcname=fname)
        src_dir = agent_dir / "src"
        if src_dir.is_dir():
            for p in sorted(src_dir.rglob("*")):
                if p.is_file():
                    rel = p.relative_to(agent_dir).as_posix()
                    tar.add(str(p), arcname=rel)

    return Response(
        content=buf.getvalue(),
        media_type="application/gzip",
        headers={"Content-Disposition": 'attachment; filename="hyperview-agent-rs.tar.gz"'},
    )


@app.get("/api/agent/trigger.sh", response_class=PlainTextResponse)
def get_trigger_script():
    script_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "scripts", "trigger_vm_test.sh")
    )
    if not os.path.exists(script_path):
        raise HTTPException(404, "Trigger script not found")
    with open(script_path, "r", encoding="utf-8") as f:
        return f.read().replace("\r\n", "\n")


class AgentEnrollBody(BaseModel):
    name: str
    hostname: str = ""
    ip: str = "127.0.0.1"
    os: str = "Linux"
    env: str = "lab"
    provider: str = "virtualbox"
    cpuCores: int = 2
    agentVersion: str | None = None


@app.post("/api/agent/enroll")
def real_agent_enroll(body: AgentEnrollBody, db: Session = Depends(get_db)):
    clean_name = body.name.strip() or body.hostname.strip() or "linux-vm"
    existing = db.query(ServerModel).filter_by(name=clean_name).first()
    if existing:
        srv = existing
        srv.hostname = body.hostname or srv.hostname
        srv.ip = body.ip or srv.ip
        srv.os = body.os or srv.os
        srv.env = body.env or srv.env
        srv.provider = body.provider or srv.provider
        srv.agentVersion = body.agentVersion or srv.agentVersion or "0.1.0-py"
        srv.status = "online"
        srv.lastSeen = now_iso()
    else:
        srv = ServerModel(
            id=f"vm-{uuid.uuid4().hex[:6]}",
            name=clean_name,
            hostname=body.hostname or clean_name,
            ip=body.ip,
            os=body.os,
            provider=body.provider,
            env=body.env,
            status="online",
            location=f"Real Agent · {body.provider}",
            agentVersion=body.agentVersion or "0.1.0-py",
            uptimeSec=0,
            cpuCores=max(1, body.cpuCores),
            ramTotalGb=2,
            diskTotalGb=20,
            metrics={"cpu": 0, "ram": 0, "disk": 0, "swap": 0, "load1": 0, "netIn": 0, "netOut": 0},
            tags=["real-agent", body.env],
            lastSeen=now_iso(),
            modeOverride=None,
            services=[{"name": "hyperview-agent", "status": "running"}],
        )
        db.add(srv)

    token = f"hv_agt_{secrets.token_hex(16)}"
    auth = db.query(AgentAuthModel).filter_by(serverId=srv.id).first()
    if auth:
        auth.agentToken = token
        auth.isReal = True
    else:
        db.add(AgentAuthModel(serverId=srv.id, agentToken=token, isReal=True, latestProcesses=[], pendingCommands=[]))

    db.commit()
    append_audit(
        db,
        actor="agent",
        actor_name=srv.name,
        action="agent.enroll",
        target=srv.name,
        decision=None,
        detail={"id": f"Real VM agent {srv.name} ({srv.ip}) terhubung", "en": f"Real VM agent {srv.name} ({srv.ip}) enrolled"},
        ip=srv.ip,
    )
    return {"serverId": srv.id, "agentToken": token}


def _verify_agent_token(db: Session, token: str | None) -> AgentAuthModel:
    if not token:
        raise HTTPException(401, "Missing X-Agent-Token")
    auth = db.query(AgentAuthModel).filter_by(agentToken=token, isReal=True).first()
    if not auth:
        raise HTTPException(401, "Invalid agent token")
    return auth


class AgentHeartbeatBody(BaseModel):
    serverId: str | None = None
    agentVersion: str | None = None
    hostname: str = ""
    ip: str = ""
    os: str = ""
    cpuCores: int = 2
    ramTotalGb: int = 2
    diskTotalGb: int = 20
    uptimeSec: int = 0
    metrics: dict
    services: list[dict] = []
    processes: list[dict] = []
    containers: list[dict] = []
    logs: list[dict] = []


@app.post("/api/agent/heartbeat")
async def real_agent_heartbeat(
    body: AgentHeartbeatBody,
    x_agent_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    auth = _verify_agent_token(db, x_agent_token)
    srv = db.query(ServerModel).filter_by(id=auth.serverId).first()
    if not srv:
        raise HTTPException(404, "Server not found")

    if body.agentVersion:
        srv.agentVersion = body.agentVersion
    if body.hostname:
        srv.hostname = body.hostname
    if body.ip:
        srv.ip = body.ip
    if body.os:
        srv.os = body.os
    srv.cpuCores = max(1, body.cpuCores)
    srv.ramTotalGb = max(1, body.ramTotalGb)
    srv.diskTotalGb = max(1, body.diskTotalGb)
    srv.uptimeSec = max(0, body.uptimeSec)
    srv.metrics = body.metrics
    srv.lastSeen = now_iso()
    if body.services:
        srv.services = body.services

    cpu = float(body.metrics.get("cpu", 0))
    ram = float(body.metrics.get("ram", 0))
    srv.status = "critical" if (cpu >= 90 or ram >= 92) else ("warning" if (cpu >= 80 or ram >= 85) else "online")

    auth.latestProcesses = body.processes[:15]
    auth.latestContainers = body.containers[:30]

    ts_ms = datetime.now(timezone.utc).timestamp() * 1000
    db.add(
        MetricSampleModel(
            serverId=srv.id,
            ts=ts_ms,
            cpu=cpu,
            ram=ram,
            disk=float(body.metrics.get("disk", 0)),
            swap=float(body.metrics.get("swap", 0)),
            load1=float(body.metrics.get("load1", 0)),
            netIn=float(body.metrics.get("netIn", 0)),
            netOut=float(body.metrics.get("netOut", 0)),
        )
    )

    for lg in body.logs[:15]:
        db.add(
            LogEntryModel(
                id=f"LOG-{uuid.uuid4().hex[:8]}",
                ts=now_iso(),
                serverId=srv.id,
                serverName=srv.name,
                service=str(lg.get("service", "systemd"))[:64],
                level=str(lg.get("level", "info"))[:16],
                message=str(lg.get("message", ""))[:500],
            )
        )

    # Evaluate enabled AlertRules & Log-Pattern Script Automations
    alert_notes = evaluate_server_alerts(db, srv, body.metrics)
    log_auto_notes = evaluate_log_automations(db, srv, body.logs[:15]) if body.logs else []

    db.commit()
    for note in alert_notes + log_auto_notes:
        await dispatch_alert_notifications(db, **note)
    for note in alert_notes:
        if note.get("aiAutoInvestigate") and note.get("incidentId"):
            try:
                await auto_investigate_incident(db, note["incidentId"])
            except Exception:
                pass
    return {"ok": True}


@app.post("/api/agent/offline")
async def real_agent_offline(
    x_agent_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    auth = _verify_agent_token(db, x_agent_token)
    srv = db.query(ServerModel).filter_by(id=auth.serverId).first()
    if srv:
        srv.status = "offline"
        srv.uptimeSec = 0
        m = dict(srv.metrics or {})
        m.update({"cpu": 0, "ram": 0, "swap": 0, "load1": 0, "netIn": 0, "netOut": 0})
        srv.metrics = m
        db.commit()
        await dispatch_alert_notifications(
            db,
            event="agent_offline",
            title=f"[OFFLINE] {srv.name}",
            message=f"Server {srv.name} ({srv.ip}) terdeteksi offline / shutdown.",
            html=f"⚠️ <b>[OFFLINE] {srv.name}</b>\nIP: <code>{srv.ip}</code>\nAgent dimatikan atau tidak terjangkau.",
            severity="warning",
        )
    return {"ok": True}


@app.get("/api/agent/tasks")
def real_agent_poll_tasks(
    x_agent_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    auth = _verify_agent_token(db, x_agent_token)
    tasks = list(auth.pendingCommands or [])
    if tasks:
        auth.pendingCommands = []
        for t in tasks:
            job = db.query(JobModel).filter_by(id=t.get("jobId")).first()
            if job:
                job.status = "running"
                job.log = list(job.log or []) + ["[agent] picked up task, executing on VM..."]
        db.commit()
    return {"tasks": tasks}


class TaskResultBody(BaseModel):
    exitCode: int
    stdout: str = ""
    stderr: str = ""


@app.post("/api/agent/tasks/{job_id}/result")
async def real_agent_task_result(
    job_id: str,
    body: TaskResultBody,
    x_agent_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    auth = _verify_agent_token(db, x_agent_token)
    job = db.query(JobModel).filter_by(id=job_id, serverId=auth.serverId).first()
    if not job:
        raise HTTPException(404, "Job not found")

    lines = list(job.log or [])
    if body.stdout.strip():
        lines.extend(body.stdout.strip().splitlines()[-30:])
    if body.stderr.strip():
        lines.extend(f"[stderr] {ln}" for ln in body.stderr.strip().splitlines()[-15:])
    lines.append(f"[done] exit code {body.exitCode}")

    job.log = lines
    job.status = "success" if body.exitCode == 0 else "failed"
    job.finishedAt = now_iso()

    linked_auto = db.query(AutomationModel).filter_by(lastJobId=job.id).first()
    retry_notes: list[dict] = []
    if linked_auto:
        if job.status == "failed" and (linked_auto.lastRetryAttempt or 0) < (linked_auto.retryCount or 0):
            linked_auto.lastRetryAttempt = (linked_auto.lastRetryAttempt or 0) + 1
            retry_res = execute_automation(
                db,
                linked_auto,
                override_server_id=auth.serverId,
                triggered_by="automation",
                is_retry=True,
            )
            if linked_auto.notifyOnRun and retry_res.get("jobs"):
                retry_notes.append(
                    {
                        "event": "incident",
                        "title": f"[SCRIPT RETRY {linked_auto.lastRetryAttempt}/{linked_auto.retryCount}] {linked_auto.name}",
                        "message": f"Job {job.id} gagal (exit={body.exitCode}), mencoba ulang otomatis → {retry_res['jobs'][0]}",
                        "html": f"🔄 <b>[RETRY {linked_auto.lastRetryAttempt}/{linked_auto.retryCount}] {linked_auto.name}</b>\nJob <code>{job.id}</code> gagal (exit={body.exitCode}), antre ulang → <code>{retry_res['jobs'][0]}</code>",
                        "severity": "warning",
                    }
                )
        else:
            linked_auto.lastStatus = job.status
            linked_auto.lastRetryAttempt = 0
            if job.status == "failed" and linked_auto.notifyOnRun:
                retry_notes.append(
                    {
                        "event": "incident",
                        "title": f"[SCRIPT FAILED] {linked_auto.name}",
                        "message": f"Job {job.id} gagal (exit={body.exitCode}).\n{(body.stderr or body.stdout)[-300:]}",
                        "html": f"❌ <b>[SCRIPT FAILED] {linked_auto.name}</b>\nJob <code>{job.id}</code> selesai dengan exit code <code>{body.exitCode}</code>.",
                        "severity": "warning",
                    }
                )

    db.commit()

    srv = db.query(ServerModel).filter_by(id=auth.serverId).first()
    append_audit(
        db,
        actor="agent",
        actor_name=srv.name if srv else auth.serverId,
        action="job.complete",
        target=job.id,
        decision="ALLOW" if body.exitCode == 0 else "DENY",
        detail={"id": f"Job {job.id} selesai di VM (exit={body.exitCode})", "en": f"Job {job.id} finished on VM (exit={body.exitCode})"},
        ip=srv.ip if srv else None,
    )
    for note in retry_notes:
        await dispatch_alert_notifications(db, **note)
    return {"ok": True, "status": job.status}
