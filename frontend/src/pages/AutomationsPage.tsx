import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileSearch,
  Loader2,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Workflow,
  Zap,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { Automation, AutomationTriggerType } from '@/types'

type TemplateCategory = 'disk' | 'web' | 'backup' | 'docker' | 'security'

interface ScriptTemplate {
  id: string
  category: TemplateCategory
  name: string
  description: { id: string; en: string }
  triggerType: AutomationTriggerType
  intervalMin: number
  logPattern?: string
  script: string
}

const STARTER_TEMPLATES: ScriptTemplate[] = [
  // Disk & Logs
  {
    id: 'clean-disk',
    category: 'disk',
    name: 'Clean Disk & Journal Logs',
    description: {
      id: 'Bersihkan journal log (>200MB) dan file sementara >2 hari',
      en: 'Vacuum systemd journal (>200MB) and delete /tmp files older than 2 days',
    },
    triggerType: 'schedule',
    intervalMin: 360,
    script: 'journalctl --vacuum-size=200M && find /tmp -type f -mtime +2 -delete && df -h /',
  },
  {
    id: 'truncate-large-logs',
    category: 'disk',
    name: 'Truncate Log > 500MB',
    description: {
      id: 'Kosongkan file log /var/log/*.log yang ukurannya melebihi 500MB',
      en: 'Safely truncate /var/log files larger than 500MB without breaking file descriptors',
    },
    triggerType: 'alert',
    intervalMin: 60,
    script: 'find /var/log -type f -name "*.log" -size +500M -exec truncate -s 0 {} + && df -h /var/log',
  },
  {
    id: 'clear-apt-cache',
    category: 'disk',
    name: 'Clean APT Cache & Old Kernels',
    description: {
      id: 'Bersihkan cache paket apt & paket yatim yang tidak terpakai',
      en: 'Clean apt package cache and remove unused dependencies',
    },
    triggerType: 'schedule',
    intervalMin: 1440,
    script: 'apt-get autoremove -y && apt-get clean && df -h /',
  },
  {
    id: 'drop-page-cache',
    category: 'disk',
    name: 'Flush Linux PageCache (RAM Relief)',
    description: {
      id: 'Sync filesystem dan bebaskan pagecache saat RAM penuh',
      en: 'Sync filesystems and drop Linux pagecache to relieve memory pressure',
    },
    triggerType: 'alert',
    intervalMin: 60,
    script: 'sync && echo 1 > /proc/sys/vm/drop_caches && free -m',
  },
  // Web & Services
  {
    id: 'restart-nginx',
    category: 'web',
    name: 'Validate & Restart Nginx',
    description: {
      id: 'Uji sintaks nginx -t lalu restart layanan Nginx',
      en: 'Test Nginx config syntax and restart service',
    },
    triggerType: 'log',
    intervalMin: 60,
    logPattern: '502 Bad Gateway|upstream timed out|nginx:.*emerg',
    script: 'nginx -t && systemctl restart nginx && systemctl is-active nginx',
  },
  {
    id: 'reload-php-fpm',
    category: 'web',
    name: 'Reload PHP-FPM Pool',
    description: {
      id: 'Reload PHP-FPM saat muncul pm.max_children atau FastCGI timeout',
      en: 'Reload PHP-FPM service on pm.max_children or FastCGI timeout logs',
    },
    triggerType: 'log',
    intervalMin: 60,
    logPattern: 'pm.max_children|Failed to read FastCGI header',
    script: 'systemctl reload php*-fpm 2>/dev/null || systemctl restart php*-fpm; systemctl status php*-fpm --no-pager | head -n 8',
  },
  {
    id: 'restart-systemd-failed',
    category: 'web',
    name: 'Auto-Heal Failed Systemd Units',
    description: {
      id: 'Cek dan restart unit systemd yang berstatus failed (kecuali hyperview-agent)',
      en: 'Inspect failed systemd units and attempt restart safely',
    },
    triggerType: 'schedule',
    intervalMin: 15,
    script: 'systemctl --failed --no-legend | awk \'{print $1}\' | grep -v hyperview-agent | xargs -r systemctl restart; systemctl --failed --no-pager',
  },
  {
    id: 'top-mem-ports',
    category: 'web',
    name: 'Top Memory & Listening Ports',
    description: {
      id: 'Audit cepat proses RAM tertinggi dan port yang sedang listening',
      en: 'Quick audit of top memory processes and listening TCP/UDP ports',
    },
    triggerType: 'manual',
    intervalMin: 60,
    script: 'ps -eo pid,comm,%mem,%cpu --sort=-%mem | head -n 8 && ss -tulpn | head -n 12',
  },
  // DB Backup
  {
    id: 'backup-mysql',
    category: 'backup',
    name: 'Backup MySQL / MariaDB (7-Day Retention)',
    description: {
      id: 'Dump seluruh database terkompresi gzip & hapus backup > 7 hari',
      en: 'Dump all MySQL/MariaDB databases with gzip compression and 7-day retention',
    },
    triggerType: 'schedule',
    intervalMin: 1440,
    script: 'mkdir -p /var/backups/mysql && mysqldump --all-databases --single-transaction | gzip > /var/backups/mysql/all-$(date +%F).sql.gz && find /var/backups/mysql -mtime +7 -delete && ls -lh /var/backups/mysql | tail -n 5',
  },
  {
    id: 'backup-postgres',
    category: 'backup',
    name: 'Backup PostgreSQL (7-Day Retention)',
    description: {
      id: 'Dump seluruh cluster PostgreSQL dengan pg_dumpall + rotasi 7 hari',
      en: 'Dump PostgreSQL cluster with pg_dumpall and 7-day retention',
    },
    triggerType: 'schedule',
    intervalMin: 1440,
    script: 'mkdir -p /var/backups/pg && su - postgres -c "pg_dumpall" | gzip > /var/backups/pg/all-$(date +%F).sql.gz && find /var/backups/pg -mtime +7 -delete && ls -lh /var/backups/pg | tail -n 5',
  },
  // Docker
  {
    id: 'docker-prune',
    category: 'docker',
    name: 'Docker System Prune',
    description: {
      id: 'Hapus container berhenti, dangling image, dan cache build tak terpakai',
      en: 'Prune stopped containers, dangling images, and unused build cache',
    },
    triggerType: 'schedule',
    intervalMin: 1440,
    script: 'docker system prune -f && docker ps --format "table {{.Names}}\\t{{.Status}}"',
  },
  {
    id: 'docker-restart-unhealthy',
    category: 'docker',
    name: 'Restart Unhealthy Containers',
    description: {
      id: 'Restart container Docker yang status healthcheck-nya unhealthy',
      en: 'Automatically restart any Docker container marked unhealthy',
    },
    triggerType: 'schedule',
    intervalMin: 10,
    script: 'docker ps -q --filter health=unhealthy | xargs -r docker restart && docker ps --format "table {{.Names}}\\t{{.Status}}"',
  },
  // Security & SSL
  {
    id: 'certbot-renew',
    category: 'security',
    name: 'SSL Certbot Renew & Nginx Reload',
    description: {
      id: 'Perpanjang sertifikat Let\'s Encrypt yang mendekati kedaluwarsa & reload Nginx',
      en: 'Renew expiring Let\'s Encrypt certificates and reload Nginx',
    },
    triggerType: 'schedule',
    intervalMin: 1440,
    script: 'certbot renew --quiet --deploy-hook "systemctl reload nginx" && certbot certificates 2>/dev/null | grep -E "Domains|Expiry" | head -n 6',
  },
  {
    id: 'ssh-bruteforce-audit',
    category: 'security',
    name: 'Audit SSH Failed Logins & Fail2Ban',
    description: {
      id: 'Cek top IP gagal login SSH dan status jail Fail2Ban saat ini',
      en: 'Inspect top failed SSH login IPs and active Fail2Ban jails',
    },
    triggerType: 'log',
    intervalMin: 60,
    logPattern: 'Failed password for|Invalid user|authentication failure',
    script: 'grep -i "Failed password" /var/log/auth.log 2>/dev/null | awk \'{print $(NF-3)}\' | sort | uniq -c | sort -nr | head -n 10; fail2ban-client status 2>/dev/null || true',
  },
]

