from sqlalchemy import Boolean, Float, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column
from app.database import Base


class ServerModel(Base):
    __tablename__ = "servers"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), index=True)
    hostname: Mapped[str] = mapped_column(String(256))
    ip: Mapped[str] = mapped_column(String(64))
    os: Mapped[str] = mapped_column(String(128))
    provider: Mapped[str] = mapped_column(String(32))
    env: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(32))
    location: Mapped[str] = mapped_column(String(256))
    agentVersion: Mapped[str] = mapped_column(String(32), default="0.1.0")
    uptimeSec: Mapped[int] = mapped_column(Integer, default=0)
    cpuCores: Mapped[int] = mapped_column(Integer, default=2)
    ramTotalGb: Mapped[int] = mapped_column(Integer, default=4)
    diskTotalGb: Mapped[int] = mapped_column(Integer, default=40)
    metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    lastSeen: Mapped[str] = mapped_column(String(64))
    modeOverride: Mapped[str | None] = mapped_column(String(32), nullable=True)
    services: Mapped[list] = mapped_column(JSON, default=list)


class IncidentModel(Base):
    __tablename__ = "incidents"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    serverId: Mapped[str] = mapped_column(String(32), index=True)
    title: Mapped[dict] = mapped_column(JSON)
    severity: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(32))
    metric: Mapped[str] = mapped_column(String(32))
    value: Mapped[float] = mapped_column(Float, default=0)
    startedAt: Mapped[str] = mapped_column(String(64))
    resolvedAt: Mapped[str | None] = mapped_column(String(64), nullable=True)
    aiSummary: Mapped[dict] = mapped_column(JSON)
    rootCause: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    timeline: Mapped[list] = mapped_column(JSON, default=list)


class ApprovalModel(Base):
    __tablename__ = "approvals"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    serverId: Mapped[str] = mapped_column(String(32), index=True)
    incidentId: Mapped[str | None] = mapped_column(String(32), nullable=True)
    tool: Mapped[str] = mapped_column(String(64))
    params: Mapped[dict] = mapped_column(JSON, default=dict)
    risk: Mapped[str] = mapped_column(String(32))
    reason: Mapped[dict] = mapped_column(JSON)
    plan: Mapped[list] = mapped_column(JSON, default=list)
    preview: Mapped[str] = mapped_column(Text)
    rollback: Mapped[str | None] = mapped_column(Text, nullable=True)
    requestedAt: Mapped[str] = mapped_column(String(64))
    requestedBy: Mapped[str] = mapped_column(String(32), default="ai")
    status: Mapped[str] = mapped_column(String(32), default="pending")
    decidedAt: Mapped[str | None] = mapped_column(String(64), nullable=True)


class JobModel(Base):
    __tablename__ = "jobs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    serverId: Mapped[str] = mapped_column(String(32), index=True)
    title: Mapped[dict] = mapped_column(JSON)
    kind: Mapped[str] = mapped_column(String(32))
    tool: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(32))
    triggeredBy: Mapped[str] = mapped_column(String(32))
    approvalId: Mapped[str | None] = mapped_column(String(32), nullable=True)
    startedAt: Mapped[str] = mapped_column(String(64))
    finishedAt: Mapped[str | None] = mapped_column(String(64), nullable=True)
    log: Mapped[list] = mapped_column(JSON, default=list)


class RecipeModel(Base):
    __tablename__ = "recipes"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    description: Mapped[dict] = mapped_column(JSON)
    category: Mapped[str] = mapped_column(String(32))
    version: Mapped[str] = mapped_column(String(32))
    risk: Mapped[str] = mapped_column(String(32))
    os: Mapped[list] = mapped_column(JSON, default=list)
    params: Mapped[list] = mapped_column(JSON, default=list)
    steps: Mapped[dict] = mapped_column(JSON)
    builtin: Mapped[bool] = mapped_column(Boolean, default=True)


class ReportModel(Base):
    __tablename__ = "reports"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    type: Mapped[str] = mapped_column(String(32))
    title: Mapped[dict] = mapped_column(JSON)
    periodStart: Mapped[str] = mapped_column(String(64))
    periodEnd: Mapped[str] = mapped_column(String(64))
    createdAt: Mapped[str] = mapped_column(String(64))
    summary: Mapped[dict] = mapped_column(JSON)
    highlights: Mapped[list] = mapped_column(JSON, default=list)
    content: Mapped[dict] = mapped_column(JSON)


