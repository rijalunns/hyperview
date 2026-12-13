import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  KeyRound,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  Terminal,
  TerminalSquare,
  User,
  Wrench,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { AIProviderDialog } from '@/components/ai/AIProviderDialog'
import { EChart } from '@/components/charts/EChart'
import { ApprovalCard } from '@/components/shared/ApprovalCard'
import { JobLogCard } from '@/components/shared/JobLogCard'
import { AutonomyModeBadge, PolicyDecisionBadge } from '@/components/shared/StatusBadge'
import { formatNumber, getEffectiveMode, loc } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useChatStore, type ChatToolCall } from '@/store/useChatStore'
import { useDataStore } from '@/store/useDataStore'
import type { AIProvider } from '@/types'

function ToolTraceBlock({ calls }: { calls: ChatToolCall[] }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <div className="rounded-lg border border-border/70 bg-muted/35 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-1.5 text-left font-medium text-muted-foreground hover:text-foreground"
      >
        <span className="inline-flex items-center gap-1.5">
          <Wrench className="size-3.5 text-muted-foreground" />
          {t('console.toolTrace', { count: calls.length })}
        </span>
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
      </button>

      {open && (
        <div className="space-y-1.5 border-t border-border/60 px-3 py-2">
          {calls.map((tc) => (
            <div key={tc.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex min-w-0 items-center gap-1.5">
                {tc.status === 'running' ? (
                  <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
                ) : (
                  <span
                    className={`size-1.5 shrink-0 rounded-full ${
                      tc.status === 'denied' ? 'bg-red-500' : 'bg-emerald-500'
                    }`}
                  />
                )}
                <code className="font-mono font-semibold text-foreground">{tc.tool}</code>
                <span className="truncate text-muted-foreground">({tc.summary})</span>
              </div>
              <PolicyDecisionBadge decision={tc.decision} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

interface AIConsolePanelProps {
  compact?: boolean
  prefillPrompt?: string
  initialServerId?: string
}

export function AIConsolePanel({
  compact = false,
  prefillPrompt,
  initialServerId,
}: AIConsolePanelProps) {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const servers = useDataStore((s) => s.servers)
  const approvals = useDataStore((s) => s.approvals)
  const jobs = useDataStore((s) => s.jobs)
  const policy = useDataStore((s) => s.policy)
  const aiProviders = useDataStore((s) => s.aiProviders)

  const sessions = useChatStore((s) => s.sessions)
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const selectedProviderId = useChatStore((s) => s.selectedProviderId)
  const isGenerating = useChatStore((s) => s.isGenerating)
  const setTargetServer = useChatStore((s) => s.setTargetServer)
  const setSelectedProvider = useChatStore((s) => s.setSelectedProvider)
  const sendMessage = useChatStore((s) => s.sendMessage)

  const [input, setInput] = useState(prefillPrompt ?? '')
  const [prevPrefill, setPrevPrefill] = useState(prefillPrompt)
  const [provDialogOpen, setProvDialogOpen] = useState(false)
  const [editingProv, setEditingProv] = useState<AIProvider | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  if (prefillPrompt && prefillPrompt !== prevPrefill) {
    setPrevPrefill(prefillPrompt)
    setInput(prefillPrompt)
  }

  const session = sessions.find((s) => s.id === activeSessionId) ?? sessions[0]
  const activeProvider =
    (selectedProviderId ? aiProviders.find((p) => p.id === selectedProviderId) : undefined) ??
    aiProviders.find((p) => p.isDefault) ??
    aiProviders[0]
  const selectedServer = session.targetServerId
    ? servers.find((s) => s.id === session.targetServerId) ?? null
    : null
  const effectiveMode = selectedServer
    ? getEffectiveMode(selectedServer, policy).mode
    : policy.globalMode

  const estPromptTokens = input.trim() ? Math.max(1, Math.ceil(input.trim().length / 4)) : 0
  const estTotalTokens = activeProvider?.hasApiKey
    ? estPromptTokens > 0
      ? estPromptTokens + 380
      : 0
    : 0
  const sessionTokens = session.messages.reduce(
    (sum, m) => sum + (m.usedProvider?.tokenUsage?.total ?? 0),
    0,
  )

  useEffect(() => {
    if (initialServerId) {
      setTargetServer(initialServerId)
    }
  }, [initialServerId, setTargetServer])

  const lastMessageContent = session.messages[session.messages.length - 1]?.content
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [session.messages.length, lastMessageContent])

  const handleSend = () => {
    if (!input.trim() || isGenerating) return
    const text = input
    setInput('')
    void sendMessage(text)
  }

  const quickPrompts = [
    { title: t('console.prompts.diagTitle'), text: t('console.prompts.diagText'), serverId: 'srv-03' },
    { title: t('console.prompts.setupTitle'), text: t('console.prompts.setupText'), serverId: 'srv-06' },
    { title: t('console.prompts.reportTitle'), text: t('console.prompts.reportText'), serverId: null },
    { title: t('console.prompts.guardTitle'), text: t('console.prompts.guardText'), serverId: 'srv-06' },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Context Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">{t('console.targetLabel')}</span>
          <Select
            value={session.targetServerId ?? '__all__'}
            onValueChange={(v) => setTargetServer(v === '__all__' ? null : v)}
          >
            <SelectTrigger className="h-7 w-44 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">{t('console.allFleet')}</SelectItem>
              {servers.map((srv) => (
                <SelectItem key={srv.id} value={srv.id}>
                  {srv.name} ({srv.env})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <AutonomyModeBadge mode={effectiveMode} />
        </div>

        <div className="flex items-center gap-1.5">
          <Select
            value={activeProvider?.id ?? ''}
            onValueChange={(v) => setSelectedProvider(v || null)}
          >
            <SelectTrigger className="h-7 max-w-[230px] gap-1.5 border-border bg-transparent font-mono text-[11px]">
              <Cpu className="size-3 shrink-0 text-muted-foreground" />
              <SelectValue placeholder={t('console.activeModel')} />
            </SelectTrigger>
            <SelectContent align="end">
              {aiProviders.map((p) => (
                <SelectItem key={p.id} value={p.id} className="font-mono text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={`size-1.5 rounded-full ${
                        p.hasApiKey ? 'bg-emerald-500' : 'bg-zinc-500'
                      }`}
                    />
                    <span>{p.name}</span>
                    <span className="text-muted-foreground">· {p.model.split('/').pop()}</span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            className="h-7 w-7"
            title={t('settings.editProvider')}
            onClick={() => {
              setEditingProv(activeProvider ?? null)
              setProvDialogOpen(true)
            }}
          >
            <KeyRound className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            className="h-7 w-7"
            title={t('settings.addProvider')}
            onClick={() => {
              setEditingProv(null)
              setProvDialogOpen(true)
            }}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Kill switch warning */}
      {policy.killSwitch && (
        <div className="flex items-center gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-medium text-red-400">
          <ShieldAlert className="size-4 shrink-0" />
          <span>{t('topbar.killSwitchBanner')}</span>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {session.messages.length === 0 ? (
          <div className="mx-auto flex max-w-2xl flex-col items-center justify-center py-10 text-center">
            <div className="mb-3 flex size-10 items-center justify-center rounded-lg border border-border bg-card text-foreground">
              <TerminalSquare className="size-5" />
            </div>
            <h3 className="text-base font-semibold tracking-tight">{t('console.emptyTitle')}</h3>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">{t('console.emptySubtitle')}</p>

            <div className={`mt-6 grid w-full gap-2.5 ${compact ? 'grid-cols-1' : 'sm:grid-cols-2'}`}>
              {quickPrompts.map((qp, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => void sendMessage(qp.text, qp.serverId)}
                  className="group rounded-lg border border-border bg-card p-3.5 text-left transition hover:border-foreground/25 hover:bg-muted/40"
                >
                  <div className="text-xs font-medium text-foreground">
                    {qp.title}
                  </div>
                  <div className="mt-1 line-clamp-2 text-[11.5px] text-muted-foreground">{qp.text}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-5">
            {session.messages.map((msg) => {
              const linkedApproval = msg.approvalId
                ? approvals.find((a) => a.id === msg.approvalId)
                : undefined
              const linkedJob = msg.jobId ? jobs.find((j) => j.id === msg.jobId) : undefined

              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end gap-2.5">
                    <div className="max-w-[85%] rounded-lg bg-primary px-3.5 py-2 text-sm text-primary-foreground">
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    </div>
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                      <User className="size-3.5" />
                    </div>
                  </div>
                )
              }

              return (
                <div key={msg.id} className="flex items-start gap-2.5">
                  <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-foreground">
                    <Terminal className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-3">
                    {msg.toolCalls && msg.toolCalls.length > 0 && (
                      <ToolTraceBlock calls={msg.toolCalls} />
                    )}

                    {msg.blockedReason && (
                      <div className="flex items-start gap-2.5 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-500 dark:text-red-400">
                        <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                        <div>
                          <div className="font-semibold">{t('console.guardrailBlocked')}</div>
                          <div className="mt-0.5 opacity-90">{loc(msg.blockedReason, lang)}</div>
                        </div>
                      </div>
                    )}

                    {msg.content && (
                      <div className="prose-hv rounded-lg border border-border bg-card px-4 py-2.5">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                        {msg.streaming && (
                          <span className="ml-0.5 inline-block h-3.5 w-1.5 bg-foreground/70 align-middle" />
                        )}
                      </div>
                    )}

                    {!msg.content && msg.streaming && (
                      <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
                        <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                        {t('common.loading')}
                      </div>
                    )}

                    {msg.chart && (
                      <div className="rounded-xl border border-border/80 bg-card p-3">
                        <div className="mb-2 text-xs font-medium text-muted-foreground">
                          {loc(msg.chart.title, lang)}
                        </div>
                        <EChart
                          height={190}
                          option={{
                            grid: { left: 36, right: 16, top: 24, bottom: 24 },
                            tooltip: { trigger: 'axis' },
                            legend: { top: 0, right: 8, textStyle: { fontSize: 11 } },
                            xAxis: { type: 'time' },
                            yAxis: { type: 'value', max: 100, axisLabel: { formatter: `{value}${msg.chart.unit}` } },
                            series: msg.chart.series.map((s) => ({
                              name: s.name,
                              type: 'line',
                              smooth: true,
                              showSymbol: false,
                              lineStyle: { width: 2, color: s.color },
                              itemStyle: { color: s.color },
                              areaStyle: { opacity: 0.12, color: s.color },
                              data: s.data,
                            })),
                          }}
                        />
                      </div>
                    )}

                    {linkedApproval && <ApprovalCard approval={linkedApproval} compact />}
                    {linkedJob && <JobLogCard job={linkedJob} />}

                    {msg.usedProvider && !msg.streaming && (
                      <div className="font-mono text-[10.5px] text-muted-foreground">
                        {msg.usedProvider.live ? 'Live' : 'Simulasi'} · {msg.usedProvider.name} / {msg.usedProvider.model}
                        {msg.usedProvider.tokenUsage
                          ? msg.usedProvider.tokenUsage.total > 0
                            ? ` · ${msg.usedProvider.tokenUsage.estimated ? '~' : ''}${formatNumber(msg.usedProvider.tokenUsage.total)} tok (${formatNumber(msg.usedProvider.tokenUsage.prompt)} in / ${formatNumber(msg.usedProvider.tokenUsage.completion)} out)`
                            : ' · 0 token AI'
                          : ''}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <AIProviderDialog
        open={provDialogOpen}
        onOpenChange={setProvDialogOpen}
        editingProvider={editingProv}
        onSaved={(id) => {
          if (id) setSelectedProvider(id)
        }}
      />

      {/* Input Box */}
      <div className="border-t border-border bg-card/50 p-3">
        <div className="mx-auto max-w-3xl space-y-1.5">
          <div className="flex items-end gap-2">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  handleSend()
                }
              }}
              placeholder={t('console.placeholder')}
              rows={compact ? 2 : 2}
              className="min-h-[44px] max-h-32 resize-none text-sm"
            />
            <Button
              onClick={handleSend}
              disabled={!input.trim() || isGenerating}
              className="h-11 shrink-0 px-4"
            >
              {isGenerating ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              <span className="hidden sm:inline">{t('console.send')}</span>
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>{t('console.shortcutHint')}</span>
            <span className="font-mono text-[10.5px] tabular-nums">
              {estTotalTokens > 0
                ? `${t('console.estInput')}: ~${formatNumber(estTotalTokens)} tok (${formatNumber(estPromptTokens)} + ~380 sys) · `
                : ''}
              {t('console.sessionTokens')}: {formatNumber(sessionTokens)} ·{' '}
              {t('console.todayTokens')}: {formatNumber(activeProvider?.tokensToday ?? 0)} tok
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