const CLIENT_DENY_PATTERNS: RegExp[] = [
  /\brm\s+(-[a-z]*[rf][a-z]*\s+)*(\/|\/\*|~\/\*|\$HOME\/\*)/i,
  /\bmkfs(\.\w+)?\b/i,
  /\bdd\b[^\n]*\bof=\/dev\//i,
  /\biptables\s+(-F|--flush)\b/i,
  /\b(userdel|passwd\s+root|chpasswd)\b/i,
  /\bsystemctl\s+(stop|disable|mask)\s+hyperview-agent\b/i,
  /\b(shutdown|poweroff|halt)\b/i,
  /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/i,
]

export function AutomationsPage() {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)

  const automations = useDataStore((s) => s.automations)
  const servers = useDataStore((s) => s.servers)
  const alertRules = useDataStore((s) => s.alertRules)
  const jobs = useDataStore((s) => s.jobs)
  const createAutomation = useDataStore((s) => s.createAutomation)
  const updateAutomation = useDataStore((s) => s.updateAutomation)
  const deleteAutomation = useDataStore((s) => s.deleteAutomation)
  const runAutomation = useDataStore((s) => s.runAutomation)

  const [tab, setTab] = useState<'all' | AutomationTriggerType>('all')
  const [runningId, setRunningId] = useState<string | null>(null)
  const [runPickAuto, setRunPickAuto] = useState<Automation | null>(null)
  const [pickServerId, setPickServerId] = useState<string>('')
  const [expandedOutputs, setExpandedOutputs] = useState<Record<string, boolean>>({})

  // Create/Edit modal state
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Automation | null>(null)
  const [tplCat, setTplCat] = useState<'all' | TemplateCategory>('all')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [triggerType, setTriggerType] = useState<AutomationTriggerType>('manual')
  const [targetServerId, setTargetServerId] = useState('all')
  const [intervalMin, setIntervalMin] = useState('60')
  const [alertRuleId, setAlertRuleId] = useState<string>(alertRules[0]?.id ?? '')
  const [logPattern, setLogPattern] = useState('')
  const [cooldownMin, setCooldownMin] = useState('15')
  const [retryCount, setRetryCount] = useState('0')
  const [script, setScript] = useState('')
  const [notifyOnRun, setNotifyOnRun] = useState(true)
  const [saving, setSaving] = useState(false)

  const filtered = automations.filter((a) => (tab === 'all' ? true : a.triggerType === tab))
  const visibleTemplates = STARTER_TEMPLATES.filter((tpl) =>
    tplCat === 'all' ? true : tpl.category === tplCat,
  )

  const scriptBlocked = useMemo(
    () => Boolean(script.trim() && CLIENT_DENY_PATTERNS.some((rx) => rx.test(script))),
    [script],
  )

  const openCreate = () => {
    setEditing(null)
    setTplCat('all')
    setName('')
    setDescription('')
    setTriggerType('manual')
    setTargetServerId(servers.find((s) => s.status !== 'offline')?.id ?? 'all')
    setIntervalMin('60')
    setAlertRuleId(alertRules[0]?.id ?? '')
    setLogPattern('')
    setCooldownMin('15')
    setRetryCount('0')
    setScript('')
    setNotifyOnRun(true)
    setDialogOpen(true)
  }

  const openEdit = (a: Automation) => {
    setEditing(a)
    setName(a.name)
    setDescription(a.description)
    setTriggerType(a.triggerType)
    setTargetServerId(a.targetServerId)
    setIntervalMin(String(a.intervalMin || 60))
    setAlertRuleId(a.alertRuleId ?? alertRules[0]?.id ?? '')
    setLogPattern(a.logPattern ?? '')
    setCooldownMin(String(a.cooldownMin || 15))
    setRetryCount(String(a.retryCount ?? 0))
    setScript(a.script)
    setNotifyOnRun(a.notifyOnRun)
    setDialogOpen(true)
  }

  const applyTemplate = (tpl: ScriptTemplate) => {
    setName(tpl.name)
    setDescription(tpl.description[lang])
    setTriggerType(tpl.triggerType)
    setIntervalMin(String(tpl.intervalMin))
    setLogPattern(tpl.logPattern ?? '')
    setScript(tpl.script)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !script.trim()) return
    setSaving(true)
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        script: script.trim(),
        targetServerId,
        triggerType,
        intervalMin: Math.max(1, Number(intervalMin) || 60),
        alertRuleId: triggerType === 'alert' ? alertRuleId || null : null,
        logPattern: triggerType === 'log' ? logPattern.trim() || null : null,
        cooldownMin: Math.max(1, Number(cooldownMin) || 15),
        retryCount: Math.max(0, Math.min(3, Number(retryCount) || 0)),
        enabled: editing?.enabled ?? true,
        notifyOnRun,
      }
      if (editing) {
        await updateAutomation(editing.id, payload)
      } else {
        await createAutomation(payload)
      }
      toast.success(t('common.saved'))
      setDialogOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save automation')
    } finally {
      setSaving(false)
    }
  }

  const executeRun = async (auto: Automation, serverOverride?: string) => {
    setRunningId(auto.id)
    try {
      const res = await runAutomation(auto.id, serverOverride)
      if (!res.ok) {
        const msg = res.reason ? res.reason[lang] : 'Blocked / failed'
        toast.error(msg)
      } else {
        toast.success(`Script "${auto.name}" → ${(res.jobs || []).join(', ')} (0 AI tokens)`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Run failed')
    } finally {
      setRunningId(null)
    }
  }

  const handleRunClick = (auto: Automation) => {
    if (auto.targetServerId === 'all' && servers.length > 1) {
      setPickServerId(servers.find((s) => s.status !== 'offline')?.id ?? servers[0]?.id ?? '')
      setRunPickAuto(auto)
      return
    }
    void executeRun(auto)
  }

  const copyWebhookCurl = (auto: Automation) => {
    if (!auto.webhookToken) return
    const cmd = `curl -X POST "${window.location.origin}/api/automations/${auto.id}/webhook?token=${auto.webhookToken}"`
    void navigator.clipboard.writeText(cmd)
    toast.success(t('automations.webhookCopied'))
  }

  const getNextRunLabel = (auto: Automation) => {
    if (auto.triggerType !== 'schedule' || !auto.enabled) return null
    if (!auto.lastRunAt) return lang === 'id' ? 'segera (siklus 30d)' : 'soon (30s cycle)'
    const nextMs = new Date(auto.lastRunAt).getTime() + Math.max(1, auto.intervalMin) * 60_000
    const diffMin = Math.round((nextMs - Date.now()) / 60_000)
    if (diffMin <= 0) return lang === 'id' ? 'jatuh tempo' : 'due now'
    if (diffMin < 60) return lang === 'id' ? `${diffMin}m lagi` : `in ${diffMin}m`
    const hrs = Math.round(diffMin / 60)
    return lang === 'id' ? `${hrs}j lagi` : `in ${hrs}h`
  }

  const targetLabel = (target: string) => {
    if (target === 'all') return t('common.all') + ' Server'
    if (target.startsWith('env:')) return `env:${target.slice(4)}`
    return servers.find((s) => s.id === target)?.name ?? target
  }

  const statusBadgeClass = (st: string | null) => {
    if (st === 'success') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
    if (st === 'queued' || st === 'running') return 'border-sky-500/30 bg-sky-500/10 text-sky-500'
    if (st === 'failed' || st === 'blocked') return 'border-red-500/30 bg-red-500/10 text-red-500'
    return 'border-border text-muted-foreground'
  }

  const triggerBadge = (a: Automation) => {
    if (a.triggerType === 'schedule') {
      return (
        <Badge variant="outline" className="gap-1 font-mono text-[10px]">
          <Clock className="size-3" />
          {lang === 'id' ? `Setiap ${a.intervalMin}m` : `Every ${a.intervalMin}m`}
        </Badge>
      )
    }
    if (a.triggerType === 'alert') {
      const ruleName = alertRules.find((r) => r.id === a.alertRuleId)?.name ?? a.alertRuleId ?? '—'
      return (
        <Badge variant="outline" className="gap-1 font-mono text-[10px]">
          <Bell className="size-3" />
          Alert: {ruleName} ({a.cooldownMin}m cd)
        </Badge>
      )
    }
    if (a.triggerType === 'log') {
      return (
        <Badge variant="outline" className="gap-1 font-mono text-[10px]">
          <FileSearch className="size-3" />
          Log: {(a.logPattern || '—').slice(0, 26)}
        </Badge>
      )
    }
    return (
      <Badge variant="outline" className="gap-1 font-mono text-[10px]">
        <Terminal className="size-3" />
        Manual
      </Badge>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">{t('automations.title')}</h1>
            <Badge variant="secondary" className="gap-1 font-mono text-[10px]">
              <Zap className="size-3" />
              {t('automations.zeroTokenBadge')}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">{t('automations.subtitle')}</p>
        </div>

        <Button onClick={openCreate} className="gap-1.5">
          <Plus className="size-4" />
          {t('automations.addNew')}
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'all' | AutomationTriggerType)}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="all">
            {t('automations.allTab')} ({automations.length})
          </TabsTrigger>
          <TabsTrigger value="manual">
            {t('automations.manualTab')} ({automations.filter((a) => a.triggerType === 'manual').length})
          </TabsTrigger>
          <TabsTrigger value="schedule">
            {t('automations.scheduleTab')} ({automations.filter((a) => a.triggerType === 'schedule').length})
          </TabsTrigger>
          <TabsTrigger value="alert">
            {t('automations.alertTab')} ({automations.filter((a) => a.triggerType === 'alert').length})
          </TabsTrigger>
          <TabsTrigger value="log">
            {t('automations.logTab')} ({automations.filter((a) => a.triggerType === 'log').length})
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {filtered.length === 0 ? (
        <Card className="shadow-none">
          <CardContent className="flex flex-col items-center justify-center gap-3 p-10 text-center">
            <Workflow className="size-8 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium">{t('automations.emptyTitle')}</p>
              <p className="max-w-md text-xs text-muted-foreground">{t('automations.emptyState')}</p>
            </div>
            <Button size="sm" variant="outline" onClick={openCreate} className="gap-1.5">
              <Plus className="size-3.5" />
              {t('automations.addNew')}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((auto) => {
            const lastJob = auto.lastJobId ? jobs.find((j) => j.id === auto.lastJobId) : undefined
            const outputExpanded = Boolean(expandedOutputs[auto.id])
            const nextRun = getNextRunLabel(auto)
            return (
              <Card key={auto.id} className={cn('flex flex-col justify-between shadow-none', !auto.enabled && 'opacity-70')}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <CardTitle className="truncate text-base">{auto.name}</CardTitle>
                      {auto.description && (
                        <CardDescription className="text-xs">{auto.description}</CardDescription>
                      )}
                    </div>
                    <Switch
                      checked={auto.enabled}
                      onCheckedChange={(v) => void updateAutomation(auto.id, { enabled: v })}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-2">
                    {triggerBadge(auto)}
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      {targetLabel(auto.targetServerId)}
                    </Badge>
                    {auto.retryCount > 0 && (
                      <Badge variant="outline" className="gap-1 font-mono text-[10px]">
                        <RotateCcw className="size-2.5" />
                        Retry {auto.retryCount}x
                      </Badge>
                    )}
                    {auto.lastStatus && (
                      <Badge variant="outline" className={cn('font-mono text-[10px] uppercase', statusBadgeClass(auto.lastStatus))}>
                        {auto.lastStatus}
                      </Badge>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="space-y-2.5 text-xs">
                  <pre className="max-h-24 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-[11px] text-foreground">
                    {auto.script}
                  </pre>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      {t('automations.runsCount')}: <strong className="font-mono text-foreground">{auto.runCount}x</strong>
                    </span>
                    <div className="flex flex-wrap items-center gap-3">
                      {nextRun && (
                        <span>
                          {t('automations.nextRun')}: <span className="font-mono text-foreground">{nextRun}</span>
                        </span>
                      )}
                      <span>
                        {t('automations.lastRun')}:{' '}
                        <span className="font-mono">
                          {auto.lastRunAt ? formatRelativeTime(auto.lastRunAt, lang) : '—'}
                        </span>
                      </span>
                    </div>
                  </div>

                  {lastJob && (
                    <div className="rounded-lg border border-border/70 bg-muted/20">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedOutputs((p) => ({ ...p, [auto.id]: !p[auto.id] }))
                        }
                        className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        <span className="font-mono">
                          {t('automations.lastOutput')} · {lastJob.id} ({lastJob.status})
                        </span>
                        {outputExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                      </button>
                      {outputExpanded && (
                        <pre className="max-h-40 overflow-auto border-t border-border/60 bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-200">
                          {lastJob.log?.length ? lastJob.log.join('\n') : t('automations.noOutputYet')}
                        </pre>
                      )}
                    </div>
                  )}
                </CardContent>

                <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      disabled={runningId === auto.id}
                      onClick={() => handleRunClick(auto)}
                      className="gap-1"
                    >
                      {runningId === auto.id ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <Play className="size-3" />
                      )}
                      {t('automations.runNow')}
                    </Button>
                    {auto.webhookToken && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => copyWebhookCurl(auto)}
                        className="gap-1 text-[11px]"
                        title={t('automations.copyWebhook')}
                      >
                        <Copy className="size-3" />
                        Webhook
                      </Button>
                    )}
                    {auto.lastJobId && (
                      <Button size="xs" variant="ghost" asChild className="gap-1 font-mono text-[11px]">
                        <Link to="/jobs">
                          {auto.lastJobId}
                          <ExternalLink className="size-3" />
                        </Link>
                      </Button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <Button size="xs" variant="outline" onClick={() => openEdit(auto)}>
                      <Pencil className="size-3" />
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => {
                        void deleteAutomation(auto.id)
                        toast.info(t('common.delete'))
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </CardFooter>
              </Card>
            )
          })}
        </div>
      )}

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? t('common.edit') : t('automations.addNew')}</DialogTitle>
            <DialogDescription className="text-xs">{t('automations.subtitle')}</DialogDescription>
          </DialogHeader>

          {!editing && (
            <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-medium">{t('automations.templatesTitle')}</Label>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ['all', t('automations.catAll')],
                      ['disk', t('automations.catDisk')],
                      ['web', t('automations.catWeb')],
                      ['backup', t('automations.catBackup')],
                      ['docker', t('automations.catDocker')],
                      ['security', t('automations.catSecurity')],
                    ] as const
                  ).map(([k, lbl]) => (
                    <Button
                      key={k}
                      type="button"
                      size="xs"
                      variant={tplCat === k ? 'secondary' : 'ghost'}
                      onClick={() => setTplCat(k)}
                      className="h-6 px-2 text-[10px]"
                    >
                      {lbl}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                {visibleTemplates.map((tpl) => (
                  <Button
                    key={tpl.id}
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => applyTemplate(tpl)}
                    className="h-7 text-[11px]"
                  >
                    {tpl.name}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label className="text-xs">{t('alerts.ruleName')}</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Clean Disk & Journal Logs"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{t('common.details')}</Label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={lang === 'id' ? 'Deskripsi singkat kegunaan script...' : 'Short description...'}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">{t('automations.triggerLabel')}</Label>
                <Select value={triggerType} onValueChange={(v) => setTriggerType(v as AutomationTriggerType)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="manual">{t('automations.manualTab')}</SelectItem>
                    <SelectItem value="schedule">{t('automations.scheduleTab')}</SelectItem>
                    <SelectItem value="alert">{t('automations.alertTab')}</SelectItem>
                    <SelectItem value="log">{t('automations.logTab')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">{t('automations.targetLabel')}</Label>
                <Select value={targetServerId} onValueChange={setTargetServerId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('common.all')} Server</SelectItem>
                    <SelectItem value="env:lab">env:lab</SelectItem>
                    <SelectItem value="env:staging">env:staging</SelectItem>
                    <SelectItem value="env:production">env:production</SelectItem>
                    {servers.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} ({s.ip})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {triggerType === 'schedule' && (
              <div className="space-y-1.5">
                <Label className="text-xs">{t('automations.intervalLabel')}</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="number"
                    min={1}
                    value={intervalMin}
                    onChange={(e) => setIntervalMin(e.target.value)}
                    className="w-28 font-mono text-xs"
                  />
                  {[15, 60, 360, 1440].map((m) => (
                    <Button
                      key={m}
                      type="button"
                      size="xs"
                      variant={intervalMin === String(m) ? 'secondary' : 'outline'}
                      onClick={() => setIntervalMin(String(m))}
                    >
                      {m >= 60 ? `${m / 60}h` : `${m}m`}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {triggerType === 'alert' && (
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2 space-y-1.5">
                  <Label className="text-xs">{t('automations.alertRuleLabel')}</Label>
                  <Select value={alertRuleId} onValueChange={setAlertRuleId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih Alert Rule" />
                    </SelectTrigger>
                    <SelectContent>
                      {alertRules.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.name} ({r.metric} {r.operator} {r.threshold})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('automations.cooldownLabel')}</Label>
                  <Input
                    type="number"
                    min={1}
                    value={cooldownMin}
                    onChange={(e) => setCooldownMin(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            )}

            {triggerType === 'log' && (
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2 space-y-1.5">
                  <Label className="text-xs">{t('automations.logPatternLabel')}</Label>
                  <Input
                    value={logPattern}
                    onChange={(e) => setLogPattern(e.target.value)}
                    placeholder="502 Bad Gateway|Out of memory"
                    className="font-mono text-xs"
                    required
                  />
                  <p className="text-[11px] text-muted-foreground">{t('automations.logPatternHint')}</p>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('automations.cooldownLabel')}</Label>
                  <Input
                    type="number"
                    min={1}
                    value={cooldownMin}
                    onChange={(e) => setCooldownMin(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">{t('automations.scriptLabel')}</Label>
                {script.trim() && (
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 text-[11px]',
                      scriptBlocked ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400',
                    )}
                  >
                    {scriptBlocked ? <ShieldAlert className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
                    {scriptBlocked ? t('automations.guardrailBlocked') : t('automations.guardrailSafe')}
                  </span>
                )}
              </div>
              <Textarea
                rows={4}
                value={script}
                onChange={(e) => setScript(e.target.value)}
                placeholder="journalctl --vacuum-size=200M && df -h /"
                className="font-mono text-xs"
                required
              />
            </div>

            <div className="grid grid-cols-2 items-center gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">{t('automations.retryLabel')}</Label>
                <Select value={retryCount} onValueChange={setRetryCount}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">0x (Off)</SelectItem>
                    <SelectItem value="1">1x Retry</SelectItem>
                    <SelectItem value="2">2x Retry</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center gap-2 pt-4 text-xs">
                <Checkbox checked={notifyOnRun} onCheckedChange={(v) => setNotifyOnRun(Boolean(v))} />
                <span>{t('automations.notifyLabel')}</span>
              </label>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={saving || scriptBlocked}>
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                {t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Optional Server Picker when target is "all" */}
      <Dialog open={Boolean(runPickAuto)} onOpenChange={(o) => !o && setRunPickAuto(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{runPickAuto?.name}</DialogTitle>
            <DialogDescription className="text-xs">
              {t('automations.targetLabel')}
            </DialogDescription>
          </DialogHeader>
          <Select value={pickServerId} onValueChange={setPickServerId}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {servers.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name} ({s.ip}) · {s.status}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunPickAuto(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (runPickAuto) {
                  void executeRun(runPickAuto, pickServerId || undefined)
                  setRunPickAuto(null)
                }
              }}
            >
              <Play className="size-3.5" />
              {t('automations.runNow')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
