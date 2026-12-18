import { create } from 'zustand'
import { apiFetch } from '@/api/client'
import { useChatStore, type ChatSession } from './useChatStore'
import {
  aiProviders as initialProviders,
  alertRules as initialAlertRules,
  approvals as initialApprovals,
  auditLog as initialAuditLog,
  incidents as initialIncidents,
  jobs as initialJobs,
  notificationChannels as initialChannels,
  policySettings as initialPolicy,
  recipes as initialRecipes,
  reports as initialReports,
  servers as initialServers,
} from '@/api/mock/data'
import { evaluatePolicy } from '@/lib/format'
import type {
  AIProvider,
  AlertRule,
  AlertSilence,
  AlertState,
  Approval,
  ApprovalRule,
  AuditEntry,
  Automation,
  AutonomyMode,
  CapacityForecast,
  ChartAnnotation,
  ContainerInfo,
  DashboardSummary,
  Env,
  Incident,
  Job,
  Localized,
  LogEntry,
  LogHistogram,
  LogPattern,
  MetricKey,
  NotificationChannel,
  PolicyDecision,
  PolicySettings,
  ProcessInfo,
  Recipe,
  Report,
  RiskLevel,
  SeriesPoint,
  Server,
  ServerProvider,
  TimeRange,
  UptimeMonitor,
} from '@/types'

interface ActionOutcome {
  decision: PolicyDecision
  reason: Localized
  jobId?: string
  approvalId?: string
}

interface DataState {
  servers: Server[]
  fleetCpuSeries: Record<string, SeriesPoint[]>
  incidents: Incident[]
  approvals: Approval[]
  jobs: Job[]
  recipes: Recipe[]
  reports: Report[]
  alertRules: AlertRule[]
  alertStates: AlertState[]
  alertSilences: AlertSilence[]
  automations: Automation[]
  uptimeMonitors: UptimeMonitor[]
  forecasts: Record<string, CapacityForecast[]>
  auditLog: AuditEntry[]
  aiProviders: AIProvider[]
  notificationChannels: NotificationChannel[]
  policy: PolicySettings
  backendConnected: boolean

  bootstrap: () => Promise<void>
  tickMetrics: () => void
  getSummary: () => DashboardSummary
  getMetricSeries: (serverId: string, metric: MetricKey, range: TimeRange) => SeriesPoint[]
  getServerProcesses: (serverId: string) => ProcessInfo[]
  getServerLogs: (serverId: string) => string[]

  appendAudit: (entry: Omit<AuditEntry, 'id' | 'at'>) => void
  enrollMockServer: (name: string, env: Env, provider: ServerProvider) => Server
  deleteServer: (serverId: string) => Promise<void>
  setServerModeOverride: (serverId: string, mode: AutonomyMode | null) => void

  triggerServiceAction: (
    serverId: string,
    service: string,
    action: 'restart' | 'reload' | 'stop',
    triggeredBy?: 'ai' | 'admin',
  ) => Promise<ActionOutcome>

  runRecipe: (
    recipeId: string,
    serverId: string,
    params: Record<string, string | number | boolean>,
    triggeredBy?: 'ai' | 'admin',
  ) => Promise<ActionOutcome>

  createApproval: (opts: {
    serverId: string
    incidentId?: string | null
    tool: string
    params: Record<string, string | number | boolean>
    risk: RiskLevel
    reason: Localized
    plan: Localized[]
    preview: string
    rollback: string | null
  }) => Approval

  approveRequest: (approvalId: string) => Job | null
  rejectRequest: (approvalId: string) => void

  simulateIncident: (serverId?: string) => Promise<Incident>
  resolveIncident: (id: string) => void
  ignoreIncident: (id: string) => void

  generateReport: (type: 'daily' | 'weekly') => Promise<Report>
  deleteReport: (reportId: string) => Promise<void>
  sendReportTelegram: (reportId: string) => Promise<{ ok: boolean; detail: string }>
  sendReportAllChannels: (reportId: string) => Promise<{ ok: boolean; results: Record<string, { ok: boolean; detail: string }> }>
  triggerContainerAction: (serverId: string, container: string, action: 'start' | 'restart' | 'stop') => Promise<ActionOutcome>
  runQuickCommand: (serverId: string, command: string) => Promise<ActionOutcome>

  toggleAlertRule: (id: string) => void
  toggleAlertRuleAI: (id: string) => void
  upsertAlertRule: (rule: Omit<AlertRule, 'id'> & { id?: string }) => void
  deleteAlertRule: (id: string) => void

  addAIProvider: (p: Omit<AIProvider, 'id' | 'tokensToday' | 'costTodayUsd' | 'status'> & { apiKey?: string }) => void
  updateAIProvider: (id: string, patch: Partial<AIProvider> & { apiKey?: string }) => void
  deleteAIProvider: (id: string) => void
  setDefaultAIProvider: (id: string) => void
  testAIProvider: (id: string) => Promise<{ ok: boolean; latencyMs: number; supportsTools: boolean }>
  fetchProviderModels: (opts: { baseUrl: string; apiKey?: string; providerId?: string }) => Promise<string[]>

  updateNotificationChannel: (id: string, patch: Partial<NotificationChannel>) => void
  testTelegram: () => Promise<{ ok: boolean; detail: string }>
  testNotificationChannel: (channelId: string) => Promise<{ ok: boolean; detail: string }>

  setGlobalMode: (mode: AutonomyMode) => void
  setEnvMode: (env: Env, mode: AutonomyMode | null) => void
  setSupervisedRule: (risk: RiskLevel, rule: ApprovalRule) => void
  toggleKillSwitch: (next?: boolean) => void
  updatePolicyLimits: (patch: Partial<PolicySettings>) => void

  fetchServerTelemetry: (serverId: string, range: TimeRange) => Promise<{
    seriesMap?: Record<string, SeriesPoint[]>
    processes: ProcessInfo[]
    containers?: ContainerInfo[]
    logs: string[]
    annotations?: ChartAnnotation[]
    forecast?: CapacityForecast[]
  }>

  addUptimeMonitor: (body: { name: string; type: 'http' | 'tcp'; target: string; intervalSec: number }) => Promise<UptimeMonitor | null>
  checkUptimeMonitor: (id: string) => Promise<UptimeMonitor | null>
  checkAllUptimeMonitors: () => Promise<void>
  deleteUptimeMonitor: (id: string) => Promise<void>

  createSilence: (body: { target: string; targetLabel: string; reason: string; durationMin: number }) => Promise<AlertSilence | null>
  deleteSilence: (id: string) => Promise<void>

  fetchLogs: (filters: { serverId?: string; level?: string; service?: string; q?: string; range?: string; limit?: number }) => Promise<{
    entries: LogEntry[]
    histogram: LogHistogram
    patterns: LogPattern[]
    services: string[]
  }>

  createAutomation: (body: {
    name: string
    description: string
    script: string
    targetServerId: string
    triggerType: 'manual' | 'schedule' | 'alert' | 'log'
    intervalMin: number
    alertRuleId: string | null
    logPattern?: string | null
    cooldownMin: number
    retryCount?: number
    enabled: boolean
    notifyOnRun: boolean
  }) => Promise<Automation>
  updateAutomation: (id: string, patch: Partial<Automation>) => Promise<void>
  deleteAutomation: (id: string) => Promise<void>
  runAutomation: (id: string, serverId?: string) => Promise<{
    ok: boolean
    decision: PolicyDecision
    reason?: Localized | null
    jobs: string[]
    status?: string | null
  }>
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(v * 10) / 10))
}