class AlertRuleModel(Base):
    __tablename__ = "alert_rules"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    metric: Mapped[str] = mapped_column(String(32))
    operator: Mapped[str] = mapped_column(String(8))
    threshold: Mapped[float] = mapped_column(Float)
    durationMin: Mapped[int] = mapped_column(Integer)
    severity: Mapped[str] = mapped_column(String(32))
    scope: Mapped[str] = mapped_column(String(64))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    aiAutoInvestigate: Mapped[bool] = mapped_column(Boolean, default=True)


class AlertStateModel(Base):
    __tablename__ = "alert_states"

    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    ruleId: Mapped[str] = mapped_column(String(32), index=True)
    serverId: Mapped[str] = mapped_column(String(32), index=True)
    state: Mapped[str] = mapped_column(String(16), default="ok")
    pendingSince: Mapped[str | None] = mapped_column(String(64), nullable=True)
    firedAt: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resolvedAt: Mapped[str | None] = mapped_column(String(64), nullable=True)
    lastValue: Mapped[float] = mapped_column(Float, default=0.0)
    incidentId: Mapped[str | None] = mapped_column(String(32), nullable=True)
    updatedAt: Mapped[str] = mapped_column(String(64))


class AuditEntryModel(Base):
    __tablename__ = "audit_log"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    at: Mapped[str] = mapped_column(String(64), index=True)
    actor: Mapped[str] = mapped_column(String(32))
    actorName: Mapped[str] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(128))
    target: Mapped[str] = mapped_column(String(128))
    decision: Mapped[str | None] = mapped_column(String(32), nullable=True)
    detail: Mapped[dict] = mapped_column(JSON)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)


class AIProviderModel(Base):
    __tablename__ = "ai_providers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    type: Mapped[str] = mapped_column(String(64))
    baseUrl: Mapped[str] = mapped_column(String(512))
    model: Mapped[str] = mapped_column(String(256))
    apiKeyEncrypted: Mapped[str] = mapped_column(Text, default="")
    apiKeyMasked: Mapped[str] = mapped_column(String(64), default="sk-...demo")
    role: Mapped[str] = mapped_column(String(32), default="both")
    supportsTools: Mapped[bool] = mapped_column(Boolean, default=True)
    isDefault: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(32), default="untested")
    tokensToday: Mapped[int] = mapped_column(Integer, default=0)
    costTodayUsd: Mapped[float] = mapped_column(Float, default=0.0)


class NotificationChannelModel(Base):
    __tablename__ = "notification_channels"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    type: Mapped[str] = mapped_column(String(32))
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    available: Mapped[bool] = mapped_column(Boolean, default=False)
    config: Mapped[dict] = mapped_column(JSON, default=dict)
    events: Mapped[list] = mapped_column(JSON, default=list)


class PolicySettingsModel(Base):
    __tablename__ = "policy_settings"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default="global")
    globalMode: Mapped[str] = mapped_column(String(32), default="supervised")
    envModes: Mapped[dict] = mapped_column(JSON, default=dict)
    supervisedMatrix: Mapped[dict] = mapped_column(JSON, default=dict)
    rateLimitPerHour: Mapped[int] = mapped_column(Integer, default=10)
    circuitBreakerFailures: Mapped[int] = mapped_column(Integer, default=2)
    maintenanceWindow: Mapped[dict] = mapped_column(JSON, default=dict)
    autoSnapshotBeforeHigh: Mapped[bool] = mapped_column(Boolean, default=True)
    hardDeny: Mapped[list] = mapped_column(JSON, default=list)
    killSwitch: Mapped[bool] = mapped_column(Boolean, default=False)


class ChatSessionModel(Base):
    __tablename__ = "chat_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(256))
    createdAt: Mapped[str] = mapped_column(String(64))
    targetServerId: Mapped[str | None] = mapped_column(String(32), nullable=True)
    messages: Mapped[list] = mapped_column(JSON, default=list)


