// Domain types for HyperView (shared between mock API and future real backend)

export type Env = 'production' | 'staging' | 'lab'
export type ServerProvider = 'proxmox' | 'virtualbox' | 'vps' | 'baremetal'
export type ServerStatus = 'online' | 'warning' | 'critical' | 'offline'
export type AutonomyMode = 'manual' | 'supervised' | 'autonomous'
export type RiskLevel = 'read' | 'low' | 'medium' | 'high'
export type PolicyDecision = 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY'
export type Severity = 'info' | 'warning' | 'critical'
export type Lang = 'id' | 'en'
export type Localized = { id: string; en: string }

export interface ServerMetrics {
  cpu: number // %
  ram: number // %
  disk: number // %
  swap: number // %
  load1: number
  netIn: number // Mbps
  netOut: number // Mbps
}

export interface Server {
  id: string
  name: string
  hostname: string
  ip: string
  os: string
  provider: ServerProvider
  env: Env
  status: ServerStatus
  location: string
  agentVersion: string
  uptimeSec: number
  cpuCores: number
  ramTotalGb: number
  diskTotalGb: number
  metrics: ServerMetrics
  tags: string[]
  lastSeen: string // ISO
  modeOverride: AutonomyMode | null
  services: ServiceInfo[]
}

export interface ServiceInfo {
  name: string
  status: 'running' | 'stopped' | 'failed'
  port?: number
}

export interface ProcessInfo {
  pid: number
  user: string
  cpu: number
  mem: number
  command: string
}

export interface ContainerInfo {
  id: string
  name: string
  image: string
  state: string
  status: string
  cpu: string
  mem: string
  memUsage: string
}

export type MetricKey = 'cpu' | 'ram' | 'disk' | 'swap' | 'load1' | 'netIn' | 'netOut'
export type TimeRange = '5m' | '15m' | '1h' | '6h' | '24h' | '7d'
export type SeriesPoint = [number, number] // [timestamp ms, value]

export type IncidentStatus = 'open' | 'investigating' | 'waiting_approval' | 'resolved' | 'ignored'

export interface IncidentEvent {
  at: string
  type: 'alert' | 'ai' | 'action' | 'approval' | 'resolved' | 'note'
  message: Localized
}

