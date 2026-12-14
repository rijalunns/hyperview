import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  Cpu,
  Server as ServerIcon,
  Terminal,
  TerminalSquare,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { EChart } from '@/components/charts/EChart'
import { ApprovalCard } from '@/components/shared/ApprovalCard'
import {
  AutonomyModeBadge,
  EnvBadge,
  IncidentStatusBadge,
  PolicyDecisionBadge,
  ServerStatusBadge,
} from '@/components/shared/StatusBadge'
import { formatRelativeTime, getEffectiveMode, loc } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'

export function OverviewPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const lang = useAppStore((s) => s.lang)
  const openAIDrawer = useAppStore((s) => s.openAIDrawer)

  const servers = useDataStore((s) => s.servers)
  const fleetCpuSeries = useDataStore((s) => s.fleetCpuSeries)
  const incidents = useDataStore((s) => s.incidents)
  const approvals = useDataStore((s) => s.approvals)
  const auditLog = useDataStore((s) => s.auditLog)
  const policy = useDataStore((s) => s.policy)
  const getSummary = useDataStore((s) => s.getSummary)
  const getMetricSeries = useDataStore((s) => s.getMetricSeries)

  const summary = getSummary()
  const pendingApprovals = approvals.filter((a) => a.status === 'pending')
  const activeIncidents = incidents.filter((i) => !['resolved', 'ignored'].includes(i.status))

  const cpuChartOption = useMemo(() => {
    const targets = servers.filter((s) => s.status !== 'offline').slice(0, 4)
    const palette = ['#c25555', '#4f7cac', '#4d8b7d', '#c58b3b']
    return {
      grid: { left: 40, right: 16, top: 32, bottom: 26 },
      tooltip: { trigger: 'axis' as const },
      legend: { top: 0, right: 8, textStyle: { fontSize: 11 } },
      xAxis: { type: 'time' as const },
      yAxis: { type: 'value' as const, max: 100, axisLabel: { formatter: '{value}%' } },
      series: targets.map((srv, idx) => ({
        name: srv.name,
        type: 'line' as const,
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1.5, color: palette[idx % palette.length] },
        itemStyle: { color: palette[idx % palette.length] },
        areaStyle: { opacity: 0.05, color: palette[idx % palette.length] },
        data: fleetCpuSeries[srv.id]?.length ? fleetCpuSeries[srv.id] : getMetricSeries(srv.id, 'cpu', '1h'),
      })),
    }
  }, [servers, fleetCpuSeries, getMetricSeries])

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('overview.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('overview.subtitle')}</p>
        </div>
        <Button onClick={() => openAIDrawer()} className="gap-2">
          <TerminalSquare className="size-4" />
          {t('common.askAI')}
        </Button>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('overview.fleetHealth')}
            </CardTitle>
            <ServerIcon className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold tabular-nums">
              {summary.servers.online + summary.servers.warning + summary.servers.critical}
              <span className="text-sm font-normal text-muted-foreground">/{summary.servers.total}</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {summary.servers.critical} {t('common.critical').toLowerCase()} · {summary.servers.warning}{' '}
              {t('common.warning').toLowerCase()} · {summary.servers.offline} {t('common.offline').toLowerCase()}
            </p>
          </CardContent>
        </Card>

        <Card
          className="cursor-pointer shadow-none transition hover:border-foreground/25"
          onClick={() => navigate('/incidents')}
        >
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('overview.openIncidents')}
            </CardTitle>
            <AlertTriangle className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold tabular-nums">{summary.openIncidents}</div>
            <p className="mt-1 text-xs text-muted-foreground">{t('common.viewAll')} →</p>
          </CardContent>
        </Card>

        <Card
          className="cursor-pointer shadow-none transition hover:border-foreground/25"
          onClick={() => navigate('/approvals')}
        >
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('overview.pendingApprovals')}
            </CardTitle>
            <CheckSquare className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold tabular-nums">{summary.pendingApprovals}</div>
            <p className="mt-1 text-xs text-muted-foreground">{t('common.viewAll')} →</p>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('overview.avgResources')}
            </CardTitle>
            <Cpu className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold tabular-nums">
              {summary.avgCpu}% <span className="text-xs font-normal text-muted-foreground">CPU</span> ·{' '}
              {summary.avgRam}% <span className="text-xs font-normal text-muted-foreground">RAM</span>
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Terminal className="size-3.5 text-muted-foreground" />
              {summary.aiActionsToday} {t('overview.aiActionsToday').toLowerCase()}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Live Fleet Chart */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-sm font-semibold">{t('overview.fleetCpuChart')}</CardTitle>
          <Link to="/servers" className="text-xs font-medium text-primary hover:underline">
            {t('common.viewAll')}
          </Link>
        </CardHeader>
        <CardContent>
          <EChart option={cpuChartOption} height={240} />
        </CardContent>
      </Card>

      {/* Server Fleet Grid */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">{t('overview.serverFleet')}</h2>
          <Link to="/servers" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
            {t('common.viewAll')}
            <ArrowRight className="size-3" />
          </Link>
        </div>
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {servers.map((srv) => {
            const eff = getEffectiveMode(srv, policy)
            return (
              <Card
                key={srv.id}
                className="group cursor-pointer transition hover:border-primary/50"
                onClick={() => navigate(`/servers/${srv.id}`)}
              >
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold group-hover:text-primary">
                        {srv.name}
                      </div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">{srv.ip}</div>
                    </div>
                    <ServerStatusBadge status={srv.status} />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <EnvBadge env={srv.env} />
                    <AutonomyModeBadge mode={eff.mode} />
                  </div>

                  <div className="space-y-1.5 text-[11px]">
                    <div>
                      <div className="mb-0.5 flex justify-between">
                        <span className="text-muted-foreground">CPU</span>
                        <span className="font-mono font-medium">{srv.metrics.cpu}%</span>
                      </div>
                      <Progress value={srv.metrics.cpu} className="h-1.5" />
                    </div>
                    <div>
                      <div className="mb-0.5 flex justify-between">
                        <span className="text-muted-foreground">RAM</span>
                        <span className="font-mono font-medium">{srv.metrics.ram}%</span>
                      </div>
                      <Progress value={srv.metrics.ram} className="h-1.5" />
                    </div>
                    <div>
                      <div className="mb-0.5 flex justify-between">
                        <span className="text-muted-foreground">Disk</span>
                        <span className="font-mono font-medium">{srv.metrics.disk}%</span>
                      </div>
                      <Progress value={srv.metrics.disk} className="h-1.5" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>

      {/* Bottom 2 columns: Pending Approvals + Incidents/Audit */}
      <div className="grid items-stretch gap-5 lg:grid-cols-2">
        <Card className="flex flex-col shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2.5">
            <CardTitle className="text-sm font-semibold">{t('overview.pendingQueue')}</CardTitle>
            <Link to="/approvals" className="text-xs font-medium text-primary hover:underline">
              {t('common.viewAll')}
            </Link>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            {pendingApprovals.length === 0 ? (
              <div className="flex flex-1 items-center justify-center py-6 text-center text-xs text-muted-foreground">
                {t('overview.noPending')}
              </div>
            ) : (
              <div className="space-y-3">
                {pendingApprovals.slice(0, 2).map((apr) => (
                  <ApprovalCard key={apr.id} approval={apr} compact />
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-5">
          {/* Active Incidents */}
          <Card className="shadow-none">
            <CardHeader className="flex flex-row items-center justify-between pb-2.5">
              <CardTitle className="text-sm font-semibold">{t('overview.activeIncidents')}</CardTitle>
              <Link to="/incidents" className="text-xs font-medium text-primary hover:underline">
                {t('common.viewAll')}
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {activeIncidents.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('overview.noIncidents')}</p>
              ) : (
                activeIncidents.slice(0, 3).map((inc) => (
                  <Link
                    key={inc.id}
                    to="/incidents"
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/60 p-2.5 text-xs transition hover:bg-accent/50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{loc(inc.title, lang)}</div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {inc.id} · {formatRelativeTime(inc.startedAt, lang)}
                      </div>
                    </div>
                    <IncidentStatusBadge status={inc.status} />
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          {/* Recent Audit */}
          <Card className="flex-1 shadow-none">
            <CardHeader className="flex flex-row items-center justify-between pb-2.5">
              <CardTitle className="text-sm font-semibold">{t('overview.recentAudit')}</CardTitle>
              <Link to="/audit" className="text-xs font-medium text-primary hover:underline">
                {t('common.viewAll')}
              </Link>
            </CardHeader>
            <CardContent className="space-y-2">
              {auditLog.slice(0, 4).map((entry) => (
                <div key={entry.id} className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="font-mono text-[11px] text-primary">{entry.action}</span>{' '}
                    <span className="text-muted-foreground">· {entry.target}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {entry.decision && <PolicyDecisionBadge decision={entry.decision} />}
                    <span className="text-[11px] text-muted-foreground">
                      {formatRelativeTime(entry.at, lang)}
                    </span>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
