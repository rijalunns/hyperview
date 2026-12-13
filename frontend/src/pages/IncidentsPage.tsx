import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, EyeOff, FileText, TerminalSquare, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ApprovalCard } from '@/components/shared/ApprovalCard'
import { IncidentStatusBadge, SeverityBadge } from '@/components/shared/StatusBadge'
import { formatDateTime, formatRelativeTime, loc } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { IncidentStatus, Severity } from '@/types'

export function IncidentsPage() {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const openAIDrawer = useAppStore((s) => s.openAIDrawer)

  const incidents = useDataStore((s) => s.incidents)
  const servers = useDataStore((s) => s.servers)
  const approvals = useDataStore((s) => s.approvals)
  const simulateIncident = useDataStore((s) => s.simulateIncident)
  const resolveIncident = useDataStore((s) => s.resolveIncident)
  const ignoreIncident = useDataStore((s) => s.ignoreIncident)

  const [statusFilter, setStatusFilter] = useState<'all' | IncidentStatus>('all')
  const [sevFilter, setSevFilter] = useState<'all' | Severity>('all')
  const [selectedId, setSelectedId] = useState<string>(incidents[0]?.id ?? '')

  const filtered = incidents.filter((inc) => {
    if (statusFilter !== 'all' && inc.status !== statusFilter) return false
    if (sevFilter !== 'all' && inc.severity !== sevFilter) return false
    return true
  })

  const active = filtered.find((i) => i.id === selectedId) ?? filtered[0] ?? null
  const activeServer = active ? servers.find((s) => s.id === active.serverId) : undefined
  const linkedApprovals = active ? approvals.filter((a) => a.incidentId === active.id) : []

  const handleSimulate = async () => {
    const created = await simulateIncident()
    setSelectedId(created.id)
    toast.warning(loc(created.title, lang))
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('incidents.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('incidents.subtitle')}</p>
        </div>
        <Button variant="outline" onClick={() => void handleSimulate()} className="gap-1.5 border-amber-500/40 text-amber-500 hover:bg-amber-500/10">
          <Zap className="size-4" />
          {t('incidents.simulate')}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2.5">
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | IncidentStatus)}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all')} Status</SelectItem>
            <SelectItem value="open">{t('common.open')}</SelectItem>
            <SelectItem value="investigating">{t('common.investigating')}</SelectItem>
            <SelectItem value="waiting_approval">{t('common.waiting_approval')}</SelectItem>
            <SelectItem value="resolved">{t('common.resolved')}</SelectItem>
            <SelectItem value="ignored">{t('common.ignored')}</SelectItem>
          </SelectContent>
        </Select>

        <Select value={sevFilter} onValueChange={(v) => setSevFilter(v as 'all' | Severity)}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all')} Severity</SelectItem>
            <SelectItem value="critical">{t('common.critical')}</SelectItem>
            <SelectItem value="warning">{t('common.warning')}</SelectItem>
            <SelectItem value="info">{t('common.info')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* 2-pane layout */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-2.5 lg:col-span-5">
          {filtered.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-xs text-muted-foreground">
                {t('common.noData')}
              </CardContent>
            </Card>
          ) : (
            filtered.map((inc) => {
              const srv = servers.find((s) => s.id === inc.serverId)
              const isSelected = active?.id === inc.id
              return (
                <Card
                  key={inc.id}
                  onClick={() => setSelectedId(inc.id)}
                  className={cn(
                    'cursor-pointer transition hover:border-primary/50',
                    isSelected && 'border-primary bg-accent/30',
                  )}
                >
                  <CardContent className="space-y-2 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">{inc.id}</span>
                          <SeverityBadge severity={inc.severity} />
                        </div>
                        <div className="mt-1 font-medium text-sm">{loc(inc.title, lang)}</div>
                      </div>
                      <IncidentStatusBadge status={inc.status} />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{srv?.name ?? inc.serverId}</span>
                      <span>{formatRelativeTime(inc.startedAt, lang)}</span>
                    </div>
                  </CardContent>
                </Card>
              )
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {!active ? (
            <Card>
              <CardContent className="p-10 text-center text-sm text-muted-foreground">
                {t('incidents.selectHint')}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="border-b border-border/60 pb-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{active.id}</span>
                      <SeverityBadge severity={active.severity} />
                      <IncidentStatusBadge status={active.status} />
                    </div>
                    <CardTitle className="mt-1.5 text-lg">{loc(active.title, lang)}</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {activeServer?.name ?? active.serverId} ({activeServer?.ip}) ·{' '}
                      {formatDateTime(active.startedAt, lang)}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        openAIDrawer({
                          serverId: active.serverId,
                          incidentId: active.id,
                          prefillPrompt:
                            lang === 'id'
                              ? `Investigasi insiden ${active.id} di ${activeServer?.name ?? active.serverId}`
                              : `Investigate incident ${active.id} on ${activeServer?.name ?? active.serverId}`,
                        })
                      }
                      className="gap-1.5"
                    >
                      <TerminalSquare className="size-3.5 text-muted-foreground" />
                      {t('incidents.investigateAI')}
                    </Button>
                    {!['resolved', 'ignored'].includes(active.status) && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            ignoreIncident(active.id)
                            toast.info(t('common.ignored'))
                          }}
                        >
                          <EyeOff className="size-3.5" />
                          {t('incidents.ignore')}
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            resolveIncident(active.id)
                            toast.success(t('common.resolved'))
                          }}
                        >
                          <CheckCircle2 className="size-3.5" />
                          {t('incidents.resolve')}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-5 pt-4">
                <div className="rounded-lg border border-border border-l-2 border-l-foreground bg-muted/35 p-4">
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <FileText className="size-3.5 text-muted-foreground" />
                    {t('incidents.aiSummary')}
                  </div>
                  <p className="text-sm leading-relaxed">{loc(active.aiSummary, lang)}</p>
                  {active.rootCause && (
                    <div className="mt-2.5 border-t border-border pt-2 text-xs">
                      <span className="font-semibold text-muted-foreground">{t('incidents.rootCause')}: </span>
                      <span>{loc(active.rootCause, lang)}</span>
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {t('incidents.timeline')}
                  </h3>
                  <div className="space-y-2.5 border-l-2 border-border pl-4">
                    {active.timeline.map((ev, idx) => (
                      <div key={idx} className="relative text-xs">
                        <span
                          className={cn(
                            'absolute -left-[21px] top-1 size-2.5 rounded-full border-2 border-background',
                            ev.type === 'resolved'
                              ? 'bg-emerald-500'
                              : ev.type === 'alert'
                                ? 'bg-red-500'
                                : ev.type === 'approval'
                                  ? 'bg-amber-500'
                                  : 'bg-foreground/50',
                          )}
                        />
                        <div className="text-[11px] text-muted-foreground">
                          {formatDateTime(ev.at, lang)}
                        </div>
                        <div className="mt-0.5 text-foreground">{loc(ev.message, lang)}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {linkedApprovals.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      <AlertTriangle className="size-3.5 text-amber-500" />
                      {t('incidents.linkedApprovals')}
                    </h3>
                    {linkedApprovals.map((apr) => (
                      <ApprovalCard key={apr.id} approval={apr} />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
