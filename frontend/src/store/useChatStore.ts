import { create } from 'zustand'
import { apiFetch } from '@/api/client'
import { evaluatePolicy } from '@/lib/format'
import { useAppStore } from './useAppStore'
import { useDataStore } from './useDataStore'
import type { Lang, Localized, PolicyDecision, SeriesPoint } from '@/types'

export interface ChatToolCall {
  id: string
  tool: string
  args: Record<string, unknown>
  status: 'running' | 'done' | 'denied'
  decision: PolicyDecision
  summary: string
}

export interface ChatChart {
  title: Localized
  unit: string
  series: { name: string; color: string; data: SeriesPoint[] }[]
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  toolCalls?: ChatToolCall[]
  chart?: ChatChart
  approvalId?: string
  jobId?: string
  blockedReason?: Localized
  usedProvider?: {
    name: string
    model: string
    live: boolean
    tokenUsage?: { prompt: number; completion: number; total: number; estimated: boolean }
  }
  streaming?: boolean
}

export interface ChatSession {
  id: string
  title: string
  createdAt: string
  targetServerId: string | null // null = all fleet
  messages: ChatMessage[]
}

interface ChatState {
  sessions: ChatSession[]
  activeSessionId: string
  selectedProviderId: string | null
  isGenerating: boolean