class UptimeMonitorModel(Base):
    __tablename__ = "uptime_monitors"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    type: Mapped[str] = mapped_column(String(16), default="http")  # http | tcp
    target: Mapped[str] = mapped_column(String(512))
    intervalSec: Mapped[int] = mapped_column(Integer, default=60)
    status: Mapped[str] = mapped_column(String(24), default="up")  # up | degraded | down
    latencyMs: Mapped[int] = mapped_column(Integer, default=0)
    statusCode: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sslDaysLeft: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sslIssuer: Mapped[str | None] = mapped_column(String(256), nullable=True)
    uptimePct: Mapped[float] = mapped_column(Float, default=100.0)
    lastChecked: Mapped[str] = mapped_column(String(64))
    lastError: Mapped[str | None] = mapped_column(Text, nullable=True)
    history: Mapped[list] = mapped_column(JSON, default=list)


class AlertSilenceModel(Base):
    __tablename__ = "alert_silences"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    target: Mapped[str] = mapped_column(String(64))  # all | env:<env> | srv:<id>
    targetLabel: Mapped[str] = mapped_column(String(128))
    reason: Mapped[str] = mapped_column(String(512))
    startsAt: Mapped[str] = mapped_column(String(64))
    endsAt: Mapped[str] = mapped_column(String(64))
    createdBy: Mapped[str] = mapped_column(String(64), default="admin")


class LogEntryModel(Base):
    __tablename__ = "log_entries"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    ts: Mapped[str] = mapped_column(String(64), index=True)
    serverId: Mapped[str] = mapped_column(String(32), index=True)
    serverName: Mapped[str] = mapped_column(String(128))
    service: Mapped[str] = mapped_column(String(64), index=True)
    level: Mapped[str] = mapped_column(String(16), index=True)  # info | warn | error
    message: Mapped[str] = mapped_column(Text)


class AgentAuthModel(Base):
    __tablename__ = "agent_auth"

    serverId: Mapped[str] = mapped_column(String(32), primary_key=True)
    agentToken: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    isReal: Mapped[bool] = mapped_column(Boolean, default=True)
    latestProcesses: Mapped[list] = mapped_column(JSON, default=list)
    latestContainers: Mapped[list] = mapped_column(JSON, default=list)
    pendingCommands: Mapped[list] = mapped_column(JSON, default=list)


class MetricSampleModel(Base):
    __tablename__ = "metric_samples"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    serverId: Mapped[str] = mapped_column(String(32), index=True)
    ts: Mapped[float] = mapped_column(Float, index=True)
    cpu: Mapped[float] = mapped_column(Float, default=0)
    ram: Mapped[float] = mapped_column(Float, default=0)
    disk: Mapped[float] = mapped_column(Float, default=0)
    swap: Mapped[float] = mapped_column(Float, default=0)
    load1: Mapped[float] = mapped_column(Float, default=0)
    netIn: Mapped[float] = mapped_column(Float, default=0)
    netOut: Mapped[float] = mapped_column(Float, default=0)


class AutomationModel(Base):
    __tablename__ = "automations"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    description: Mapped[str] = mapped_column(Text, default="")
    script: Mapped[str] = mapped_column(Text)
    targetServerId: Mapped[str] = mapped_column(String(64), default="all")
    triggerType: Mapped[str] = mapped_column(String(24), default="manual")  # manual | schedule | alert | log
    intervalMin: Mapped[int] = mapped_column(Integer, default=60)
    alertRuleId: Mapped[str | None] = mapped_column(String(32), nullable=True)
    logPattern: Mapped[str | None] = mapped_column(String(256), nullable=True)
    webhookToken: Mapped[str | None] = mapped_column(String(64), nullable=True)
    cooldownMin: Mapped[int] = mapped_column(Integer, default=15)
    retryCount: Mapped[int] = mapped_column(Integer, default=0)
    lastRetryAttempt: Mapped[int] = mapped_column(Integer, default=0)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    notifyOnRun: Mapped[bool] = mapped_column(Boolean, default=True)
    lastRunAt: Mapped[str | None] = mapped_column(String(64), nullable=True)
    lastStatus: Mapped[str | None] = mapped_column(String(24), nullable=True)
    lastJobId: Mapped[str | None] = mapped_column(String(32), nullable=True)
    runCount: Mapped[int] = mapped_column(Integer, default=0)
    createdAt: Mapped[str] = mapped_column(String(64))


class UserModel(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(128), default="admin@hyperview.local")
    role: Mapped[str] = mapped_column(String(32), default="admin")
    passwordHash: Mapped[str] = mapped_column(String(256))
    createdAt: Mapped[str] = mapped_column(String(64))
