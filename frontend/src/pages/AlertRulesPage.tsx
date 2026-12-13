import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BellOff, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SeverityBadge } from '@/components/shared/StatusBadge'
import { formatDateTime } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { MetricKey, Severity } from '@/types'

export function AlertRulesPage() {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)

  const servers = useDataStore((s) => s.servers)
  const alertRules = useDataStore((s) => s.alertRules)
  const alertSilences = useDataStore((s) => s.alertSilences)
  const toggleAlertRule = useDataStore((s) => s.toggleAlertRule)
  const toggleAlertRuleAI = useDataStore((s) => s.toggleAlertRuleAI)
  const upsertAlertRule = useDataStore((s) => s.upsertAlertRule)
  const deleteAlertRule = useDataStore((s) => s.deleteAlertRule)
  const createSilence = useDataStore((s) => s.createSilence)
  const deleteSilence = useDataStore((s) => s.deleteSilence)

  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [metric, setMetric] = useState<MetricKey>('cpu')
  const [operator, setOperator] = useState<'>' | '<'>('>')
  const [threshold, setThreshold] = useState('85')
  const [durationMin, setDurationMin] = useState('5')
  const [severity, setSeverity] = useState<Severity>('warning')
  const [scope, setScope] = useState('all')
  const [aiAuto, setAiAuto] = useState(true)

  // Silence modal
  const [silOpen, setSilOpen] = useState(false)
  const [silTarget, setSilTarget] = useState('all')
  const [silDuration, setSilDuration] = useState('60')
  const [silReason, setSilReason] = useState('')

  const offlineServers = servers.filter((s) => s.status === 'offline')

  const handleCreateSilence = async (e: React.FormEvent) => {
    e.preventDefault()
    let targetLabel = 'All Fleet'
    if (silTarget.startsWith('env:')) {
      targetLabel = `Environment: ${silTarget.slice(4)}`
    } else if (silTarget.startsWith('srv:')) {
      const srv = servers.find((s) => s.id === silTarget.slice(4))
      targetLabel = srv ? srv.name : silTarget
    }
    await createSilence({
      target: silTarget,
      targetLabel,
      reason: silReason.trim() || 'Maintenance window',
      durationMin: Number(silDuration) || 60,
    })
    setSilOpen(false)
    setSilReason('')
    toast.success(t('common.saved'))
  }

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    upsertAlertRule({
      name: name.trim(),
      metric,
      operator,
      threshold: Number(threshold) || 80,
      durationMin: Number(durationMin) || 5,
      severity,
      scope,
      enabled: true,
      aiAutoInvestigate: aiAuto,
    })
    setOpen(false)
    setName('')
    toast.success(t('common.saved'))
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('alerts.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('alerts.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setSilOpen(true)} className="gap-1.5">
            <BellOff className="size-4" />
            {t('silences.add')}
          </Button>
          <Button onClick={() => setOpen(true)} className="gap-1.5">
            <Plus className="size-4" />
            {t('alerts.addRule')}
          </Button>
        </div>
      </div>

      <Tabs defaultValue="rules">
        <TabsList>
          <TabsTrigger value="rules">{t('alerts.rulesTab')}</TabsTrigger>
          <TabsTrigger value="silences">
            {t('alerts.silencesTab')} ({alertSilences.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="rules" className="mt-4">
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('alerts.ruleName')}</TableHead>
                  <TableHead>{t('alerts.condition')}</TableHead>
                  <TableHead>{t('alerts.duration')}</TableHead>
                  <TableHead>{t('alerts.scope')}</TableHead>
                  <TableHead>Severity</TableHead>
                  <TableHead>{t('alerts.aiInvestigate')}</TableHead>
                  <TableHead>{t('common.status')}</TableHead>
                  <TableHead className="text-right">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {alertRules.map((rule) => (
                  <TableRow key={rule.id}>
                    <TableCell className="font-medium">{rule.name}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {rule.metric} {rule.operator} {rule.threshold}
                      {['cpu', 'ram', 'disk', 'swap'].includes(rule.metric) ? '%' : ''}
                    </TableCell>
                    <TableCell className="text-xs">{rule.durationMin}m</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">{rule.scope}</TableCell>
                    <TableCell>
                      <SeverityBadge severity={rule.severity} />
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={rule.aiAutoInvestigate}
                        onCheckedChange={() => toggleAlertRuleAI(rule.id)}
                      />
                    </TableCell>
                    <TableCell>
                      <Switch checked={rule.enabled} onCheckedChange={() => toggleAlertRule(rule.id)} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => {
                          deleteAlertRule(rule.id)
                          toast.info(t('common.delete'))
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="silences" className="mt-4 space-y-4">
          <Card className="shadow-none">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>{t('silences.target')}</TableHead>
                  <TableHead>{t('silences.reason')}</TableHead>
                  <TableHead>{t('silences.endsAt')}</TableHead>
                  <TableHead className="text-right">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {alertSilences.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="p-6 text-center text-xs text-muted-foreground">
                      {t('silences.empty')}
                    </TableCell>
                  </TableRow>
                ) : (
                  alertSilences.map((sil) => (
                    <TableRow key={sil.id}>
                      <TableCell className="font-mono text-xs text-muted-foreground">{sil.id}</TableCell>
                      <TableCell className="text-xs font-medium">{sil.targetLabel}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{sil.reason}</TableCell>
                      <TableCell className="font-mono text-xs">{formatDateTime(sil.endsAt, lang)}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => void deleteSilence(sil.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>

          <Card className="shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <ShieldAlert className="size-4 text-muted-foreground" />
                {t('silences.inhibitionTitle')}
              </CardTitle>
              <CardDescription className="text-xs">{t('silences.inhibitionDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {offlineServers.length === 0 ? (
                <span className="text-xs text-muted-foreground">—</span>
              ) : (
                offlineServers.map((s) => (
                  <Badge key={s.id} variant="outline" className="font-mono text-xs">
                    {s.name} ({s.ip})
                  </Badge>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('alerts.addRule')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label>{t('alerts.ruleName')}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. HighMemoryProd" required />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label>{t('alerts.metric')}</Label>
                <Select value={metric} onValueChange={(v) => setMetric(v as MetricKey)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cpu">cpu</SelectItem>
                    <SelectItem value="ram">ram</SelectItem>
                    <SelectItem value="disk">disk</SelectItem>
                    <SelectItem value="swap">swap</SelectItem>
                    <SelectItem value="load1">load1</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Op</Label>
                <Select value={operator} onValueChange={(v) => setOperator(v as '>' | '<')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value=">">&gt;</SelectItem>
                    <SelectItem value="<">&lt;</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Threshold</Label>
                <Input type="number" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label>{t('alerts.duration')} (m)</Label>
                <Input type="number" value={durationMin} onChange={(e) => setDurationMin(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Severity</Label>
                <Select value={severity} onValueChange={(v) => setSeverity(v as Severity)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="info">info</SelectItem>
                    <SelectItem value="warning">warning</SelectItem>
                    <SelectItem value="critical">critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t('alerts.scope')}</Label>
                <Select value={scope} onValueChange={setScope}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">all</SelectItem>
                    <SelectItem value="production">production</SelectItem>
                    <SelectItem value="staging">staging</SelectItem>
                    <SelectItem value="lab">lab</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <Label>{t('alerts.aiInvestigate')}</Label>
              <Switch checked={aiAuto} onCheckedChange={setAiAuto} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit">{t('common.save')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={silOpen} onOpenChange={setSilOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('silences.add')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateSilence(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label className="text-xs">{t('silences.target')}</Label>
              <Select value={silTarget} onValueChange={setSilTarget}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Fleet</SelectItem>
                  <SelectItem value="env:production">Environment: production</SelectItem>
                  <SelectItem value="env:staging">Environment: staging</SelectItem>
                  <SelectItem value="env:lab">Environment: lab</SelectItem>
                  {servers.map((s) => (
                    <SelectItem key={s.id} value={`srv:${s.id}`}>
                      Server: {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t('silences.duration')}</Label>
              <Select value={silDuration} onValueChange={setSilDuration}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="30">30 minutes</SelectItem>
                  <SelectItem value="60">1 hour</SelectItem>
                  <SelectItem value="240">4 hours</SelectItem>
                  <SelectItem value="1440">24 hours</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t('silences.reason')}</Label>
              <Input
                value={silReason}
                onChange={(e) => setSilReason(e.target.value)}
                placeholder="e.g. Database upgrade maintenance"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSilOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit">{t('common.save')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