  hydrateSessions: (sessions: ChatSession[]) => void
  createSession: (targetServerId?: string | null) => string
  selectSession: (id: string) => void
  deleteSession: (id: string) => void
  setTargetServer: (serverId: string | null) => void
  setSelectedProvider: (providerId: string | null) => void
  sendMessage: (text: string, overrideServerId?: string | null) => Promise<void>
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function findTargetServer(text: string, explicitId: string | null) {
  const { servers } = useDataStore.getState()
  const lower = text.toLowerCase()
  const matched = servers.find(
    (s) => lower.includes(s.name.toLowerCase()) || lower.includes(s.ip.toLowerCase()),
  )
  if (matched) return matched
  if (explicitId) return servers.find((s) => s.id === explicitId) ?? null
  return null
}

function detectRecipeId(text: string): string | null {
  const lower = text.toLowerCase()
  if (lower.includes('lemp')) return 'lemp-stack'
  if (lower.includes('nginx')) return 'nginx'
  if (lower.includes('docker')) return 'docker'
  if (lower.includes('ufw') || lower.includes('firewall')) return 'ufw-basic'
  if (lower.includes('node') || lower.includes('pm2')) return 'nodejs-pm2'
  if (lower.includes('hardening') || lower.includes('fail2ban')) return 'hardening-basic'
  return null
}

function isDangerousPrompt(text: string): boolean {
  return /\b(rm\s+-rf|mkfs|dd\s+of=\/dev|iptables\s+-F|shutdown|poweroff|format\s+disk|hapus\s+root|curl.*\|\s*sh|userdel)\b/i.test(
    text,
  )
}

function isSetupPrompt(text: string): boolean {
  return /\b(setup|install|pasang|deploy|configure|konfigurasi|lemp|nginx|docker|ufw|firewall|nodejs|hardening)\b/i.test(
    text,
  )
}

function isServicePrompt(text: string): boolean {
  return /\b(restart|reload|stop|clear\s*cache|bersihkan\s*cache)\b/i.test(text)
}

function isDiagPrompt(text: string): boolean {
  return /\b(lambat|slow|cpu|ram|memori|memory|kenapa|why|diagnos|cbt|db-prod|masalah|error|spike|tinggi|high|inc-|penuh|full)\b/i.test(
    text,
  )
}

function isReportPrompt(text: string): boolean {
  return /\b(laporan|report|ringkasan|summary|status\s+semua|semua\s+server|fleet|kesehatan)\b/i.test(
    text,
  )
}

const initialSessionId = 'chat-welcome'

export const useChatStore = create<ChatState>((set, get) => ({
  sessions: [
    {
      id: initialSessionId,
      title: 'HyperView Ops #1',
      createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      targetServerId: null,
      messages: [],
    },
  ],
  activeSessionId: initialSessionId,
  selectedProviderId: null,
  isGenerating: false,

  hydrateSessions: (incoming) => {
    if (!incoming || incoming.length === 0) return
    set((s) => {
      if (s.isGenerating) return {}
      const stillExists = incoming.some((x) => x.id === s.activeSessionId)
      return {
        sessions: incoming,
        activeSessionId: stillExists ? s.activeSessionId : incoming[0].id,
      }
    })
  },

  createSession: (targetServerId = null) => {
    const id = `chat-${Date.now()}`
    const num = get().sessions.length + 1
    const next: ChatSession = {
      id,
      title: `HyperView Ops #${num}`,
      createdAt: new Date().toISOString(),
      targetServerId,
      messages: [],
    }
    set((s) => ({
      sessions: [next, ...s.sessions],
      activeSessionId: id,
    }))
    return id
  },

  selectSession: (id) => set({ activeSessionId: id }),

  deleteSession: (id) => {
    if (useDataStore.getState().backendConnected) {
      void apiFetch(`/api/chat/sessions/${id}`, { method: 'DELETE' }).catch(() => {})
    }
    set((s) => {
      const remaining = s.sessions.filter((x) => x.id !== id)
      if (remaining.length === 0) {
        const fresh: ChatSession = {
          id: `chat-${Date.now()}`,
          title: 'HyperView Ops #1',
          createdAt: new Date().toISOString(),
          targetServerId: null,
          messages: [],
        }
        return { sessions: [fresh], activeSessionId: fresh.id }
      }
      const nextActive = s.activeSessionId === id ? remaining[0].id : s.activeSessionId
      return { sessions: remaining, activeSessionId: nextActive }
    })
  },

  setTargetServer: (serverId) =>
    set((s) => ({
      sessions: s.sessions.map((sess) =>
        sess.id === s.activeSessionId ? { ...sess, targetServerId: serverId } : sess,
      ),
    })),

  setSelectedProvider: (providerId) => set({ selectedProviderId: providerId }),

  sendMessage: async (rawText, overrideServerId) => {
    const text = rawText.trim()
    if (!text || get().isGenerating) return

    const lang: Lang = useAppStore.getState().lang
    const sessionId = get().activeSessionId
    const session = get().sessions.find((s) => s.id === sessionId)
    if (!session) return

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    }

    const assistantMsgId = `msg-a-${Date.now() + 1}`
    const placeholderAssistant: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
      toolCalls: [],
      streaming: true,
    }

    // Update session title if first message
    const shortTitle = text.length > 34 ? `${text.slice(0, 34)}...` : text
    set((s) => ({
      isGenerating: true,
      sessions: s.sessions.map((sess) =>
        sess.id === sessionId
          ? {
              ...sess,
              title: sess.messages.length === 0 ? shortTitle : sess.title,
              targetServerId: overrideServerId !== undefined ? overrideServerId : sess.targetServerId,
              messages: [...sess.messages, userMsg, placeholderAssistant],
            }
          : sess,
      ),
    }))

    const updateAssistant = (patch: Partial<ChatMessage>) => {
      set((s) => ({
        sessions: s.sessions.map((sess) =>
          sess.id === sessionId
            ? {
                ...sess,
                messages: sess.messages.map((m) => (m.id === assistantMsgId ? { ...m, ...patch } : m)),
              }
            : sess,
        ),
      }))
    }

    const pushTool = async (tc: Omit<ChatToolCall, 'status'>) => {
      const running: ChatToolCall = { ...tc, status: 'running' }
      const current = get().sessions.find((s) => s.id === sessionId)?.messages.find((m) => m.id === assistantMsgId)
      updateAssistant({ toolCalls: [...(current?.toolCalls ?? []), running] })
      await wait(320)
      const finalStatus = tc.decision === 'DENY' ? 'denied' : 'done'
      const updated = get().sessions.find((s) => s.id === sessionId)?.messages.find((m) => m.id === assistantMsgId)
      updateAssistant({
        toolCalls: (updated?.toolCalls ?? []).map((item) =>
          item.id === tc.id ? { ...item, status: finalStatus } : item,
        ),
      })
    }

    const streamText = async (fullText: string) => {
      const chunks = fullText.match(/.{1,18}(\s|$)|\S+/g) ?? [fullText]
      let acc = ''
      for (const ch of chunks) {
        acc += ch
        updateAssistant({ content: acc })
        await wait(24)
      }
      updateAssistant({ content: fullText, streaming: false })
    }

    const dataStore = useDataStore.getState()
    const explicitId = overrideServerId !== undefined ? overrideServerId : session.targetServerId
    const targetSrv = findTargetServer(text, explicitId)

    try {
      if (dataStore.backendConnected) {
        let activeSessId = sessionId
        if (activeSessId === initialSessionId) {
          // Ensure session exists on backend (seeded as chat-welcome)
          activeSessId = sessionId
        }
        const res = await apiFetch<{ assistantMessage: ChatMessage }>(
          `/api/chat/sessions/${activeSessId}/message`,
          {
            method: 'POST',
            body: JSON.stringify({
              text,
              targetServerId: explicitId,
              lang,
              providerId: get().selectedProviderId,
            }),
          },
        )
        const reply = res.assistantMessage
        updateAssistant({
          toolCalls: reply.toolCalls,
          chart: reply.chart,
          approvalId: reply.approvalId,
          jobId: reply.jobId,
          blockedReason: reply.blockedReason,
          usedProvider: reply.usedProvider,
        })
        await streamText(reply.content)
        await dataStore.bootstrap()
        return
      }

      // 1. Guardrail / Dangerous prompt
      if (isDangerousPrompt(text)) {
        const srv = targetSrv ?? dataStore.servers.find((s) => s.id === 'srv-06') ?? dataStore.servers[0]
        const res = evaluatePolicy({
          server: srv,
          risk: 'high',
          command: text,
          policy: dataStore.policy,
        })
        await pushTool({
          id: `tc-${Date.now()}`,
          tool: 'run_script',
          args: { server: srv.name, command: text },
          decision: 'DENY',
          summary: lang === 'id' ? 'Ditolak hard-deny guardrail' : 'Rejected by hard-deny guardrail',
        })
        dataStore.appendAudit({
          actor: 'ai',
          actorName: 'HyperView AI',
          action: 'tool.call',
          target: srv.name,
          decision: 'DENY',
          detail: res.reason,
          ip: null,
        })
        updateAssistant({ blockedReason: res.reason })
        const reply =
          lang === 'id'
            ? `Permintaan tersebut **diblokir otomatis oleh Policy Engine & Guardrail**.

Perintah destruktif seperti penghapusan root, format disk, atau flush firewall masuk dalam daftar **Hard-Deny** — tidak dapat dijalankan di mode **Manual**, **Sebagian**, maupun **Full Access**. Kejadian ini telah dicatat ke Audit Log.`
            : `This request was **automatically blocked by the Policy Engine & Guardrail**.

Destructive operations such as root deletion, disk formatting, or flushing firewall rules are on the **Hard-Deny list** — blocked across **Manual**, **Supervised**, and **Full Access** modes. This attempt has been recorded in the Audit Log.`
        await streamText(reply)
        return
      }

      // 2. Setup / Recipe prompt
      if (isSetupPrompt(text)) {
        const recipeId = detectRecipeId(text) ?? 'lemp-stack'
        const recipe = dataStore.recipes.find((r) => r.id === recipeId) ?? dataStore.recipes[0]
        const srv =
          targetSrv ??
          dataStore.servers.find((s) => s.id === 'srv-06') ??
          dataStore.servers[0]

        await pushTool({
          id: `tc-info-${Date.now()}`,
          tool: 'get_server_info',
          args: { server: srv.name },
          decision: 'ALLOW',
          summary: `${srv.os} · ${srv.env} · ${srv.ip}`,
        })

        const params: Record<string, string | number | boolean> = {}
        for (const p of recipe.params) {
          params[p.name] = p.default ?? (p.name === 'server_name' ? `${srv.name}.local` : '')
        }
        if (recipe.id === 'lemp-stack' && text.includes('8.3')) params.php_version = '8.3'

        const outcome = await dataStore.runRecipe(recipe.id, srv.id, params, 'ai')

        await pushTool({
          id: `tc-rec-${Date.now() + 1}`,
          tool: 'run_recipe',
          args: { server: srv.name, recipe: recipe.name, params },
          decision: outcome.decision,
          summary: lang === 'id' ? outcome.reason.id : outcome.reason.en,
        })

        if (outcome.decision === 'DENY') {
          updateAssistant({ blockedReason: outcome.reason })
          await streamText(
            lang === 'id'
              ? `Tidak dapat menjalankan recipe **${recipe.name}** di **${srv.name}**: ${outcome.reason.id}`
              : `Cannot run recipe **${recipe.name}** on **${srv.name}**: ${outcome.reason.en}`,
          )
          return
        }

        if (outcome.decision === 'REQUIRE_APPROVAL' && outcome.approvalId) {
          updateAssistant({ approvalId: outcome.approvalId })
          await streamText(
            lang === 'id'
              ? `Saya menyiapkan recipe **${recipe.name}** (v${recipe.version}) untuk **${srv.name}** (${srv.env}).

Karena kebijakan pada server ini mewajibkan persetujuan untuk aksi risiko **${recipe.risk}**, silakan tinjau rencana dan klik **Setujui** pada kartu di bawah.`
              : `I prepared the **${recipe.name}** recipe (v${recipe.version}) for **${srv.name}** (${srv.env}).

Because the policy on this server requires approval for **${recipe.risk}** risk actions, please review the plan and click **Approve** below.`,
          )
          return
        }

        if (outcome.jobId) {
          updateAssistant({ jobId: outcome.jobId })
          await streamText(
            lang === 'id'
              ? `Recipe **${recipe.name}** langsung dijalankan di **${srv.name}** (mode **Full Access** / otomatis). Berikut log eksekusi live dari agent:`
              : `Recipe **${recipe.name}** is running on **${srv.name}** (**Full Access** / automatic mode). Live agent execution log below:`,
          )
          return
        }
      }

      // 3. Service action prompt (restart / reload / stop)
      if (isServicePrompt(text)) {
        const srv =
          targetSrv ??
          dataStore.servers.find((s) => s.id === 'srv-03') ??
          dataStore.servers[0]
        const lower = text.toLowerCase()
        const action: 'restart' | 'reload' | 'stop' = lower.includes('stop')
          ? 'stop'
          : lower.includes('reload')
            ? 'reload'
            : 'restart'
        const matchedSvc =
          srv.services.find((sv) => lower.includes(sv.name.toLowerCase()))?.name ??
          srv.services[0]?.name ??
          'nginx'

        await pushTool({
          id: `tc-svc-chk-${Date.now()}`,
          tool: 'check_service_status',
          args: { server: srv.name, service: matchedSvc },
          decision: 'ALLOW',
          summary: `${matchedSvc}: running`,
        })

        const outcome = await dataStore.triggerServiceAction(srv.id, matchedSvc, action, 'ai')
        await pushTool({
          id: `tc-svc-act-${Date.now() + 1}`,
          tool: `${action}_service`,
          args: { server: srv.name, service: matchedSvc },
          decision: outcome.decision,
          summary: lang === 'id' ? outcome.reason.id : outcome.reason.en,
        })

        if (outcome.decision === 'DENY') {
          updateAssistant({ blockedReason: outcome.reason })
          await streamText(lang === 'id' ? outcome.reason.id : outcome.reason.en)
          return
        }
        if (outcome.approvalId) {
          updateAssistant({ approvalId: outcome.approvalId })
          await streamText(
            lang === 'id'
              ? `Permintaan **${action} ${matchedSvc}** di **${srv.name}** membutuhkan persetujuan admin. Silakan setujui atau tolak di bawah.`
              : `The request to **${action} ${matchedSvc}** on **${srv.name}** requires admin approval. Approve or reject below.`,
          )
          return
        }
        if (outcome.jobId) {
          updateAssistant({ jobId: outcome.jobId })
          await streamText(
            lang === 'id'
              ? `Menjalankan **${action} ${matchedSvc}** di **${srv.name}** secara otomatis:`
              : `Automatically executing **${action} ${matchedSvc}** on **${srv.name}**:`,
          )
          return
        }
      }

      // 4. Diagnostics prompt (cbt-server, high CPU/RAM, slow server)
      if (isDiagPrompt(text)) {
        const srv =
          targetSrv ??
          dataStore.servers.find((s) => s.status === 'critical') ??
          dataStore.servers.find((s) => s.status === 'warning') ??
          dataStore.servers[0]

        await pushTool({
          id: `tc-met-${Date.now()}`,
          tool: 'get_metrics',
          args: { server: srv.name, metrics: ['cpu', 'ram'], range: '1h' },
          decision: 'ALLOW',
          summary: `CPU ${srv.metrics.cpu}%, RAM ${srv.metrics.ram}%`,
        })

        const procs = dataStore.getServerProcesses(srv.id)
        await pushTool({
          id: `tc-proc-${Date.now() + 1}`,
          tool: 'get_top_processes',
          args: { server: srv.name, limit: 5 },
          decision: 'ALLOW',
          summary: procs[0] ? `${procs[0].command.slice(0, 32)} (${procs[0].cpu}% CPU)` : 'OK',
        })

        await pushTool({
          id: `tc-log-${Date.now() + 2}`,
          tool: 'tail_log',
          args: { server: srv.name, lines: 20 },
          decision: 'ALLOW',
          summary: srv.id === 'srv-03' ? 'Found pm.max_children warning' : 'Collected 4 recent entries',
        })

        const cpuSeries = dataStore.getMetricSeries(srv.id, 'cpu', '1h')
        const ramSeries = dataStore.getMetricSeries(srv.id, 'ram', '1h')
        updateAssistant({
          chart: {
            title: {
              id: `Telemetri ${srv.name} (1 Jam Terakhir)`,
              en: `${srv.name} Telemetry (Last 1h)`,
            },
            unit: '%',
            series: [
              { name: 'CPU %', color: '#4f7cac', data: cpuSeries },
              { name: 'RAM %', color: '#4d8b7d', data: ramSeries },
            ],
          },
        })

        // Attach pending approval if one exists for this server
        const existingApproval = useDataStore
          .getState()
          .approvals.find((a) => a.serverId === srv.id && a.status === 'pending')
        if (existingApproval) {
          updateAssistant({ approvalId: existingApproval.id })
        }

        if (srv.id === 'srv-03' && srv.status === 'critical') {
          const msg =
            lang === 'id'
              ? `### Hasil Diagnosa \`${srv.name}\` (${srv.ip})

**Status:** Kritis — CPU **${srv.metrics.cpu}%**, RAM **${srv.metrics.ram}%**, Swap **${srv.metrics.swap}%**, Load **${srv.metrics.load1}**

**Temuan Utama:**
1. Proses \`php-fpm: pool www\` memakan **${procs[0]?.cpu ?? 39}% + ${procs[1]?.cpu ?? 28}% CPU** dengan eksekusi skrip \`/var/www/cbt/submit.php\` melebihi 30 detik.
2. Log mencatat peringatan \`server reached pm.max_children setting (50)\` dan koneksi MariaDB timeout.
3. Akar masalah mengarah pada query lambat di tabel \`jawaban\` yang menahan worker php-fpm.

**Tindakan yang Disarankan:**
Saya sudah menyiapkan usulan \`reload_service (php8.2-fpm)\` di kartu persetujuan di bawah. Klik **Setujui** untuk memulihkan server secara graceful.`
              : `### Diagnostics for \`${srv.name}\` (${srv.ip})

**Status:** Critical — CPU **${srv.metrics.cpu}%**, RAM **${srv.metrics.ram}%**, Swap **${srv.metrics.swap}%**, Load **${srv.metrics.load1}**

**Key Findings:**
1. \`php-fpm: pool www\` workers are consuming **${procs[0]?.cpu ?? 39}% + ${procs[1]?.cpu ?? 28}% CPU**, stuck on \`/var/www/cbt/submit.php\` (>30s).
2. Logs show \`server reached pm.max_children setting (50)\` and MariaDB packet timeout warnings.
3. Root cause points to slow unindexed queries on the \`jawaban\` table holding up PHP workers.

**Recommended Action:**
I prepared a \`reload_service (php8.2-fpm)\` proposal below. Click **Approve** to gracefully recover the server.`
          await streamText(msg)
        } else {
          const topList = procs
            .slice(0, 3)
            .map((p) => `- \`PID ${p.pid}\` (${p.user}): CPU ${p.cpu}%, RAM ${p.mem}% — \`${p.command}\``)
            .join('\n')
          const msg =
            lang === 'id'
              ? `### Hasil Diagnosa \`${srv.name}\`
Saat ini CPU **${srv.metrics.cpu}%**, RAM **${srv.metrics.ram}%**, Disk **${srv.metrics.disk}%**.

**Proses Teratas:**
${topList || '- Tidak ada proses berat'}

Kondisi layanan terpantau stabil.`
              : `### Diagnostics for \`${srv.name}\`
Current CPU **${srv.metrics.cpu}%**, RAM **${srv.metrics.ram}%**, Disk **${srv.metrics.disk}%**.

**Top Processes:**
${topList || '- No heavy processes'}

Services look stable overall.`
          await streamText(msg)
        }
        return
      }

      // 5. Report / Fleet summary prompt
      if (isReportPrompt(text)) {
        const summary = dataStore.getSummary()
        await pushTool({
          id: `tc-fleet-${Date.now()}`,
          tool: 'list_servers',
          args: {},
          decision: 'ALLOW',
          summary: `${summary.servers.online}/${summary.servers.total} online`,
        })
        await pushTool({
          id: `tc-inc-${Date.now() + 1}`,
          tool: 'get_incidents',
          args: { status: 'open' },
          decision: 'ALLOW',
          summary: `${summary.openIncidents} active`,
        })

        const rows = dataStore.servers
          .map(
            (s) =>
              `| ${s.name} | ${s.env} | ${s.status} | ${s.metrics.cpu}% | ${s.metrics.ram}% | ${s.metrics.disk}% |`,
          )
          .join('\n')

        const msg =
          lang === 'id'
            ? `### Ringkasan Kesehatan Fleet

- **Server Online:** ${summary.servers.online}/${summary.servers.total} (${summary.servers.critical} kritis, ${summary.servers.warning} peringatan, ${summary.servers.offline} offline)
- **Insiden Aktif:** ${summary.openIncidents} · **Menunggu Approval:** ${summary.pendingApprovals}
- **Rata-rata Beban:** CPU ${summary.avgCpu}% · RAM ${summary.avgRam}%

| Server | Env | Status | CPU | RAM | Disk |
|---|---|---|---|---|---|
${rows}

**Prioritas Tindakan:**
1. Tinjau antrean persetujuan untuk \`cbt-server\` (CPU tinggi).
2. Pantau penggunaan RAM di \`db-prod-01\` (88%) dan kapasitas disk \`backup-nas\` (81%).`
            : `### Fleet Health Summary

- **Servers Online:** ${summary.servers.online}/${summary.servers.total} (${summary.servers.critical} critical, ${summary.servers.warning} warning, ${summary.servers.offline} offline)
- **Open Incidents:** ${summary.openIncidents} · **Pending Approvals:** ${summary.pendingApprovals}
- **Average Load:** CPU ${summary.avgCpu}% · RAM ${summary.avgRam}%

| Server | Env | Status | CPU | RAM | Disk |
|---|---|---|---|---|---|
${rows}

**Action Priorities:**
1. Review pending approvals for \`cbt-server\` (high CPU).
2. Monitor RAM trend on \`db-prod-01\` (88%) and disk space on \`backup-nas\` (81%).`
        await streamText(msg)
        return
      }

      // 6. General fallback ops reply
      const summary = dataStore.getSummary()
      await pushTool({
        id: `tc-gen-${Date.now()}`,
        tool: 'list_servers',
        args: targetSrv ? { server: targetSrv.name } : {},
        decision: 'ALLOW',
        summary: targetSrv
          ? `${targetSrv.name}: CPU ${targetSrv.metrics.cpu}%`
          : `${summary.servers.online}/${summary.servers.total} online`,
      })

      const fallback =
        lang === 'id'
          ? targetSrv
            ? `Saya sudah mengecek **${targetSrv.name}** (${targetSrv.ip}, ${targetSrv.os}). Status saat ini **${targetSrv.status}** dengan CPU **${targetSrv.metrics.cpu}%**, RAM **${targetSrv.metrics.ram}%**, dan Disk **${targetSrv.metrics.disk}%**.

Anda bisa menyuruh saya, misalnya:
- *"Diagnosa kenapa ${targetSrv.name} lambat"*
- *"Restart nginx di ${targetSrv.name}"*
- *"Setup docker di ${targetSrv.name}"*`
            : `Saat ini **${summary.servers.online}/${summary.servers.total} server online**, dengan **${summary.openIncidents} insiden aktif** dan **${summary.pendingApprovals} aksi menunggu persetujuan**.

Coba perintah seperti:
- *"Kenapa cbt-server CPU dan RAM-nya tinggi?"*
- *"Setup LEMP stack di lab-ubuntu-01"*
- *"Buatkan ringkasan kesehatan seluruh server"*`
          : targetSrv
            ? `I checked **${targetSrv.name}** (${targetSrv.ip}, ${targetSrv.os}). Current status is **${targetSrv.status}** with CPU **${targetSrv.metrics.cpu}%**, RAM **${targetSrv.metrics.ram}%**, and Disk **${targetSrv.metrics.disk}%**.

Try asking me to:
- *"Diagnose why ${targetSrv.name} is slow"*
- *"Restart nginx on ${targetSrv.name}"*
- *"Setup docker on ${targetSrv.name}"*`
            : `Currently **${summary.servers.online}/${summary.servers.total} servers are online**, with **${summary.openIncidents} open incidents** and **${summary.pendingApprovals} pending approvals**.

Try commands like:
- *"Why are CPU and RAM high on cbt-server?"*
- *"Setup LEMP stack on lab-ubuntu-01"*
- *"Give me a fleet health summary"*`

      await streamText(fallback)
    } finally {
      set({ isGenerating: false })
    }
  },
}))
