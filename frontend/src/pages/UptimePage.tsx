import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Activity,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  TerminalSquare,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'

export function UptimePage() {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const openAIDrawer = useAppStore((s) => s.openAIDrawer)

  const monitors = useDataStore((s) => s.uptimeMonitors)
  const addUptimeMonitor = useDataStore((s) => s.addUptimeMonitor)
  const checkUptimeMonitor = useDataStore((s) => s.checkUptimeMonitor)
  const checkAllUptimeMonitors = useDataStore((s) => s.checkAllUptimeMonitors)
  const deleteUptimeMonitor = useDataStore((s) => s.deleteUptimeMonitor)

  const [checkingAll, setCheckingAll] = useState(false)
  const [checkingId, setCheckingId] = useState<string | null>(null)

  const [addOpen, setAddOpen] = useState(false)
  const [name, setName] = useState('')
  const [type, setType] = useState<'http' | 'tcp'>('http')
  const [target, setTarget] = useState('')
  const [intervalSec, setIntervalSec] = useState('60')
  const [submitting, setSubmitting] = useState(false)

  const upCount = monitors.filter((m) => m.status === 'up').length
  const issueCount = monitors.filter((m) => m.status !== 'up').length
  const avgLatency =
    monitors.length > 0
      ? Math.round(monitors.reduce((a, b) => a + b.latencyMs, 0) / monitors.length)
      : 0
  const sslValues = monitors
    .map((m) => m.sslDaysLeft)
    .filter((d): d is number => d !== null && d !== undefined)
  const nearestSsl = sslValues.length > 0 ? Math.min(...sslValues) : null

  const handleCheckAll = async () => {
    setCheckingAll(true)
    try {
      await checkAllUptimeMonitors()
      toast.success(lang === 'id' ? 'Semua endpoint selesai dicek live' : 'All endpoints checked live')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Check failed')
    } finally {
      setCheckingAll(false)
    }
  }

  const handleCheckOne = async (id: string) => {
    setCheckingId(id)
    try {
      const res = await checkUptimeMonitor(id)
      if (res) {
        toast.success(`${res.name}: ${res.status.toUpperCase()} (${res.latencyMs}ms)`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Check failed')
    } finally {
      setCheckingId(null)
    }
  }

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!target.trim()) return
    setSubmitting(true)
    try {
      const created = await addUptimeMonitor({
        name: name.trim() || target.trim(),
        type,
        target: target.trim(),
        intervalSec: Number(intervalSec) || 60,
      })
      setAddOpen(false)
      setName('')
      setTarget('')
      if (created) {
        toast.success(`${created.name}: ${created.status.toUpperCase()} (${created.latencyMs}ms)`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add monitor')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('uptime.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('uptime.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => void handleCheckAll()} disabled={checkingAll}>
            {checkingAll ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            {t('uptime.checkAll')}
          </Button>
          <Button onClick={() => setAddOpen(true)} className="gap-1.5">
            <Plus className="size-4" />
            {t('uptime.addMonitor')}
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('uptime.totalMonitors')}
            </CardTitle>
            <Globe className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold tabular-nums">{monitors.length}</div>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('uptime.upCount')}
            </CardTitle>
            <CheckCircle2 className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold tabular-nums">
              {upCount}
              <span className="text-sm font-normal text-muted-foreground">
                {' '}
                / {issueCount} {t('uptime.issuesCount').toLowerCase()}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('uptime.avgLatency')}
            </CardTitle>
            <Clock className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold tabular-nums">{avgLatency} ms</div>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('uptime.nearestSsl')}
            </CardTitle>
            <ShieldCheck className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold tabular-nums">
              {nearestSsl !== null ? `${nearestSsl}d` : '—'}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Monitor Cards */}
      <div className="space-y-3">
        {monitors.map((mon) => {
          const dotColor =
            mon.status === 'up'
              ? 'bg-emerald-500'
              : mon.status === 'degraded'
                ? 'bg-amber-500'
                : 'bg-red-500'

          return (
            <Card key={mon.id} className="shadow-none">
              <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('size-2 rounded-full', dotColor)} />
                    <span className="text-sm font-semibold">{mon.name}</span>
                    <Badge variant="outline" className="font-mono text-[10px] uppercase">
                      {mon.type}
                    </Badge>
                    {mon.statusCode && (
                      <Badge variant="outline" className="font-mono text-[10px]">
                        HTTP {mon.statusCode}
                      </Badge>
                    )}
                    {mon.sslDaysLeft !== null ? (
                      <Badge
                        variant="outline"
                        className={cn(
                          'font-mono text-[10px]',
                          mon.sslDaysLeft < 7
                            ? 'border-red-500/30 text-red-500'
                            : mon.sslDaysLeft < 30
                              ? 'border-amber-500/30 text-amber-500'
                              : 'text-muted-foreground',
                        )}
                      >
                        {t('uptime.sslDays', { days: mon.sslDaysLeft })}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">
                        {t('uptime.noSsl')}
                      </Badge>
                    )}
                  </div>
                  <div className="truncate font-mono text-xs text-muted-foreground">{mon.target}</div>
                  {mon.lastError && (
                    <div className="text-xs text-red-500">{mon.lastError}</div>
                  )}
                </div>

                {/* 24-bar uptime history + metrics */}
                <div className="flex flex-wrap items-center gap-5">
                  <div className="flex items-end gap-0.5" title="Recent checks">
                    {(mon.history || []).slice(-24).map((pt, idx) => (
                      <span
                        key={idx}
                        title={`${pt.ok ? 'UP' : 'DOWN'} · ${pt.latencyMs}ms`}
                        className={cn(
                          'h-5 w-1.5 rounded-[1px]',
                          pt.ok ? 'bg-emerald-500/80' : 'bg-red-500',
                        )}
                      />
                    ))}
                  </div>

                  <div className="text-right font-mono text-xs tabular-nums">
                    <div className="font-semibold">{mon.latencyMs} ms</div>
                    <div className="text-[11px] text-muted-foreground">
                      {mon.uptimePct}% · {formatRelativeTime(mon.lastChecked, lang)}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={checkingId === mon.id}
                      onClick={() => void handleCheckOne(mon.id)}
                    >
                      {checkingId === mon.id ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <Activity className="size-3" />
                      )}
                      {t('uptime.checkNow')}
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        openAIDrawer({
                          prefillPrompt:
                            lang === 'id'
                              ? `Cek status uptime, latency, dan sertifikat SSL endpoint ${mon.name} (${mon.target})`
                              : `Check uptime, latency, and SSL certificate status for ${mon.name} (${mon.target})`,
                        })
                      }
                    >
                      <TerminalSquare className="size-3" />
                      {t('common.askAI')}
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => void deleteUptimeMonitor(mon.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Add Monitor Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('uptime.addMonitor')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleAdd(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label className="text-xs">{t('uptime.nameLabel')}</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Production Web"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">{t('uptime.typeLabel')}</Label>
                <Select value={type} onValueChange={(v) => setType(v as 'http' | 'tcp')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="http">HTTP / HTTPS + SSL</SelectItem>
                    <SelectItem value="tcp">TCP Port</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Interval (s)</Label>
                <Input
                  type="number"
                  value={intervalSec}
                  onChange={(e) => setIntervalSec(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{t('uptime.targetLabel')}</Label>
              <Input
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder={type === 'http' ? 'https://example.com' : '127.0.0.1:8000'}
                className="font-mono text-xs"
                required
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting && <Loader2 className="size-3.5 animate-spin" />}
                {t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
