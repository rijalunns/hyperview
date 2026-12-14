import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  BellOff,
  Box,
  FileSearch,
  HardDrive,
  Layers,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Terminal,
  TerminalSquare,
  TrendingUp,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EChart } from '@/components/charts/EChart'
import { JobLogCard } from '@/components/shared/JobLogCard'
import {
  AutonomyModeBadge,
  EnvBadge,
  IncidentStatusBadge,
  ProviderBadge,
  ServerStatusBadge,
} from '@/components/shared/StatusBadge'
import { cn } from '@/lib/utils'
import { formatRelativeTime, formatUptime, getEffectiveMode, loc } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { AutonomyMode, ChartAnnotation, ContainerInfo, ProcessInfo, SeriesPoint, TimeRange } from '@/types'

export function ServerDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const openAIDrawer = useAppStore((s) => s.openAIDrawer)
  const requestReauth = useAppStore((s) => s.requestReauth)

  const servers = useDataStore((s) => s.servers)
  const incidents = useDataStore((s) => s.incidents)
  const jobs = useDataStore((s) => s.jobs)
  const forecasts = useDataStore((s) => s.forecasts)
  const alertSilences = useDataStore((s) => s.alertSilences)
  const policy = useDataStore((s) => s.policy)
  const backendConnected = useDataStore((s) => s.backendConnected)
  const getMetricSeries = useDataStore((s) => s.getMetricSeries)
  const getServerProcesses = useDataStore((s) => s.getServerProcesses)
  const getServerLogs = useDataStore((s) => s.getServerLogs)
  const setServerModeOverride = useDataStore((s) => s.setServerModeOverride)
  const triggerServiceAction = useDataStore((s) => s.triggerServiceAction)
  const triggerContainerAction = useDataStore((s) => s.triggerContainerAction)
  const runQuickCommand = useDataStore((s) => s.runQuickCommand)
  const createSilence = useDataStore((s) => s.createSilence)
  const fetchServerTelemetry = useDataStore((s) => s.fetchServerTelemetry)

  const [range, setRange] = useState<TimeRange>('1h')
  const [refreshSec, setRefreshSec] = useState<number>(5)
  const [refreshing, setRefreshing] = useState(false)
  const [showAnnotations, setShowAnnotations] = useState(true)
  const [logFilter, setLogFilter] = useState('')
  const [quickCmd, setQuickCmd] = useState('')
  const [runningCmd, setRunningCmd] = useState(false)
  const [remoteTel, setRemoteTel] = useState<{
    seriesMap?: Record<string, SeriesPoint[]>
    processes: ProcessInfo[]
    containers?: ContainerInfo[]
    logs: string[]
    annotations?: ChartAnnotation[]
  } | null>(null)

  const server = servers.find((s) => s.id === id)
  const serverId = server?.id ?? ''
  const lastSeen = server?.lastSeen ?? ''
  const cpuVal = server?.metrics.cpu ?? 0
  const ramVal = server?.metrics.ram ?? 0
  const netVal = server?.metrics.netIn ?? 0

  useEffect(() => {
    if (!serverId || !backendConnected) return
    let active = true
    void fetchServerTelemetry(serverId, range)
      .then((res) => {
        if (active) setRemoteTel(res)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [serverId, range, lastSeen, backendConnected, fetchServerTelemetry])

  useEffect(() => {
    if (!serverId || !backendConnected || refreshSec <= 0) return
    const timer = setInterval(() => {
      void fetchServerTelemetry(serverId, range)
        .then((res) => setRemoteTel(res))
        .catch(() => {})
    }, refreshSec * 1000)
    return () => clearInterval(timer)
  }, [serverId, range, refreshSec, backendConnected, fetchServerTelemetry])

  const handleManualRefresh = async () => {
    if (!serverId || !backendConnected) return
    setRefreshing(true)
    try {
      const res = await fetchServerTelemetry(serverId, range)
      setRemoteTel(res)
    } finally {
      setRefreshing(false)
    }
  }

  const annotationLines = useMemo(() => {
    if (!serverId) return []
    const rangeMs: Record<TimeRange, number> = {
      '5m': 300_000,
      '15m': 900_000,
      '1h': 3600_000,
      '6h': 6 * 3600_000,
      '24h': 24 * 3600_000,
      '7d': 7 * 86400_000,
    }
    const minT = Date.now() - rangeMs[range]
    const colorMap: Record<ChartAnnotation['type'], string> = {
      incident: '#c25555',
      resolved: '#4d8b7d',
      ai_action: '#6366f1',
      job: '#4f7cac',
    }
    const markers: { xAxis: number; name: string; lineStyle: { color: string; type: 'dashed'; width: number } }[] = []

    if (remoteTel?.annotations?.length) {
      for (const ann of remoteTel.annotations) {
        const t = new Date(ann.at).getTime()
        if (t >= minT) {
          markers.push({
            xAxis: t,
            name: ann.label,
            lineStyle: { color: colorMap[ann.type] ?? '#4f7cac', type: 'dashed', width: 1 },
          })
        }
      }
      return markers
    }

    for (const inc of incidents) {
      if (inc.serverId !== serverId) continue
      const tStart = new Date(inc.startedAt).getTime()
      if (tStart >= minT) {
        markers.push({
          xAxis: tStart,
          name: inc.id,
          lineStyle: { color: colorMap.incident, type: 'dashed', width: 1 },
        })
      }
      if (inc.resolvedAt) {
        const tRes = new Date(inc.resolvedAt).getTime()
        if (tRes >= minT) {
          markers.push({
            xAxis: tRes,
            name: `${inc.id} ok`,
            lineStyle: { color: colorMap.resolved, type: 'dashed', width: 1 },
          })
        }
      }
    }
    for (const j of jobs) {
      if (j.serverId !== serverId) continue
      const tJob = new Date(j.startedAt).getTime()
      if (tJob >= minT) {
        markers.push({
          xAxis: tJob,
          name: j.id,
          lineStyle: { color: j.triggeredBy === 'ai' ? colorMap.ai_action : colorMap.job, type: 'dashed', width: 1 },
        })
      }
    }
    return markers
  }, [serverId, incidents, jobs, range, remoteTel])

  const cpuOpt = useMemo(
    () => {
      void cpuVal
      return {
        grid: { left: 38, right: 14, top: 24, bottom: 24 },
        tooltip: { trigger: 'axis' as const },
        xAxis: { type: 'time' as const },
        yAxis: { type: 'value' as const, max: 100, axisLabel: { formatter: '{value}%' } },
        series: [
          {
            name: 'CPU %',
            type: 'line' as const,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1.5, color: '#4f7cac' },
            itemStyle: { color: '#4f7cac' },
            areaStyle: { opacity: 0.06, color: '#4f7cac' },
            data: remoteTel?.seriesMap?.cpu ?? (serverId ? getMetricSeries(serverId, 'cpu', range) : []),
            markLine:
              showAnnotations && annotationLines.length > 0
                ? {
                    symbol: ['none', 'none'],
                    silent: false,
                    label: { formatter: '{b}', fontSize: 10, position: 'insideEndTop' as const },
                    data: annotationLines,
                  }
                : undefined,
          },
        ],
      }
    },
    [serverId, cpuVal, range, getMetricSeries, annotationLines, showAnnotations, remoteTel],
  )

  const ramOpt = useMemo(
    () => {
      void ramVal
      return {
        grid: { left: 38, right: 14, top: 28, bottom: 24 },
        tooltip: { trigger: 'axis' as const },
        legend: { top: 0, right: 8, textStyle: { fontSize: 11 } },
        xAxis: { type: 'time' as const },
        yAxis: { type: 'value' as const, max: 100, axisLabel: { formatter: '{value}%' } },
        series: [
          {
            name: 'RAM %',
            type: 'line' as const,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1.5, color: '#4d8b7d' },
            itemStyle: { color: '#4d8b7d' },
            areaStyle: { opacity: 0.06, color: '#4d8b7d' },
            data: remoteTel?.seriesMap?.ram ?? (serverId ? getMetricSeries(serverId, 'ram', range) : []),
            markLine:
              showAnnotations && annotationLines.length > 0
                ? {
                    symbol: ['none', 'none'],
                    label: { show: false },
                    data: annotationLines,
                  }
                : undefined,
          },
          {
            name: 'Swap %',
            type: 'line' as const,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1.5, color: '#c58b3b' },
            itemStyle: { color: '#c58b3b' },
            data: remoteTel?.seriesMap?.swap ?? (serverId ? getMetricSeries(serverId, 'swap', range) : []),
          },
        ],
      }
    },
    [serverId, ramVal, range, getMetricSeries, annotationLines, showAnnotations, remoteTel],
  )

  const netOpt = useMemo(
    () => {
      void netVal
      return {
        grid: { left: 42, right: 14, top: 28, bottom: 24 },
        tooltip: { trigger: 'axis' as const },
        legend: { top: 0, right: 8, textStyle: { fontSize: 11 } },
        xAxis: { type: 'time' as const },
        yAxis: { type: 'value' as const, axisLabel: { formatter: '{value}' } },
        series: [
          {
            name: 'In (Mbps)',
            type: 'line' as const,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1.5, color: '#4d8b7d' },
            itemStyle: { color: '#4d8b7d' },
            data: remoteTel?.seriesMap?.netIn ?? (serverId ? getMetricSeries(serverId, 'netIn', range) : []),
            markLine:
              showAnnotations && annotationLines.length > 0
                ? {
                    symbol: ['none', 'none'],
                    label: { show: false },
                    data: annotationLines,
                  }
                : undefined,
          },
          {
            name: 'Out (Mbps)',
            type: 'line' as const,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 1.5, color: '#71717a' },
            itemStyle: { color: '#71717a' },
            data: remoteTel?.seriesMap?.netOut ?? (serverId ? getMetricSeries(serverId, 'netOut', range) : []),
          },
        ],
      }
    },
    [serverId, netVal, range, getMetricSeries, annotationLines, showAnnotations, remoteTel],
  )

  if (!server) {
    return (
      <div className="space-y-4">
        <Link to="/servers" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
          <ArrowLeft className="size-4" />
          {t('serverDetail.back')}
        </Link>
        <Card>
          <CardContent className="p-8 text-center text-muted-foreground">{t('common.noData')}</CardContent>
        </Card>
      </div>
    )
  }

  const eff = getEffectiveMode(server, policy)
  const processes = remoteTel?.processes?.length ? remoteTel.processes : getServerProcesses(server.id)
  const containers = remoteTel?.containers ?? []
  const rawLogs = remoteTel?.logs?.length ? remoteTel.logs : getServerLogs(server.id)
  const logs = rawLogs.filter((line) =>
    logFilter.trim() ? line.toLowerCase().includes(logFilter.toLowerCase()) : true,
  )
  const serverIncidents = incidents.filter((i) => i.serverId === server.id)
  const serverJobs = jobs.filter((j) => j.serverId === server.id)
  const serverForecasts = forecasts[server.id] ?? []
  const isSilenced = alertSilences.some(
    (s) =>
      (s.target === `srv:${server.id}` || s.target === `env:${server.env}` || s.target === 'all') &&
      new Date(s.endsAt).getTime() > Date.now(),
  )

  const handleQuickSilence = async () => {
    await createSilence({
      target: `srv:${server.id}`,
      targetLabel: server.name,
      reason: lang === 'id' ? 'Maintenance cepat dari detail server' : 'Quick maintenance from server detail',
      durationMin: 60,
    })
    toast.success(
      lang === 'id' ? `Alert ${server.name} dibungkam 1 jam` : `Silenced ${server.name} alerts for 1h`,
    )
  }

  const handleModeChange = (val: string) => {
    const next: AutonomyMode | null = val === '__inherit__' ? null : (val as AutonomyMode)
    if (next === 'autonomous') {
      requestReauth({
        title: t('reauth.title'),
        description:
          lang === 'id'
            ? `Mengaktifkan mode Full Access untuk ${server.name}.`
            : `Enabling Full Access mode for ${server.name}.`,
        onConfirm: () => {
          setServerModeOverride(server.id, 'autonomous')
          toast.success(t('common.saved'))
        },
      })
      return
    }
    setServerModeOverride(server.id, next)
    toast.success(t('common.saved'))
  }

  const handleServiceAction = async (svc: string, action: 'restart' | 'reload' | 'stop') => {
    const outcome = await triggerServiceAction(server.id, svc, action, 'admin')
    if (outcome.decision === 'DENY') {
      toast.error(loc(outcome.reason, lang))
    } else if (outcome.jobId) {
      toast.success(`${action} ${svc} — Job ${outcome.jobId}`)
    }
  }

  const handleContainerAction = async (cname: string, action: 'start' | 'restart' | 'stop') => {
    const outcome = await triggerContainerAction(server.id, cname, action)
    if (outcome.decision === 'DENY') {
      toast.error(loc(outcome.reason, lang))
    } else if (outcome.jobId) {
      toast.success(`docker ${action} ${cname} — Job ${outcome.jobId}`)
    }
  }

  const handleQuickCmd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!quickCmd.trim()) return
    setRunningCmd(true)
    try {
      const outcome = await runQuickCommand(server.id, quickCmd.trim())
      if (outcome.decision === 'DENY') {
        toast.error(loc(outcome.reason, lang))
      } else if (outcome.jobId) {
        toast.success(`Job ${outcome.jobId} dikirim ke ${server.name}`)
        setQuickCmd('')
      }
    } finally {
      setRunningCmd(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to="/servers" className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" />
          {t('serverDetail.back')}
        </Link>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight">{server.name}</h1>
              <ServerStatusBadge status={server.status} />
              <EnvBadge env={server.env} />
              <ProviderBadge provider={server.provider} />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="font-mono">{server.ip}</span>
              <span>{server.os}</span>
              <span>{server.cpuCores} vCPU · {server.ramTotalGb} GB RAM · {server.diskTotalGb} GB Disk</span>
              <span>{t('servers.uptime')}: {formatUptime(server.uptimeSec, lang)}</span>
              <span>Agent v{server.agentVersion}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5">
              <span className="text-xs text-muted-foreground">{t('serverDetail.modeOverride')}:</span>
              <Select value={server.modeOverride ?? '__inherit__'} onValueChange={handleModeChange}>
                <SelectTrigger className="h-7 w-40 border-0 bg-transparent p-0 text-xs font-medium shadow-none focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__inherit__">
                    {t('common.inherit')} ({t(`modes.${eff.mode}`)})
                  </SelectItem>
                  <SelectItem value="manual">{t('modes.manualFull')}</SelectItem>
                  <SelectItem value="supervised">{t('modes.supervisedFull')}</SelectItem>
                  <SelectItem value="autonomous">{t('modes.autonomousFull')}</SelectItem>
                </SelectContent>
              </Select>
              <AutonomyModeBadge mode={eff.mode} />
            </div>

            <Button
              variant="outline"
              size="sm"
              asChild
              className="gap-1.5"
            >
              <Link to={`/logs?serverId=${server.id}`}>
                <FileSearch className="size-3.5" />
                {t('forecast.inspectLogs')}
              </Link>
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={isSilenced}
              onClick={() => void handleQuickSilence()}
              className="gap-1.5"
            >
              <BellOff className="size-3.5" />
              {isSilenced ? t('silences.muted') : t('silences.silence1h')}
            </Button>

            <Button
              onClick={() => openAIDrawer({ serverId: server.id })}
              className="gap-1.5"
            >
              <TerminalSquare className="size-4" />
              {t('common.askAI')}
            </Button>
          </div>
        </div>
      </div>

      {/* Time Range, Auto-Refresh & Annotations Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap gap-1.5">
          {server.tags.map((tg) => (
            <Badge key={tg} variant="secondary" className="font-mono text-[11px]">
              #{tg}
            </Badge>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={showAnnotations ? 'secondary' : 'outline'}
            size="xs"
            onClick={() => setShowAnnotations((v) => !v)}
            className="gap-1.5"
          >
            <Layers className="size-3.5" />
            {t('forecast.annotationsToggle')}
            {annotationLines.length > 0 && (
              <span className="font-mono text-[10px] opacity-75">({annotationLines.length})</span>
            )}
          </Button>

          <Select value={String(refreshSec)} onValueChange={(v) => setRefreshSec(Number(v))}>
            <SelectTrigger className="h-7 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">{t('forecast.refreshOff')}</SelectItem>
              <SelectItem value="3">Live 3s</SelectItem>
              <SelectItem value="5">Live 5s</SelectItem>
              <SelectItem value="15">Live 15s</SelectItem>
              <SelectItem value="30">Live 30s</SelectItem>
            </SelectContent>
          </Select>

          <Button
            variant="outline"
            size="xs"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
          >
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
          </Button>

          <div className="flex rounded-lg border border-border p-0.5">
            {(['5m', '15m', '1h', '6h', '24h', '7d'] as TimeRange[]).map((r) => (
              <Button
                key={r}
                variant={range === r ? 'secondary' : 'ghost'}
                size="xs"
                onClick={() => setRange(r)}
              >
                {r}
              </Button>
            ))}
          </div>
        </div>
      </div>

      {/* Charts Grid */}
      {showAnnotations && annotationLines.length > 0 && (
        <div className="text-[11px] text-muted-foreground">{t('forecast.annotationsLegend')}</div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="flex items-center justify-between text-sm">
              <span>{t('serverDetail.cpuChart')}</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground">
                  {server.metrics.cpu}% · load {server.metrics.load1}
                </span>
                <Link
                  to={`/logs?serverId=${server.id}`}
                  className="text-[11px] font-normal text-muted-foreground underline underline-offset-2 hover:text-foreground"
                >
                  {t('forecast.inspectLogs')}
                </Link>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <EChart option={cpuOpt} height={200} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="flex items-center justify-between text-sm">
              <span>{t('serverDetail.ramChart')}</span>
              <span className="font-mono text-xs text-muted-foreground">
                RAM {server.metrics.ram}% · Swap {server.metrics.swap}%
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <EChart option={ramOpt} height={200} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="flex items-center justify-between text-sm">
              <span>{t('serverDetail.netChart')}</span>
              <span className="font-mono text-xs text-muted-foreground">
                ↓ {server.metrics.netIn} / ↑ {server.metrics.netOut} Mbps
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <EChart option={netOpt} height={190} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <HardDrive className="size-4 text-muted-foreground" />
              {t('serverDetail.diskUsage')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="font-mono">/ (root)</span>
                <span className="font-mono font-semibold">
                  {Math.round((server.diskTotalGb * server.metrics.disk) / 100)} GB / {server.diskTotalGb} GB ({server.metrics.disk}%)
                </span>
              </div>
              <Progress value={server.metrics.disk} className="h-2.5" />
            </div>
            <div className="rounded-lg border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
              Location: <span className="font-medium text-foreground">{server.location}</span>
            </div>

            {serverForecasts.length > 0 && (
              <div className="space-y-2 border-t border-border/60 pt-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <TrendingUp className="size-3.5" />
                  {t('forecast.title')}
                </div>
                {serverForecasts.map((fc) => (
                  <div
                    key={fc.metric}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-muted-foreground">{loc(fc.summary, lang)}</span>
                    {fc.status !== 'stable' && (
                      <Badge
                        variant="outline"
                        className={
                          fc.status === 'critical'
                            ? 'border-red-500/30 text-red-500'
                            : 'border-amber-500/30 text-amber-500'
                        }
                      >
                        {fc.metric.toUpperCase()}
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Quick Command Runner */}
      <form onSubmit={(e) => void handleQuickCmd(e)} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-2.5">
        <Terminal className="ml-1 size-4 shrink-0 text-muted-foreground" />
        <Input
          value={quickCmd}
          onChange={(e) => setQuickCmd(e.target.value)}
          placeholder={t('serverDetail.quickCmdPlaceholder')}
          className="h-8 flex-1 border-0 bg-transparent font-mono text-xs shadow-none focus-visible:ring-0"
        />
        <Button type="submit" size="xs" disabled={runningCmd || !quickCmd.trim()} className="gap-1">
          <Play className="size-3" />
          {t('serverDetail.runCmd')}
        </Button>
      </form>

      {/* Tabs: Services, Containers, Processes, Logs, History */}
      <Tabs defaultValue="services">
        <TabsList className="flex-wrap">
          <TabsTrigger value="services">{t('serverDetail.services')}</TabsTrigger>
          <TabsTrigger value="containers">
            <Box className="mr-1.5 size-3.5" />
            {t('serverDetail.containers')} ({containers.length})
          </TabsTrigger>
          <TabsTrigger value="processes">{t('serverDetail.processes')}</TabsTrigger>
          <TabsTrigger value="logs">{t('serverDetail.logs')}</TabsTrigger>
          <TabsTrigger value="history">{t('serverDetail.history')}</TabsTrigger>
        </TabsList>

        <TabsContent value="services" className="mt-4">
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Service</TableHead>
                  <TableHead>{t('common.status')}</TableHead>
                  <TableHead>Port</TableHead>
                  <TableHead className="text-right">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {server.services.map((svc) => (
                  <TableRow key={svc.name}>
                    <TableCell className="font-mono text-xs font-medium">{svc.name}</TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={
                          svc.status === 'running'
                            ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-500'
                            : 'border-zinc-500/30 bg-zinc-500/15 text-zinc-400'
                        }
                      >
                        {svc.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {svc.port ?? '—'}
                    </TableCell>
                    <TableCell className="space-x-1.5 text-right">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={server.status === 'offline'}
                        onClick={() => void handleServiceAction(svc.name, 'reload')}
                      >
                        <Play className="size-3" />
                        {t('serverDetail.reload')}
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={server.status === 'offline'}
                        onClick={() => void handleServiceAction(svc.name, 'restart')}
                      >
                        <RotateCw className="size-3" />
                        {t('serverDetail.restart')}
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        className="text-destructive hover:text-destructive"
                        disabled={server.status === 'offline' || svc.status === 'stopped'}
                        onClick={() => void handleServiceAction(svc.name, 'stop')}
                      >
                        <Square className="size-3" />
                        {t('serverDetail.stop')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="containers" className="mt-4">
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Container</TableHead>
                  <TableHead>Image</TableHead>
                  <TableHead>{t('common.status')}</TableHead>
                  <TableHead>CPU / RAM</TableHead>
                  <TableHead className="text-right">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {containers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="p-6 text-center text-xs text-muted-foreground">
                      {t('serverDetail.noContainers')}
                    </TableCell>
                  </TableRow>
                ) : (
                  containers.map((ct) => (
                    <TableRow key={ct.id}>
                      <TableCell>
                        <div className="font-mono text-xs font-medium">{ct.name}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">{ct.id}</div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{ct.image}</TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={
                            ct.state === 'running'
                              ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-500'
                              : 'border-zinc-500/30 bg-zinc-500/15 text-zinc-400'
                          }
                        >
                          {ct.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {ct.cpu} · {ct.memUsage}
                      </TableCell>
                      <TableCell className="space-x-1.5 text-right">
                        {ct.state !== 'running' && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={server.status === 'offline'}
                            onClick={() => void handleContainerAction(ct.name, 'start')}
                          >
                            <Play className="size-3" />
                            {t('serverDetail.start')}
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={server.status === 'offline'}
                          onClick={() => void handleContainerAction(ct.name, 'restart')}
                        >
                          <RotateCw className="size-3" />
                          {t('serverDetail.restart')}
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          className="text-destructive hover:text-destructive"
                          disabled={server.status === 'offline' || ct.state !== 'running'}
                          onClick={() => void handleContainerAction(ct.name, 'stop')}
                        >
                          <Square className="size-3" />
                          {t('serverDetail.stop')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="processes" className="mt-4">
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('serverDetail.pid')}</TableHead>
                  <TableHead>{t('serverDetail.user')}</TableHead>
                  <TableHead>CPU %</TableHead>
                  <TableHead>MEM %</TableHead>
                  <TableHead>{t('serverDetail.command')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {processes.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-xs text-muted-foreground">
                      {t('common.noData')}
                    </TableCell>
                  </TableRow>
                ) : (
                  processes.map((p) => (
                    <TableRow key={p.pid}>
                      <TableCell className="font-mono text-xs">{p.pid}</TableCell>
                      <TableCell className="font-mono text-xs">{p.user}</TableCell>
                      <TableCell className="font-mono text-xs font-medium">{p.cpu}%</TableCell>
                      <TableCell className="font-mono text-xs">{p.mem}%</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{p.command}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="logs" className="mt-4 space-y-3">
          <div className="relative max-w-sm">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              value={logFilter}
              onChange={(e) => setLogFilter(e.target.value)}
              placeholder={t('serverDetail.filterLogs')}
              className="pl-8"
            />
          </div>
          <pre className="max-h-72 overflow-y-auto rounded-lg border border-border bg-zinc-950 p-3.5 font-mono text-xs leading-relaxed text-zinc-200">
            {logs.length > 0 ? logs.join('\n') : t('common.noData')}
          </pre>
        </TabsContent>

        <TabsContent value="history" className="mt-4 space-y-4">
          {serverIncidents.length > 0 && (
            <div className="space-y-2">
              {serverIncidents.map((inc) => (
                <Card key={inc.id}>
                  <CardContent className="flex items-center justify-between gap-2 p-3 text-xs">
                    <div>
                      <span className="font-mono text-muted-foreground">{inc.id}</span> ·{' '}
                      <span className="font-medium">{loc(inc.title, lang)}</span>
                      <div className="mt-0.5 text-muted-foreground">
                        {formatRelativeTime(inc.startedAt, lang)}
                      </div>
                    </div>
                    <IncidentStatusBadge status={inc.status} />
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <div className="space-y-3">
            {serverJobs.map((j) => (
              <JobLogCard key={j.id} job={j} />
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