function hashSeed(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

function streamJobLines(
  jobId: string,
  lines: string[],
  onComplete: () => void,
  set: (fn: (s: DataState) => Partial<DataState>) => void,
) {
  lines.forEach((line, idx) => {
    setTimeout(() => {
      const isLast = idx === lines.length - 1
      set((s) => ({
        jobs: s.jobs.map((j) =>
          j.id === jobId
            ? {
                ...j,
                log: [...j.log, line],
                status: isLast ? 'success' : 'running',
                finishedAt: isLast ? new Date().toISOString() : null,
              }
            : j,
        ),
      }))
      if (isLast) onComplete()
    }, (idx + 1) * 420)
  })
}

export const useDataStore = create<DataState>((set, get) => ({
  servers: initialServers,
  fleetCpuSeries: {},
  incidents: initialIncidents,
  approvals: initialApprovals,
  jobs: initialJobs,
  recipes: initialRecipes,
  reports: initialReports,
  alertRules: initialAlertRules,
  alertStates: [],
  alertSilences: [],
  automations: [],
  uptimeMonitors: [],
  forecasts: {},
  auditLog: initialAuditLog,
  aiProviders: initialProviders,
  notificationChannels: initialChannels,
  policy: initialPolicy,
  backendConnected: false,

  bootstrap: async () => {
    try {
      const data = await apiFetch<{
        servers: Server[]
        fleetCpuSeries?: Record<string, SeriesPoint[]>
        incidents: Incident[]
        approvals: Approval[]
        jobs: Job[]
        recipes: Recipe[]
        reports: Report[]
        alertRules: AlertRule[]
        alertStates?: AlertState[]
        alertSilences?: AlertSilence[]
        automations?: Automation[]
        uptimeMonitors?: UptimeMonitor[]
        forecasts?: Record<string, CapacityForecast[]>
        auditLog: AuditEntry[]
        aiProviders: AIProvider[]
        notificationChannels: NotificationChannel[]
        policy: PolicySettings | null
        chatSessions?: ChatSession[]
      }>('/api/bootstrap')
      set({
        servers: data.servers,
        fleetCpuSeries: data.fleetCpuSeries ?? {},
        incidents: data.incidents,
        approvals: data.approvals,
        jobs: data.jobs,
        recipes: data.recipes,
        reports: data.reports,
        alertRules: data.alertRules,
        alertStates: data.alertStates ?? [],
        alertSilences: data.alertSilences ?? [],
        automations: data.automations ?? [],
        uptimeMonitors: data.uptimeMonitors ?? [],
        forecasts: data.forecasts ?? {},
        auditLog: data.auditLog,
        aiProviders: data.aiProviders,
        notificationChannels: data.notificationChannels,
        policy: data.policy ?? get().policy,
        backendConnected: true,
      })
      if (data.chatSessions) {
        useChatStore.getState().hydrateSessions(data.chatSessions)
      }
    } catch {
      set({ backendConnected: false })
    }
  },

  appendAudit: (entry) => {
    const id = `AU-${Math.floor(9040 + Math.random() * 900)}`
    const full: AuditEntry = { ...entry, id, at: new Date().toISOString() }
    set((s) => ({ auditLog: [full, ...s.auditLog] }))
  },

  tickMetrics: () => {
    if (get().backendConnected) {
      void apiFetch<Server[]>('/api/servers/tick', { method: 'POST' })
        .then((servers) => set({ servers }))
        .catch(() => {})
      return
    }
    set((s) => ({
      servers: s.servers.map((srv) => {
        if (srv.status === 'offline') return srv
        const jitter = (amp: number) => (Math.random() - 0.5) * amp
        const isCritical = srv.status === 'critical'
        const cpuMin = isCritical ? 90 : 4
        const cpuMax = isCritical ? 99 : 78
        const nextCpu = Math.round(clamp(srv.metrics.cpu + jitter(4.5), cpuMin, cpuMax))
        const nextRam = Math.round(clamp(srv.metrics.ram + jitter(1.8), 15, isCritical ? 97 : 90))
        return {
          ...srv,
          uptimeSec: srv.uptimeSec + 5,
          lastSeen: new Date().toISOString(),
          metrics: {
            ...srv.metrics,
            cpu: nextCpu,
            ram: nextRam,
            load1: clamp(srv.metrics.load1 + jitter(0.18), 0.05, 8.5),
            netIn: clamp(srv.metrics.netIn + jitter(1.4), 0.1, 80),
            netOut: clamp(srv.metrics.netOut + jitter(2.1), 0.1, 120),
          },
        }
      }),
    }))
  },

  getSummary: () => {
    const { servers, incidents, approvals, auditLog } = get()
    const onlineSrvs = servers.filter((s) => s.status !== 'offline')
    const avgCpu =
      onlineSrvs.length > 0
        ? Math.round(onlineSrvs.reduce((acc, s) => acc + s.metrics.cpu, 0) / onlineSrvs.length)
        : 0
    const avgRam =
      onlineSrvs.length > 0
        ? Math.round(onlineSrvs.reduce((acc, s) => acc + s.metrics.ram, 0) / onlineSrvs.length)
        : 0

    return {
      servers: {
        total: servers.length,
        online: servers.filter((s) => s.status === 'online').length,
        warning: servers.filter((s) => s.status === 'warning').length,
        critical: servers.filter((s) => s.status === 'critical').length,
        offline: servers.filter((s) => s.status === 'offline').length,
      },
      openIncidents: incidents.filter((i) => !['resolved', 'ignored'].includes(i.status)).length,
      pendingApprovals: approvals.filter((a) => a.status === 'pending').length,
      aiActionsToday: auditLog.filter((a) => a.actor === 'ai').length,
      avgCpu,
      avgRam,
    }
  },

  getMetricSeries: (serverId, metric, range) => {
    const srv = get().servers.find((s) => s.id === serverId)
    if (!srv) return []
    const current = srv.metrics[metric]
    const counts: Record<TimeRange, number> = { '5m': 20, '15m': 30, '1h': 30, '6h': 36, '24h': 48, '7d': 56 }
    const stepMs: Record<TimeRange, number> = {
      '5m': 15_000,
      '15m': 30_000,
      '1h': 2 * 60_000,
      '6h': 10 * 60_000,
      '24h': 30 * 60_000,
      '7d': 3 * 3600_000,
    }
    const n = counts[range]
    const step = stepMs[range]
    const end = Date.now()
    const seed = hashSeed(`${serverId}:${metric}:${range}`)
    const pts: SeriesPoint[] = []

    for (let i = 0; i < n; i++) {
      const t = end - (n - 1 - i) * step
      if (srv.status === 'offline') {
        pts.push([t, metric === 'disk' ? current : 0])
        continue
      }
      const progress = i / (n - 1)
      const wave =
        Math.sin((i + seed) * 0.45) * 6 +
        Math.cos((i + seed) * 0.22) * 3.5

      let base = current
      if (srv.id === 'srv-03' && (metric === 'cpu' || metric === 'ram')) {
        // Show clear spike buildup in last 40% of range
        base = progress < 0.55 ? 36 + wave * 0.8 : 40 + ((progress - 0.55) / 0.45) * (current - 40)
      } else if (srv.id === 'srv-02' && metric === 'ram') {
        // Gradual upward trend
        base = current - (1 - progress) * 8 + wave * 0.3
      } else if (metric === 'disk') {
        base = current - (1 - progress) * 0.8
      } else {
        base = current + wave * (metric === 'load1' ? 0.08 : 1)
      }

      const val = i === n - 1 ? current : clamp(base, 0, metric === 'netIn' || metric === 'netOut' ? 150 : metric === 'load1' ? 10 : 100)
      pts.push([t, Number(val.toFixed(metric === 'load1' ? 2 : 1))])
    }
    return pts
  },

  getServerProcesses: (serverId) => {
    const srv = get().servers.find((s) => s.id === serverId)
    if (!srv || srv.status === 'offline') return []
    if (srv.id === 'srv-03') {
      return [
        { pid: 4821, user: 'www-data', cpu: 39.4, mem: 18.2, command: 'php-fpm: pool www (/var/www/cbt/submit.php)' },
        { pid: 4822, user: 'www-data', cpu: 28.1, mem: 16.8, command: 'php-fpm: pool www (/var/www/cbt/submit.php)' },
        { pid: 1205, user: 'mysql', cpu: 19.6, mem: 38.4, command: '/usr/sbin/mariadbd --basedir=/usr' },
        { pid: 4830, user: 'www-data', cpu: 8.2, mem: 9.1, command: '/usr/sbin/apache2 -k start' },
        { pid: 912, user: 'root', cpu: 0.4, mem: 0.8, command: '/usr/local/bin/hyperview-agent --config /etc/hyperview/agent.yaml' },
      ]
    }
    if (srv.id === 'srv-02') {
      return [
        { pid: 1104, user: 'mysql', cpu: 34.2, mem: 72.1, command: '/usr/sbin/mysqld --innodb-buffer-pool-size=11G' },
        { pid: 902, user: 'root', cpu: 2.1, mem: 1.4, command: '/usr/local/bin/hyperview-agent' },
        { pid: 641, user: 'systemd+', cpu: 0.3, mem: 0.9, command: '/lib/systemd/systemd-journald' },
      ]
    }
    return [
      { pid: 2140, user: 'www-data', cpu: Number((srv.metrics.cpu * 0.45).toFixed(1)), mem: 14.2, command: `${srv.services[0]?.name ?? 'app'}: worker process` },
      { pid: 1408, user: 'root', cpu: Number((srv.metrics.cpu * 0.2).toFixed(1)), mem: 8.6, command: '/usr/bin/dockerd -H fd://' },
      { pid: 882, user: 'root', cpu: 0.4, mem: 1.1, command: '/usr/local/bin/hyperview-agent --config /etc/hyperview/agent.yaml' },
      { pid: 512, user: 'root', cpu: 0.2, mem: 0.6, command: 'sshd: /usr/sbin/sshd -D' },
    ]
  },

  getServerLogs: (serverId) => {
    const srv = get().servers.find((s) => s.id === serverId)
    if (!srv) return []
    if (srv.status === 'offline') {
      return ['[hyperview] Agent unreachable — last heartbeat received >3 hours ago.']
    }
    if (srv.id === 'srv-03') {
      return [
        'Dec 11 00:12:14 cbt-server php-fpm[4821]: [WARNING] [pool www] server reached pm.max_children setting (50), consider raising it',
        'Dec 11 00:12:19 cbt-server php-fpm[4821]: [WARNING] script execution duration exceeded 30s in /var/www/cbt/submit.php',
        'Dec 11 00:12:25 cbt-server mariadbd[1205]: [Warning] Aborted connection 9412 to db: "cbt" user: "cbt_app" (Got timeout reading communication packets)',
        'Dec 11 00:13:02 cbt-server apache2[4830]: [proxy_fcgi:error] AH01067: Failed to read FastCGI header',
        'Dec 11 00:13:40 cbt-server hyperview-agent[912]: telemetry pushed cpu=97.0% ram=93.0% swap=52.0%',
      ]
    }
    return [
      `Dec 11 00:15:01 ${srv.name} systemd[1]: Started hyperview-agent telemetry heartbeat.`,
      `Dec 11 00:16:12 ${srv.name} hyperview-agent[882]: metrics pushed cpu=${srv.metrics.cpu}% ram=${srv.metrics.ram}% disk=${srv.metrics.disk}%`,
      `Dec 11 00:17:04 ${srv.name} sshd[512]: Accepted publickey for admin from 192.168.1.10 port 54122`,
      `Dec 11 00:18:30 ${srv.name} kernel: [UFW AUDIT] ALLOW IN=eth0 OUT= SRC=192.168.1.10`,
    ]
  },

  enrollMockServer: (name, env, provider) => {
    if (get().backendConnected) {
      void apiFetch<Server>('/api/servers/enroll', {
        method: 'POST',
        body: JSON.stringify({ name, env, provider }),
      }).then(() => get().bootstrap())
    }
    const id = `srv-${Math.floor(10 + Math.random() * 89)}`
    const newSrv: Server = {
      id,
      name,
      hostname: `${name}.local`,
      ip: provider === 'virtualbox' ? `192.168.56.${Math.floor(105 + Math.random() * 80)}` : `192.168.1.${Math.floor(40 + Math.random() * 80)}`,
      os: 'Ubuntu 24.04 LTS',
      provider,
      env,
      status: 'online',
      location: provider === 'virtualbox' ? 'Laptop · VirtualBox' : provider === 'proxmox' ? 'Home Lab · Proxmox' : 'Remote VPS',
      agentVersion: '0.1.0',
      uptimeSec: 180,
      cpuCores: 2,
      ramTotalGb: 4,
      diskTotalGb: 40,
      metrics: { cpu: 11, ram: 34, disk: 21, swap: 0, load1: 0.18, netIn: 0.7, netOut: 0.5 },
      tags: ['new', env],
      lastSeen: new Date().toISOString(),
      modeOverride: null,
      services: [
        { name: 'ssh', status: 'running', port: 22 },
        { name: 'hyperview-agent', status: 'running' },
      ],
    }
    set((s) => ({ servers: [newSrv, ...s.servers] }))
    get().appendAudit({
      actor: 'admin',
      actorName: 'admin',
      action: 'agent.enroll',
      target: name,
      decision: null,
      detail: { id: `Agent baru ${name} (${provider}) berhasil didaftarkan`, en: `New agent ${name} (${provider}) enrolled` },
      ip: newSrv.ip,
    })
    return newSrv
  },

  deleteServer: async (serverId) => {
    if (get().backendConnected) {
      await apiFetch(`/api/servers/${serverId}`, { method: 'DELETE' })
      await get().bootstrap()
    } else {
      set((s) => ({ servers: s.servers.filter((srv) => srv.id !== serverId) }))
    }
  },

  setServerModeOverride: (serverId, mode) => {
    const srv = get().servers.find((s) => s.id === serverId)
    if (!srv) return
    if (get().backendConnected) {
      void apiFetch(`/api/servers/${serverId}/mode`, {
        method: 'PATCH',
        body: JSON.stringify({ mode }),
      }).then(() => get().bootstrap())
    }
    set((s) => ({
      servers: s.servers.map((item) => (item.id === serverId ? { ...item, modeOverride: mode } : item)),
    }))
    get().appendAudit({
      actor: 'admin',
      actorName: 'admin',
      action: 'policy.server_override',
      target: srv.name,
      decision: null,
      detail: {
        id: `Override mode server ${srv.name} diubah ke ${mode ?? 'Inherit'}`,
        en: `Server ${srv.name} mode override set to ${mode ?? 'Inherit'}`,
      },
      ip: '192.168.1.10',
    })
  },

  triggerServiceAction: async (serverId, service, action, triggeredBy = 'admin') => {
    if (get().backendConnected) {
      const outcome = await apiFetch<ActionOutcome>(`/api/servers/${serverId}/service`, {
        method: 'POST',
        body: JSON.stringify({ service, action, triggeredBy }),
      })
      await get().bootstrap()
      return outcome
    }
    const srv = get().servers.find((s) => s.id === serverId)
    if (!srv) {
      return {
        decision: 'DENY',
        reason: { id: 'Server tidak ditemukan.', en: 'Server not found.' },
      }
    }
    const risk: RiskLevel = action === 'stop' ? 'high' : 'low'
    const cmd = `systemctl ${action} ${service}`
    const res = evaluatePolicy({ server: srv, risk, command: cmd, policy: get().policy })

    get().appendAudit({
      actor: triggeredBy,
      actorName: triggeredBy === 'ai' ? 'HyperView AI' : 'admin',
      action: `service.${action}`,
      target: `${srv.name}:${service}`,
      decision: res.decision,
      detail: res.reason,
      ip: triggeredBy === 'admin' ? '192.168.1.10' : null,
    })

    if (res.decision === 'DENY') {
      return { decision: 'DENY', reason: res.reason }
    }

    if (res.decision === 'REQUIRE_APPROVAL' && triggeredBy === 'ai') {
      const apr = get().createApproval({
        serverId,
        tool: `${action}_service`,
        params: { service },
        risk,
        reason: {
          id: `AI meminta ${action} layanan ${service} di ${srv.name}.`,
          en: `AI requested to ${action} service ${service} on ${srv.name}.`,
        },
        plan: [
          { id: `Periksa status ${service}`, en: `Check ${service} status` },
          { id: `Jalankan ${cmd}`, en: `Run ${cmd}` },
          { id: `Verifikasi layanan aktif kembali`, en: `Verify service health` },
        ],
        preview: cmd,
        rollback: action === 'stop' ? `systemctl start ${service}` : null,
      })
      return { decision: 'REQUIRE_APPROVAL', reason: res.reason, approvalId: apr.id }
    }

    // Execute right away (either ALLOW or admin direct click)
    const jobId = `JOB-${Math.floor(5020 + Math.random() * 900)}`
    const newJob: Job = {
      id: jobId,
      serverId,
      title: { id: `${action.toUpperCase()} ${service}`, en: `${action.toUpperCase()} ${service}` },
      kind: 'action',
      tool: `${action}_service`,
      status: 'running',
      triggeredBy,
      approvalId: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      log: [`[policy] mode=${res.effectiveMode} decision=${res.decision}`],
    }
    set((s) => ({ jobs: [newJob, ...s.jobs] }))

    const nextSvcStatus = action === 'stop' ? 'stopped' : 'running'
    streamJobLines(
      jobId,
      [
        `$ ${cmd}`,
        `[agent] executing signed command on ${srv.name}...`,
        `[verify] ${service} is ${nextSvcStatus}`,
        `[done] exit code 0`,
      ],
      () => {
        set((s) => ({
          servers: s.servers.map((item) =>
            item.id === serverId
              ? {
                  ...item,
                  services: item.services.map((sv) => (sv.name === service ? { ...sv, status: nextSvcStatus } : sv)),
                }
              : item,
          ),
        }))
      },
      set,
    )

    return { decision: 'ALLOW', reason: res.reason, jobId }
  },

  runRecipe: async (recipeId, serverId, params, triggeredBy = 'admin') => {
    if (get().backendConnected) {
      const outcome = await apiFetch<ActionOutcome>(`/api/recipes/${recipeId}/run`, {
        method: 'POST',
        body: JSON.stringify({ serverId, params, triggeredBy }),
      })
      await get().bootstrap()
      return outcome
    }
    const recipe = get().recipes.find((r) => r.id === recipeId)
    const srv = get().servers.find((s) => s.id === serverId)
    if (!recipe || !srv) {
      return { decision: 'DENY', reason: { id: 'Recipe atau server tidak ditemukan.', en: 'Recipe or server not found.' } }
    }

    const res = evaluatePolicy({
      server: srv,
      risk: recipe.risk,
      command: `recipe:${recipe.name}`,
      policy: get().policy,
    })

    const paramStr = Object.entries(params)
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(', ')

    get().appendAudit({
      actor: triggeredBy,
      actorName: triggeredBy === 'ai' ? 'HyperView AI' : 'admin',
      action: 'recipe.trigger',
      target: `${srv.name}:${recipe.name}`,
      decision: res.decision,
      detail: {
        id: `Recipe ${recipe.name} (${paramStr || 'default'}) → ${res.decision}`,
        en: `Recipe ${recipe.name} (${paramStr || 'default'}) → ${res.decision}`,
      },
      ip: triggeredBy === 'admin' ? '192.168.1.10' : null,
    })

    if (res.decision === 'DENY') {
      return { decision: 'DENY', reason: res.reason }
    }

    if (res.decision === 'REQUIRE_APPROVAL') {
      const apr = get().createApproval({
        serverId,
        tool: 'run_recipe',
        params: { recipe: recipe.name, ...params },
        risk: recipe.risk,
        reason: {
          id: `Menjalankan recipe "${recipe.name}" di ${srv.name} (${srv.env}).`,
          en: `Run recipe "${recipe.name}" on ${srv.name} (${srv.env}).`,
        },
        plan: [
          recipe.steps.check,
          recipe.steps.apply,
          recipe.steps.verify,
        ],
        preview: `hyperview-recipe run ${recipe.name} --target ${srv.name} ${Object.entries(params).map(([k, v]) => `--${k}=${v}`).join(' ')}`,
        rollback: `hyperview-recipe rollback ${recipe.name} --target ${srv.name}`,
      })
      return { decision: 'REQUIRE_APPROVAL', reason: res.reason, approvalId: apr.id }
    }

    const jobId = `JOB-${Math.floor(5020 + Math.random() * 900)}`
    const newJob: Job = {
      id: jobId,
      serverId,
      title: { id: `Recipe: ${recipe.name}`, en: `Recipe: ${recipe.name}` },
      kind: 'recipe',
      tool: 'run_recipe',
      status: 'running',
      triggeredBy,
      approvalId: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      log: [`[recipe] ${recipe.name} v${recipe.version} params={${paramStr}}`],
    }
    set((s) => ({ jobs: [newJob, ...s.jobs] }))

    streamJobLines(
      jobId,
      [
        `[check] verifying ${srv.os} compatibility and prerequisites... OK`,
        `[apply] applying ${recipe.name} configuration...`,
        `[apply] enabling systemd services and testing config...`,
        `[verify] health check passed!`,
        `[done] recipe ${recipe.name} finished with exit code 0`,
      ],
      () => {
        // Add tag if missing
        set((s) => ({
          servers: s.servers.map((item) =>
            item.id === serverId && !item.tags.includes(recipe.name)
              ? { ...item, tags: [...item.tags, recipe.name] }
              : item,
          ),
        }))
      },
      set,
    )

    return { decision: 'ALLOW', reason: res.reason, jobId }
  },

  createApproval: (opts) => {
    const id = `APR-${Math.floor(310 + Math.random() * 600)}`
    const apr: Approval = {
      id,
      serverId: opts.serverId,
      incidentId: opts.incidentId ?? null,
      tool: opts.tool,
      params: opts.params,
      risk: opts.risk,
      reason: opts.reason,
      plan: opts.plan,
      preview: opts.preview,
      rollback: opts.rollback,
      requestedAt: new Date().toISOString(),
      requestedBy: 'ai',
      status: 'pending',
      decidedAt: null,
    }
    set((s) => ({ approvals: [apr, ...s.approvals] }))
    return apr
  },

  approveRequest: (approvalId) => {
    const apr = get().approvals.find((a) => a.id === approvalId)
    if (!apr || apr.status !== 'pending') return null
    if (get().backendConnected) {
      void apiFetch(`/api/approvals/${approvalId}/approve`, { method: 'POST' }).then(() =>
        get().bootstrap(),
      )
    }

    const srv = get().servers.find((s) => s.id === apr.serverId)
    const nowIso = new Date().toISOString()

    set((s) => ({
      approvals: s.approvals.map((a) =>
        a.id === approvalId ? { ...a, status: 'approved', decidedAt: nowIso } : a,
      ),
    }))

    get().appendAudit({
      actor: 'admin',
      actorName: 'admin',
      action: 'approval.approve',
      target: srv?.name ?? apr.serverId,
      decision: 'ALLOW',
      detail: {
        id: `${apr.id} (${apr.tool}) disetujui admin`,
        en: `${apr.id} (${apr.tool}) approved by admin`,
      },
      ip: '192.168.1.10',
    })

    const jobId = `JOB-${Math.floor(5030 + Math.random() * 900)}`
    const newJob: Job = {
      id: jobId,
      serverId: apr.serverId,
      title: { id: `${apr.tool} (${apr.id})`, en: `${apr.tool} (${apr.id})` },
      kind: apr.tool === 'run_recipe' ? 'recipe' : apr.tool === 'run_script' ? 'script' : 'action',
      tool: apr.tool,
      status: 'running',
      triggeredBy: 'ai',
      approvalId: apr.id,
      startedAt: nowIso,
      finishedAt: null,
      log: [`[approval] ${apr.id} approved by admin`, `[agent] verifying Ed25519 command signature... OK`],
    }
    set((s) => ({ jobs: [newJob, ...s.jobs] }))

    streamJobLines(
      jobId,
      [
        `$ ${apr.preview.split('\n')[0]}`,
        `[agent] executing on ${srv?.name ?? apr.serverId}...`,
        `[verify] post-action telemetry check passed`,
        `[done] exit code 0`,
      ],
      () => {
        // If this was cbt-server remediation, heal the server & incident!
        if (apr.serverId === 'srv-03') {
          set((s) => ({
            servers: s.servers.map((item) =>
              item.id === 'srv-03'
                ? {
                    ...item,
                    status: 'online',
                    metrics: { ...item.metrics, cpu: 29, ram: 56, swap: 12, load1: 1.05 },
                  }
                : item,
            ),
            incidents: s.incidents.map((inc) =>
              inc.id === 'INC-1042'
                ? {
                    ...inc,
                    status: 'resolved',
                    resolvedAt: new Date().toISOString(),
                    timeline: [
                      ...inc.timeline,
                      {
                        at: new Date().toISOString(),
                        type: 'resolved',
                        message: {
                          id: `Admin menyetujui ${apr.id}. CPU turun ke 29%, insiden selesai.`,
                          en: `Admin approved ${apr.id}. CPU dropped to 29%, incident resolved.`,
                        },
                      },
                    ],
                  }
                : inc,
            ),
          }))
        } else if (apr.incidentId) {
          set((s) => ({
            incidents: s.incidents.map((inc) =>
              inc.id === apr.incidentId
                ? {
                    ...inc,
                    status: 'resolved',
                    resolvedAt: new Date().toISOString(),
                    timeline: [
                      ...inc.timeline,
                      {
                        at: new Date().toISOString(),
                        type: 'resolved',
                        message: {
                          id: `Tindakan ${apr.id} selesai dijalankan. Insiden ditutup.`,
                          en: `Action ${apr.id} completed. Incident closed.`,
                        },
                      },
                    ],
                  }
                : inc,
            ),
          }))
        }
      },
      set,
    )

    return newJob
  },

  rejectRequest: (approvalId) => {
    const apr = get().approvals.find((a) => a.id === approvalId)
    if (!apr || apr.status !== 'pending') return
    if (get().backendConnected) {
      void apiFetch(`/api/approvals/${approvalId}/reject`, { method: 'POST' }).then(() =>
        get().bootstrap(),
      )
    }
    const srv = get().servers.find((s) => s.id === apr.serverId)
    set((s) => ({
      approvals: s.approvals.map((a) =>
        a.id === approvalId ? { ...a, status: 'rejected', decidedAt: new Date().toISOString() } : a,
      ),
    }))
    get().appendAudit({
      actor: 'admin',
      actorName: 'admin',
      action: 'approval.reject',
      target: srv?.name ?? apr.serverId,
      decision: 'DENY',
      detail: { id: `${apr.id} (${apr.tool}) ditolak admin`, en: `${apr.id} (${apr.tool}) rejected by admin` },
      ip: '192.168.1.10',
    })
  },

  simulateIncident: async (serverId) => {
    if (get().backendConnected) {
      const inc = await apiFetch<Incident>('/api/incidents/simulate', {
        method: 'POST',
        body: JSON.stringify({ serverId: serverId ?? null }),
      })
      await get().bootstrap()
      return inc
    }
    const online = get().servers.filter((s) => s.status === 'online')
    const target =
      (serverId ? get().servers.find((s) => s.id === serverId) : undefined) ??
      online[0] ??
      get().servers[0]

    const incId = `INC-${Math.floor(1045 + Math.random() * 900)}`
    const nowIso = new Date().toISOString()
    const newInc: Incident = {
      id: incId,
      serverId: target.id,
      title: {
        id: `Lonjakan CPU mendadak di ${target.name}`,
        en: `Sudden CPU spike on ${target.name}`,
      },
      severity: 'critical',
      status: 'waiting_approval',
      metric: 'cpu',
      value: 94,
      startedAt: nowIso,
      resolvedAt: null,
      aiSummary: {
        id: `AI mendeteksi beban CPU 94% pada ${target.name}. Worker aplikasi memakai resource berlebih dan perlu restart graceful.`,
        en: `AI detected 94% CPU load on ${target.name}. Application worker is consuming excessive resources and needs a graceful restart.`,
      },
      rootCause: {
        id: 'Lonjakan request serentak / worker hang.',
        en: 'Concurrent request spike / hung worker.',
      },
      timeline: [
        { at: nowIso, type: 'alert', message: { id: 'Alert HighCPU menyala (94%)', en: 'HighCPU alert fired (94%)' } },
        { at: nowIso, type: 'ai', message: { id: 'AI selesai menginvestigasi & menyiapkan usulan mitigasi', en: 'AI finished investigation & prepared mitigation proposal' } },
      ],
    }

    const svcName = target.services[0]?.name ?? 'nginx'
    get().createApproval({
      serverId: target.id,
      incidentId: incId,
      tool: 'restart_service',
      params: { service: svcName },
      risk: 'low',
      reason: {
        id: `Mitigasi insiden ${incId}: restart ${svcName} di ${target.name}.`,
        en: `Mitigate incident ${incId}: restart ${svcName} on ${target.name}.`,
      },
      plan: [
        { id: `Cek proses ${svcName}`, en: `Check ${svcName} processes` },
        { id: `Restart ${svcName}`, en: `Restart ${svcName}` },
        { id: `Verifikasi CPU < 60%`, en: `Verify CPU < 60%` },
      ],
      preview: `systemctl restart ${svcName}`,
      rollback: null,
    })

    set((s) => ({
      servers: s.servers.map((srv) =>
        srv.id === target.id
          ? { ...srv, status: 'warning', metrics: { ...srv.metrics, cpu: 94, load1: 4.9 } }
          : srv,
      ),
      incidents: [newInc, ...s.incidents],
    }))

    get().appendAudit({
      actor: 'system',
      actorName: 'alert-engine',
      action: 'incident.open',
      target: target.name,
      decision: null,
      detail: { id: `${incId} simulasi HighCPU 94%`, en: `${incId} simulated HighCPU 94%` },
      ip: null,
    })

    return newInc
  },

  resolveIncident: (id) => {
    if (get().backendConnected) {
      void apiFetch(`/api/incidents/${id}/resolve`, { method: 'POST' }).then(() => get().bootstrap())
    }
    const nowIso = new Date().toISOString()
    set((s) => ({
      incidents: s.incidents.map((i) =>
        i.id === id
          ? {
              ...i,
              status: 'resolved',
              resolvedAt: nowIso,
              timeline: [
                ...i.timeline,
                { at: nowIso, type: 'resolved', message: { id: 'Ditandai selesai oleh admin', en: 'Marked resolved by admin' } },
              ],
            }
          : i,
      ),
    }))
  },

  ignoreIncident: (id) => {
    if (get().backendConnected) {
      void apiFetch(`/api/incidents/${id}/ignore`, { method: 'POST' }).then(() => get().bootstrap())
    }
    const nowIso = new Date().toISOString()
    set((s) => ({
      incidents: s.incidents.map((i) =>
        i.id === id
          ? {
              ...i,
              status: 'ignored',
              timeline: [
                ...i.timeline,
                { at: nowIso, type: 'note', message: { id: 'Diabaikan oleh admin', en: 'Ignored by admin' } },
              ],
            }
          : i,
      ),
    }))
  },

  generateReport: async (type) => {
    if (get().backendConnected) {
      const rpt = await apiFetch<Report>('/api/reports/generate', {
        method: 'POST',
        body: JSON.stringify({ type }),
      })
      await get().bootstrap()
      return rpt
    }
    const summary = get().getSummary()
    const servers = get().servers
    const openIncs = get().incidents.filter((i) => !['resolved', 'ignored'].includes(i.status))
    const uptimeMonitors = get().uptimeMonitors
    const jobs = get().jobs
    const now = new Date()
    const nowIso = now.toISOString()
    const id = `RPT-${Math.floor(320 + Math.random() * 600)}`
    const labelId = type === 'daily' ? 'Harian' : 'Mingguan'
    const labelEn = type === 'daily' ? 'Daily' : 'Weekly'
    const dateId = now.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
    const dateEn = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

    const srvRowsId =
      servers.length === 0
        ? '_Belum ada server yang terdaftar._'
        : [
            '| Server | Env | Status | CPU | RAM | Disk | Agent |',
            '| --- | --- | --- | ---: | ---: | ---: | --- |',
            ...servers.map((s) => {
              const cpu = s.status === 'offline' ? '—' : `${s.metrics.cpu.toFixed(1)}%`
              const ram = s.status === 'offline' ? '—' : `${s.metrics.ram.toFixed(1)}%`
              const st = s.status === 'critical' ? 'Kritis' : s.status.charAt(0).toUpperCase() + s.status.slice(1)
              return `| **${s.name}** | \`${s.env}\` | ${st} | ${cpu} | ${ram} | ${s.metrics.disk.toFixed(1)}% | \`${s.agentVersion}\` |`
            }),
          ].join('\n')

    const srvRowsEn =
      servers.length === 0
        ? '_No servers registered yet._'
        : [
            '| Server | Env | Status | CPU | RAM | Disk | Agent |',
            '| --- | --- | --- | ---: | ---: | ---: | --- |',
            ...servers.map((s) => {
              const cpu = s.status === 'offline' ? '—' : `${s.metrics.cpu.toFixed(1)}%`
              const ram = s.status === 'offline' ? '—' : `${s.metrics.ram.toFixed(1)}%`
              const st = s.status.charAt(0).toUpperCase() + s.status.slice(1)
              return `| **${s.name}** | \`${s.env}\` | ${st} | ${cpu} | ${ram} | ${s.metrics.disk.toFixed(1)}% | \`${s.agentVersion}\` |`
            }),
          ].join('\n')

    const jobsOk = jobs.filter((j) => j.status === 'success').length
    const jobsFail = jobs.filter((j) => j.status === 'failed').length
    const upCount = uptimeMonitors.filter((u) => u.status === 'up').length

    const rpt: Report = {
      id,
      type,
      title: {
        id: `Laporan ${labelId} — ${dateId}`,
        en: `${labelEn} Report — ${dateEn}`,
      },
      periodStart: new Date(Date.now() - (type === 'daily' ? 86400_000 : 7 * 86400_000)).toISOString(),
      periodEnd: nowIso,
      createdAt: nowIso,
      summary: {
        id: `${summary.servers.online}/${summary.servers.total} server aktif, ${summary.openIncidents} insiden berjalan, rata-rata CPU ${summary.avgCpu}% & RAM ${summary.avgRam}%.`,
        en: `${summary.servers.online}/${summary.servers.total} servers active, ${summary.openIncidents} open incidents, avg CPU ${summary.avgCpu}% & RAM ${summary.avgRam}%.`,
      },
      highlights: [
        { label: { id: 'Server Online', en: 'Online Servers' }, value: `${summary.servers.online}/${summary.servers.total}`, trend: 'flat' },
        { label: { id: 'CPU Rata-rata', en: 'Avg CPU' }, value: `${summary.avgCpu}%`, trend: summary.avgCpu >= 80 ? 'up' : 'flat' },
        { label: { id: 'RAM Rata-rata', en: 'Avg RAM' }, value: `${summary.avgRam}%`, trend: summary.avgRam >= 85 ? 'up' : 'flat' },
        { label: { id: 'Insiden Aktif', en: 'Open Incidents' }, value: `${summary.openIncidents}`, trend: summary.openIncidents > 0 ? 'up' : 'down' },
      ],
      content: {
        id: `## 1. Ringkasan Eksekutif
- **Ketersediaan Server:** ${summary.servers.online} online, ${summary.servers.warning} warning, ${summary.servers.critical} kritis, ${summary.servers.offline} offline (total ${summary.servers.total})
- **Rata-rata Beban:** CPU **${summary.avgCpu}%** · RAM **${summary.avgRam}%**
- **Insiden & Persetujuan:** ${openIncs.length} insiden aktif · ${summary.pendingApprovals} persetujuan menunggu
- **Monitor & Operasional:** ${upCount}/${uptimeMonitors.length} endpoint up · ${jobs.length} job (${jobsOk} sukses, ${jobsFail} gagal)

## 2. Status & Sumber Daya Server
${srvRowsId}

## 3. Rekomendasi Tindakan
1. Tinjau antrean persetujuan AI (${summary.pendingApprovals}) dan insiden aktif (${openIncs.length}) bila ada.
2. Pastikan service \`hyperview-agent\` aktif pada setiap server yang dipantau.`,
        en: `## 1. Executive Summary
- **Server Availability:** ${summary.servers.online} online, ${summary.servers.warning} warning, ${summary.servers.critical} critical, ${summary.servers.offline} offline (total ${summary.servers.total})
- **Average Utilization:** CPU **${summary.avgCpu}%** · RAM **${summary.avgRam}%**
- **Incidents & Approvals:** ${openIncs.length} open incidents · ${summary.pendingApprovals} pending approvals
- **Monitors & Operations:** ${upCount}/${uptimeMonitors.length} endpoints up · ${jobs.length} jobs (${jobsOk} succeeded, ${jobsFail} failed)

## 2. Server Health & Resources
${srvRowsEn}

## 3. Actionable Recommendations
1. Review any pending AI approvals (${summary.pendingApprovals}) and open incidents (${openIncs.length}).
2. Ensure \`hyperview-agent\` remains healthy across all monitored hosts.`,
      },
    }
    set((s) => ({ reports: [rpt, ...s.reports] }))
    return rpt
  },

  deleteReport: async (reportId) => {
    if (get().backendConnected) {
      await apiFetch(`/api/reports/${reportId}`, { method: 'DELETE' })
    }
    set((s) => ({ reports: s.reports.filter((r) => r.id !== reportId) }))
  },

  sendReportTelegram: async (reportId) => {
    if (get().backendConnected) {
      const res = await apiFetch<{ ok: boolean; detail: string }>(
        `/api/reports/${reportId}/send-telegram`,
        { method: 'POST' },
      )
      await get().bootstrap()
      return res
    }
    return { ok: true, detail: 'Demo' }
  },

  sendReportAllChannels: async (reportId) => {
    if (get().backendConnected) {
      const res = await apiFetch<{ ok: boolean; results: Record<string, { ok: boolean; detail: string }> }>(
        `/api/reports/${reportId}/send`,
        { method: 'POST' },
      )
      await get().bootstrap()
      return res
    }
    return { ok: true, results: {} }
  },

  triggerContainerAction: async (serverId, container, action) => {
    const res = await apiFetch<ActionOutcome>(`/api/servers/${serverId}/container`, {
      method: 'POST',
      body: JSON.stringify({ container, action }),
    })
    await get().bootstrap()
    return res
  },

  runQuickCommand: async (serverId, command) => {
    const res = await apiFetch<ActionOutcome>(`/api/servers/${serverId}/command`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    })
    await get().bootstrap()
    return res
  },

  toggleAlertRule: (id) => {
    if (get().backendConnected) {
      void apiFetch(`/api/alerts/${id}/toggle?field=enabled`, { method: 'PATCH' }).then(() =>
        get().bootstrap(),
      )
    }
    set((s) => ({
      alertRules: s.alertRules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
    }))
  },

  toggleAlertRuleAI: (id) => {
    if (get().backendConnected) {
      void apiFetch(`/api/alerts/${id}/toggle?field=aiAutoInvestigate`, { method: 'PATCH' }).then(() =>
        get().bootstrap(),
      )
    }
    set((s) => ({
      alertRules: s.alertRules.map((r) => (r.id === id ? { ...r, aiAutoInvestigate: !r.aiAutoInvestigate } : r)),
    }))
  },

  upsertAlertRule: (rule) => {
    if (get().backendConnected && !rule.id) {
      void apiFetch('/api/alerts', {
        method: 'POST',
        body: JSON.stringify(rule),
      }).then(() => get().bootstrap())
    }
    set((s) => {
      if (rule.id) {
        return {
          alertRules: s.alertRules.map((r) => (r.id === rule.id ? { ...r, ...rule } : r)),
        }
      }
      const created: AlertRule = { ...rule, id: `AR-${Math.floor(10 + Math.random() * 90)}` }
      return { alertRules: [created, ...s.alertRules] }
    })
  },

  deleteAlertRule: (id) => {
    if (get().backendConnected) {
      void apiFetch(`/api/alerts/${id}`, { method: 'DELETE' }).then(() => get().bootstrap())
    }
    set((s) => ({ alertRules: s.alertRules.filter((r) => r.id !== id) }))
  },

  addAIProvider: (p) => {
    const id = `prov-${Date.now()}`
    if (get().backendConnected) {
      void apiFetch('/api/providers', {
        method: 'POST',
        body: JSON.stringify({
          name: p.name,
          type: p.type,
          baseUrl: p.baseUrl,
          model: p.model,
          apiKey: p.apiKey ?? '',
          role: p.role,
          isDefault: p.isDefault,
        }),
      }).then(() => get().bootstrap())
    }
    set((s) => {
      const resetDefault = p.isDefault ? s.aiProviders.map((x) => ({ ...x, isDefault: false })) : s.aiProviders
      return {
        aiProviders: [
          ...resetDefault,
          { ...p, id, status: 'untested', tokensToday: 0, costTodayUsd: 0 },
        ],
      }
    })
  },

  updateAIProvider: (id, patch) => {
    if (get().backendConnected) {
      void apiFetch(`/api/providers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: patch.name,
          type: patch.type,
          baseUrl: patch.baseUrl,
          model: patch.model,
          apiKey: patch.apiKey,
          role: patch.role,
          isDefault: patch.isDefault,
        }),
      }).then(() => get().bootstrap())
    }
    const { apiKey, ...rest } = patch
    set((s) => {
      const resetDefault = rest.isDefault ? s.aiProviders.map((x) => ({ ...x, isDefault: false })) : s.aiProviders
      return {
        aiProviders: resetDefault.map((p) =>
          p.id === id
            ? {
                ...p,
                ...rest,
                ...(apiKey?.trim()
                  ? {
                      apiKeyMasked: apiKey.trim().length > 8 ? `${apiKey.trim().slice(0, 5)}...${apiKey.trim().slice(-4)}` : 'sk-...live',
                      hasApiKey: true,
                    }
                  : {}),
              }
            : p,
        ),
      }
    })
  },

  deleteAIProvider: (id) => {
    if (get().backendConnected) {
      void apiFetch(`/api/providers/${id}`, { method: 'DELETE' }).then(() => get().bootstrap())
    }
    set((s) => ({ aiProviders: s.aiProviders.filter((p) => p.id !== id) }))
  },

  setDefaultAIProvider: (id) => {
    if (get().backendConnected) {
      void apiFetch(`/api/providers/${id}/default`, { method: 'POST' }).then(() => get().bootstrap())
    }
    set((s) => ({
      aiProviders: s.aiProviders.map((p) => ({ ...p, isDefault: p.id === id })),
    }))
  },

  fetchProviderModels: async (opts) => {
    if (get().backendConnected) {
      const res = await apiFetch<{ models: string[] }>('/api/providers/fetch-models', {
        method: 'POST',
        body: JSON.stringify(opts),
      })
      return res.models
    }
    return []
  },

  testAIProvider: async (id) => {
    if (get().backendConnected) {
      const res = await apiFetch<{ ok: boolean; latencyMs: number; supportsTools: boolean }>(
        `/api/providers/${id}/test`,
        { method: 'POST' },
      )
      await get().bootstrap()
      return res
    }
    await new Promise((r) => setTimeout(r, 650))
    const latencyMs = Math.floor(180 + Math.random() * 240)
    set((s) => ({
      aiProviders: s.aiProviders.map((p) => (p.id === id ? { ...p, status: 'ok', supportsTools: true } : p)),
    }))
    return { ok: true, latencyMs, supportsTools: true }
  },

  updateNotificationChannel: (id, patch) => {
    set((s) => ({
      notificationChannels: s.notificationChannels.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }))
    if (get().backendConnected) {
      void apiFetch(`/api/notifications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })
    }
  },

  testTelegram: async () => {
    if (get().backendConnected) {
      return apiFetch<{ ok: boolean; detail: string }>('/api/notifications/telegram/test', {
        method: 'POST',
      })
    }
    return { ok: true, detail: 'Demo' }
  },

  testNotificationChannel: async (channelId) => {
    if (get().backendConnected) {
      return apiFetch<{ ok: boolean; detail: string }>(`/api/notifications/${channelId}/test`, {
        method: 'POST',
      })
    }
    return { ok: true, detail: 'Demo' }
  },

  setGlobalMode: (mode) => {
    if (get().backendConnected) {
      void apiFetch('/api/policy', {
        method: 'PATCH',
        body: JSON.stringify({ globalMode: mode }),
      }).then(() => get().bootstrap())
    }
    set((s) => ({ policy: { ...s.policy, globalMode: mode } }))
    get().appendAudit({
      actor: 'admin',
      actorName: 'admin',
      action: 'policy.global_mode',
      target: 'global',
      decision: null,
      detail: { id: `Mode global diubah ke ${mode}`, en: `Global autonomy mode set to ${mode}` },
      ip: '192.168.1.10',
    })
  },

  setEnvMode: (env, mode) => {
    const nextEnvModes = { ...get().policy.envModes, [env]: mode }
    if (get().backendConnected) {
      void apiFetch('/api/policy', {
        method: 'PATCH',
        body: JSON.stringify({ envModes: nextEnvModes }),
      }).then(() => get().bootstrap())
    }
    set((s) => ({
      policy: { ...s.policy, envModes: nextEnvModes },
    }))
    get().appendAudit({
      actor: 'admin',
      actorName: 'admin',
      action: 'policy.env_mode',
      target: `env:${env}`,
      decision: null,
      detail: { id: `Mode env ${env} diubah ke ${mode ?? 'Inherit'}`, en: `Env ${env} mode set to ${mode ?? 'Inherit'}` },
      ip: '192.168.1.10',
    })
  },

  setSupervisedRule: (risk, rule) => {
    const nextMatrix = { ...get().policy.supervisedMatrix, [risk]: rule }
    if (get().backendConnected) {
      void apiFetch('/api/policy', {
        method: 'PATCH',
        body: JSON.stringify({ supervisedMatrix: nextMatrix }),
      }).then(() => get().bootstrap())
    }
    set((s) => ({
      policy: { ...s.policy, supervisedMatrix: nextMatrix },
    }))
  },

  toggleKillSwitch: (next) => {
    const target = next ?? !get().policy.killSwitch
    if (get().backendConnected) {
      void apiFetch('/api/policy', {
        method: 'PATCH',
        body: JSON.stringify({ killSwitch: target }),
      }).then(() => get().bootstrap())
    }
    set((s) => ({ policy: { ...s.policy, killSwitch: target } }))
    get().appendAudit({
      actor: 'admin',
      actorName: 'admin',
      action: 'policy.kill_switch',
      target: 'global',
      decision: target ? 'DENY' : 'ALLOW',
      detail: {
        id: target ? 'Kill Switch AI DIAKTIFKAN' : 'Kill Switch AI dinonaktifkan',
        en: target ? 'AI Kill Switch ACTIVATED' : 'AI Kill Switch disabled',
      },
      ip: '192.168.1.10',
    })
  },

  updatePolicyLimits: (patch) => {
    if (get().backendConnected) {
      void apiFetch('/api/policy', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }).then(() => get().bootstrap())
    }
    set((s) => ({ policy: { ...s.policy, ...patch } }))
  },

  fetchServerTelemetry: async (serverId, range) => {
    return apiFetch<{
      seriesMap?: Record<string, SeriesPoint[]>
      processes: ProcessInfo[]
      containers?: ContainerInfo[]
      logs: string[]
      annotations?: ChartAnnotation[]
      forecast?: CapacityForecast[]
    }>(`/api/servers/${serverId}/telemetry?range=${range}`)
  },

  addUptimeMonitor: async (body) => {
    if (!get().backendConnected) return null
    const created = await apiFetch<UptimeMonitor>('/api/uptime', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    await get().bootstrap()
    return created
  },

  checkUptimeMonitor: async (id) => {
    if (!get().backendConnected) return null
    const updated = await apiFetch<UptimeMonitor>(`/api/uptime/${id}/check`, { method: 'POST' })
    set((s) => ({
      uptimeMonitors: s.uptimeMonitors.map((m) => (m.id === id ? updated : m)),
    }))
    return updated
  },

  checkAllUptimeMonitors: async () => {
    if (!get().backendConnected) return
    const updated = await apiFetch<UptimeMonitor[]>('/api/uptime/check-all', { method: 'POST' })
    set({ uptimeMonitors: updated })
  },

  deleteUptimeMonitor: async (id) => {
    if (get().backendConnected) {
      await apiFetch(`/api/uptime/${id}`, { method: 'DELETE' })
    }
    set((s) => ({ uptimeMonitors: s.uptimeMonitors.filter((m) => m.id !== id) }))
  },

  createSilence: async (body) => {
    if (!get().backendConnected) return null
    const created = await apiFetch<AlertSilence>('/api/silences', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    await get().bootstrap()
    return created
  },

  deleteSilence: async (id) => {
    if (get().backendConnected) {
      await apiFetch(`/api/silences/${id}`, { method: 'DELETE' })
      await get().bootstrap()
    } else {
      set((s) => ({ alertSilences: s.alertSilences.filter((x) => x.id !== id) }))
    }
  },

  fetchLogs: async (filters) => {
    const qs = new URLSearchParams()
    if (filters.serverId) qs.set('serverId', filters.serverId)
    if (filters.level) qs.set('level', filters.level)
    if (filters.service) qs.set('service', filters.service)
    if (filters.q) qs.set('q', filters.q)
    if (filters.range) qs.set('range', filters.range)
    if (filters.limit) qs.set('limit', String(filters.limit))
    return apiFetch<{
      entries: LogEntry[]
      histogram: LogHistogram
      patterns: LogPattern[]
      services: string[]
    }>(`/api/logs?${qs.toString()}`)
  },

  createAutomation: async (body) => {
    const created = await apiFetch<Automation>('/api/automations', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    set((s) => ({ automations: [created, ...s.automations] }))
    return created
  },

  updateAutomation: async (id, patch) => {
    const updated = await apiFetch<Automation>(`/api/automations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
    set((s) => ({
      automations: s.automations.map((a) => (a.id === id ? updated : a)),
    }))
  },

  deleteAutomation: async (id) => {
    if (get().backendConnected) {
      await apiFetch(`/api/automations/${id}`, { method: 'DELETE' })
    }
    set((s) => ({ automations: s.automations.filter((a) => a.id !== id) }))
  },

  runAutomation: async (id, serverId) => {
    const res = await apiFetch<{
      ok: boolean
      decision: PolicyDecision
      reason?: Localized | null
      jobs: string[]
      status?: string | null
    }>(`/api/automations/${id}/run`, {
      method: 'POST',
      body: JSON.stringify(serverId ? { serverId } : {}),
    })
    await get().bootstrap()
    return res
  },
}))