export interface Incident {
  id: string
  serverId: string
  title: Localized
  severity: Severity
  status: IncidentStatus
  metric: MetricKey
  value: number
  startedAt: string
  resolvedAt: string | null
  aiSummary: Localized
  rootCause: Localized | null
  timeline: IncidentEvent[]
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired'

export interface Approval {
  id: string
  serverId: string
  incidentId: string | null
  tool: string
  params: Record<string, string | number | boolean>
  risk: RiskLevel
  reason: Localized
  plan: Localized[]
  preview: string // script / diff / dry-run output
  rollback: string | null
  requestedAt: string
  requestedBy: 'ai' | 'admin'
  status: ApprovalStatus
  decidedAt: string | null
}

export type JobStatus = 'queued' | 'running' | 'success' | 'failed' | 'rolled_back'

export interface Job {
  id: string
  serverId: string
  title: Localized
  kind: 'action' | 'recipe' | 'script'
  tool: string
  status: JobStatus
  triggeredBy: 'ai' | 'admin' | 'automation' | 'schedule' | 'webhook'
  approvalId: string | null
  startedAt: string
  finishedAt: string | null
  log: string[]
}

export interface RecipeParam {
  name: string
  type: 'string' | 'number' | 'boolean' | 'select'
  default?: string | number | boolean
  options?: string[]
  required?: boolean
  description: Localized
}

export interface Recipe {
  id: string
  name: string
  description: Localized
  category: 'web' | 'database' | 'container' | 'security' | 'runtime'
  version: string
  risk: RiskLevel
  os: string[]
  params: RecipeParam[]
  steps: { check: Localized; apply: Localized; verify: Localized; rollback: Localized }
  builtin: boolean
}

export interface Report {
  id: string
  type: 'daily' | 'weekly' | 'incident'
  title: Localized
  periodStart: string
  periodEnd: string
  createdAt: string
  summary: Localized
  highlights: { label: Localized; value: string; trend?: 'up' | 'down' | 'flat' }[]
  content: Localized // markdown
}

export interface AlertRule {
  id: string
  name: string
  metric: MetricKey
  operator: '>' | '<'
  threshold: number
  durationMin: number
  severity: Severity
  scope: 'all' | Env | string // string = server id
  enabled: boolean
  aiAutoInvestigate: boolean
}

export interface AlertState {
  id: string
  ruleId: string
  serverId: string
  state: 'ok' | 'pending' | 'firing' | 'resolved'
  pendingSince: string | null
  firedAt: string | null
  resolvedAt: string | null
  lastValue: number
  incidentId: string | null
  updatedAt: string
}

export interface AuditEntry {
  id: string
  at: string
  actor: 'admin' | 'ai' | 'system' | 'agent' | 'automation' | 'schedule' | 'webhook'
  actorName: string
  action: string
  target: string
  decision: PolicyDecision | null
  detail: Localized
  ip: string | null
}

export type AIProviderType = '9router' | 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'deepseek' | 'groq' | 'ollama' | 'openai_compatible'

export interface AIProvider {
  id: string
  name: string
  type: AIProviderType
  baseUrl: string
  model: string
  apiKeyMasked: string
  hasApiKey?: boolean
  role: 'agent' | 'summary' | 'both'
  supportsTools: boolean
  isDefault: boolean
  status: 'ok' | 'error' | 'untested'
  tokensToday: number
  costTodayUsd: number
}

export type NotificationChannelType = 'telegram' | 'email' | 'discord' | 'whatsapp'
export type NotificationEvent = 'incident' | 'approval' | 'ai_action' | 'report' | 'agent_offline'

export interface NotificationChannel {
  id: string
  type: NotificationChannelType
  enabled: boolean
  available: boolean // false = coming soon
  config: Record<string, string>
  events: NotificationEvent[]
}

export type ApprovalRule = 'auto' | 'approval' | 'deny'

export interface PolicySettings {
  globalMode: AutonomyMode
  envModes: Record<Env, AutonomyMode | null>
  supervisedMatrix: Record<RiskLevel, ApprovalRule>
  rateLimitPerHour: number
  circuitBreakerFailures: number
  maintenanceWindow: { enabled: boolean; start: string; end: string }
  autoSnapshotBeforeHigh: boolean
  hardDeny: string[]
  killSwitch: boolean
}

export interface DashboardSummary {
  servers: { total: number; online: number; warning: number; critical: number; offline: number }
  openIncidents: number
  pendingApprovals: number
  aiActionsToday: number
  avgCpu: number
  avgRam: number
}

export interface UptimePoint {
  at: string
  ok: boolean
  latencyMs: number
  statusCode: number | null
}

export interface UptimeMonitor {
  id: string
  name: string
  type: 'http' | 'tcp'
  target: string
  intervalSec: number
  status: 'up' | 'degraded' | 'down'
  latencyMs: number
  statusCode: number | null
  sslDaysLeft: number | null
  sslIssuer: string | null
  uptimePct: number
  lastChecked: string
  lastError: string | null
  history: UptimePoint[]
}

export interface AlertSilence {
  id: string
  target: string
  targetLabel: string
  reason: string
  startsAt: string
  endsAt: string
  createdBy: string
}

export interface LogEntry {
  id: string
  ts: string
  serverId: string
  serverName: string
  service: string
  level: 'info' | 'warn' | 'error'
  message: string
}

export interface LogPattern {
  pattern: string
  count: number
  level: 'info' | 'warn' | 'error'
  services: string[]
  serverIds: string[]
  sampleMessage: string
  sampleServerId: string
  sampleServerName: string
}

export interface LogHistogram {
  buckets: string[]
  info: number[]
  warn: number[]
  error: number[]
  totals?: { info: number; warn: number; error: number; total: number }
}

export interface CapacityForecast {
  metric: 'disk' | 'ram'
  currentPct: number
  slopePerDay: number
  daysUntil95: number | null
  status: 'stable' | 'warning' | 'critical'
  summary: Localized
}

export interface ChartAnnotation {
  at: string
  type: 'incident' | 'job' | 'ai_action' | 'resolved'
  label: string
  detail?: string
}

export type AutomationTriggerType = 'manual' | 'schedule' | 'alert' | 'log'

export interface Automation {
  id: string
  name: string
  description: string
  script: string
  targetServerId: string
  triggerType: AutomationTriggerType
  intervalMin: number
  alertRuleId: string | null
  logPattern: string | null
  webhookToken: string | null
  cooldownMin: number
  retryCount: number
  lastRetryAttempt?: number
  enabled: boolean
  notifyOnRun: boolean
  lastRunAt: string | null
  lastStatus: string | null
  lastJobId: string | null
  runCount: number
  createdAt: string
}
