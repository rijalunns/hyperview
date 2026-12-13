import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { RefreshCw, Search, TerminalSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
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
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { LogEntry, LogHistogram, LogPattern } from '@/types'

export function LogExplorerPage() {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const lang = useAppStore((s) => s.lang)
  const openAIDrawer = useAppStore((s) => s.openAIDrawer)

  const servers = useDataStore((s) => s.servers)
  const fetchLogs = useDataStore((s) => s.fetchLogs)

  const [serverId, setServerId] = useState<string>(searchParams.get('serverId') || 'all')
  const [level, setLevel] = useState<string>('all')
  const [service, setService] = useState<string>('all')
  const [search, setSearch] = useState('')

  const [entries, setEntries] = useState<LogEntry[]>([])
  const [histogram, setHistogram] = useState<LogHistogram>({ buckets: [], info: [], warn: [], error: [] })
  const [patterns, setPatterns] = useState<LogPattern[]>([])
  const [services, setServices] = useState<string[]>([])
  const [contextAnchorId, setContextAnchorId] = useState<string | null>(null)

  const loadLogs = useCallback(async () => {
    try {
      const res = await fetchLogs({
        serverId: serverId === 'all' ? '' : serverId,
        level: level === 'all' ? '' : level,
        service: service === 'all' ? '' : service,
        q: search,
      })
      setEntries(res.entries)
      setHistogram(res.histogram)
      setPatterns(res.patterns)
      setServices(res.services)
    } catch {
      // ignore if backend unavailable
    }
  }, [fetchLogs, serverId, level, service, search])

  useEffect(() => {
    void loadLogs()
  }, [loadLogs])

  const contextIds = useMemo(() => {
    if (!contextAnchorId) return new Set<string>()
    const idx = entries.findIndex((e) => e.id === contextAnchorId)
    if (idx === -1) return new Set<string>()
    const targetSrv = entries[idx].serverId
    const ids = new Set<string>()
    for (let i = Math.max(0, idx - 3); i <= Math.min(entries.length - 1, idx + 3); i++) {
      if (entries[i].serverId === targetSrv) ids.add(entries[i].id)
    }
    return ids
  }, [contextAnchorId, entries])

  const histogramOption = useMemo(
    () => ({
      grid: { left: 32, right: 12, top: 22, bottom: 22 },
      tooltip: { trigger: 'axis' as const },
      legend: { top: 0, right: 8, textStyle: { fontSize: 10 } },
      xAxis: { type: 'category' as const, data: histogram.buckets },
      yAxis: { type: 'value' as const, minInterval: 1 },
      series: [
        { name: 'INFO', type: 'bar' as const, stack: 'log', itemStyle: { color: '#71717a' }, data: histogram.info },
        { name: 'WARN', type: 'bar' as const, stack: 'log', itemStyle: { color: '#c58b3b' }, data: histogram.warn },
        { name: 'ERROR', type: 'bar' as const, stack: 'log', itemStyle: { color: '#c25555' }, data: histogram.error },
      ],
    }),
    [histogram],
  )

  const handleExplainLine = (entry: LogEntry) => {
    const idx = entries.findIndex((e) => e.id === entry.id)
    const surrounding = entries
      .slice(Math.max(0, idx - 2), idx + 3)
      .filter((e) => e.serverId === entry.serverId)
      .map((e) => `[${e.level.toUpperCase()}] ${e.service}: ${e.message}`)
      .join('\n')

    openAIDrawer({
      serverId: entry.serverId,
      prefillPrompt:
        lang === 'id'
          ? `Jelaskan akar masalah dari log berikut di ${entry.serverName} dan sarankan perbaikannya:\n\n${surrounding}`
          : `Explain the root cause of these logs on ${entry.serverName} and suggest a fix:\n\n${surrounding}`,
    })
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('logs.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('logs.subtitle')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadLogs()}>
          <RefreshCw className="size-3.5" />
          {t('common.refresh')}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('logs.searchPlaceholder')}
            className="pl-8"
          />
        </div>

        <Select value={serverId} onValueChange={setServerId}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all')} {t('common.server')}</SelectItem>
            {servers.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={level} onValueChange={setLevel}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('logs.allLevels')}</SelectItem>
            <SelectItem value="error">ERROR</SelectItem>
            <SelectItem value="warn">WARN</SelectItem>
            <SelectItem value="info">INFO</SelectItem>
          </SelectContent>
        </Select>

        <Select value={service} onValueChange={setService}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('logs.allServices')}</SelectItem>
            {services.map((svc) => (
              <SelectItem key={svc} value={svc}>
                {svc}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Volume Histogram */}
      <Card className="shadow-none">
        <CardContent className="p-3">
          <EChart option={histogramOption} height={135} />
        </CardContent>
      </Card>

      <Tabs defaultValue="stream">
        <TabsList>
          <TabsTrigger value="stream">
            {t('logs.streamTab')} ({entries.length})
          </TabsTrigger>
          <TabsTrigger value="patterns">
            {t('logs.patternsTab')} ({patterns.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="stream" className="mt-4">
          <Card className="overflow-hidden shadow-none">
            <div className="divide-y divide-border font-mono text-xs">
              {entries.length === 0 ? (
                <div className="p-8 text-center font-sans text-muted-foreground">
                  {t('common.noData')}
                </div>
              ) : (
                entries.map((entry) => {
                  const isAnchor = contextAnchorId === entry.id
                  const isInContext = contextIds.has(entry.id)
                  return (
                    <div
                      key={entry.id}
                      className={cn(
                        'flex flex-col gap-2 px-3.5 py-2.5 transition sm:flex-row sm:items-center sm:justify-between',
                        isAnchor
                          ? 'bg-accent'
                          : isInContext
                            ? 'bg-muted/50'
                            : 'hover:bg-muted/30',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-2.5">
                        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                          {formatDateTime(entry.ts, lang)}
                        </span>
                        <span
                          className={cn(
                            'w-12 shrink-0 text-[11px] font-semibold uppercase',
                            entry.level === 'error'
                              ? 'text-red-500'
                              : entry.level === 'warn'
                                ? 'text-amber-500'
                                : 'text-muted-foreground',
                          )}
                        >
                          {entry.level}
                        </span>
                        <Badge variant="outline" className="shrink-0 text-[10px] font-normal">
                          {entry.serverName}
                        </Badge>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {entry.service}
                        </span>
                        <span className="min-w-0 break-all text-foreground">{entry.message}</span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5 font-sans">
                        <Button
                          size="xs"
                          variant={isAnchor ? 'secondary' : 'ghost'}
                          className="h-6 px-2 text-[11px]"
                          onClick={() =>
                            setContextAnchorId((cur) => (cur === entry.id ? null : entry.id))
                          }
                        >
                          {t('logs.context')}
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          className="h-6 gap-1 px-2 text-[11px]"
                          onClick={() => handleExplainLine(entry)}
                        >
                          <TerminalSquare className="size-3" />
                          {t('logs.explainAI')}
                        </Button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="patterns" className="mt-4">
          <Card className="shadow-none">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('logs.occurrences')}</TableHead>
                  <TableHead>Level</TableHead>
                  <TableHead>{t('logs.servicesCol')}</TableHead>
                  <TableHead>{t('logs.patternCol')}</TableHead>
                  <TableHead className="text-right">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {patterns.map((p, idx) => (
                  <TableRow key={idx}>
                    <TableCell className="font-mono text-xs font-semibold tabular-nums">
                      {p.count}x
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          'font-mono text-xs font-medium uppercase',
                          p.level === 'error'
                            ? 'text-red-500'
                            : p.level === 'warn'
                              ? 'text-amber-500'
                              : 'text-muted-foreground',
                        )}
                      >
                        {p.level}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {p.services.join(', ')}
                    </TableCell>
                    <TableCell className="max-w-xl font-mono text-xs">{p.pattern}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          openAIDrawer({
                            serverId: p.sampleServerId,
                            prefillPrompt:
                              lang === 'id'
                                ? `Pola log ini muncul ${p.count}x di ${p.sampleServerName}: "${p.sampleMessage}". Jelaskan penyebab dan cara mengatasinya.`
                                : `This log pattern appeared ${p.count}x on ${p.sampleServerName}: "${p.sampleMessage}". Explain the cause and how to fix it.`,
                          })
                        }
                      >
                        <TerminalSquare className="size-3" />
                        {t('logs.explainAI')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
