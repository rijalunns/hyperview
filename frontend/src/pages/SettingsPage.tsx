import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { apiFetch } from '@/api/client'
import {
  Bot,
  Check,
  Cpu,
  Eye,
  EyeOff,
  Handshake,
  Languages,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
  UserCog,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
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
import { AIProviderDialog } from '@/components/ai/AIProviderDialog'
import { EnvBadge, RiskBadge } from '@/components/shared/StatusBadge'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type {
  AIProvider,
  ApprovalRule,
  AutonomyMode,
  Env,
  NotificationEvent,
  RiskLevel,
} from '@/types'

export function SettingsPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const lang = useAppStore((s) => s.lang)
  const theme = useAppStore((s) => s.theme)
  const setLang = useAppStore((s) => s.setLang)
  const setTheme = useAppStore((s) => s.setTheme)
  const requestReauth = useAppStore((s) => s.requestReauth)

  const policy = useDataStore((s) => s.policy)
  const setGlobalMode = useDataStore((s) => s.setGlobalMode)
  const setEnvMode = useDataStore((s) => s.setEnvMode)
  const setSupervisedRule = useDataStore((s) => s.setSupervisedRule)
  const updatePolicyLimits = useDataStore((s) => s.updatePolicyLimits)
  const toggleKillSwitch = useDataStore((s) => s.toggleKillSwitch)

  const aiProviders = useDataStore((s) => s.aiProviders)
  const deleteAIProvider = useDataStore((s) => s.deleteAIProvider)
  const setDefaultAIProvider = useDataStore((s) => s.setDefaultAIProvider)
  const testAIProvider = useDataStore((s) => s.testAIProvider)

  const notificationChannels = useDataStore((s) => s.notificationChannels)
  const updateNotificationChannel = useDataStore((s) => s.updateNotificationChannel)
  const testNotificationChannel = useDataStore((s) => s.testNotificationChannel)

  // Provider dialog state
  const [provOpen, setProvOpen] = useState(false)
  const [editingProv, setEditingProv] = useState<AIProvider | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [testingChId, setTestingChId] = useState<string | null>(null)
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({})
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [savingPw, setSavingPw] = useState(false)

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!curPw || newPw.trim().length < 6) return
    setSavingPw(true)
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: curPw, newPassword: newPw.trim() }),
      })
      setCurPw('')
      setNewPw('')
      toast.success(t('common.saved'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update password')
    } finally {
      setSavingPw(false)
    }
  }

  const toggleSecret = (key: string) =>
    setRevealedSecrets((prev) => ({ ...prev, [key]: !prev[key] }))

  const handleTestChannel = async (channelId: string) => {
    setTestingChId(channelId)
    try {
      const res = await testNotificationChannel(channelId)
      if (res.ok) toast.success(res.detail || t('settings.testSuccess'))
      else toast.error(res.detail)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Test failed')
    } finally {
      setTestingChId(null)
    }
  }

  const activeTab = searchParams.get('tab') || 'policy'

  const handleGlobalModeSelect = (mode: AutonomyMode) => {
    if (mode === 'autonomous') {
      requestReauth({
        title: t('reauth.title'),
        description:
          lang === 'id'
            ? 'Mengaktifkan mode Full Access secara global membutuhkan verifikasi 2FA.'
            : 'Enabling global Full Access mode requires 2FA verification.',
        onConfirm: () => {
          setGlobalMode('autonomous')
          toast.success(t('common.saved'))
        },
      })
      return
    }
    setGlobalMode(mode)
    toast.success(t('common.saved'))
  }

  const handleEnvModeChange = (env: Env, value: string) => {
    const mode = value === '__inherit__' ? null : (value as AutonomyMode)
    if (mode === 'autonomous') {
      requestReauth({
        title: t('reauth.title'),
        description:
          lang === 'id'
            ? `Mengaktifkan Full Access untuk environment ${env}.`
            : `Enabling Full Access for ${env} environment.`,
        onConfirm: () => {
          setEnvMode(env, 'autonomous')
          toast.success(t('common.saved'))
        },
      })
      return
    }
    setEnvMode(env, mode)
    toast.success(t('common.saved'))
  }

  const handleTestProvider = async (id: string) => {
    setTestingId(id)
    try {
      const res = await testAIProvider(id)
      toast.success(
        lang === 'id'
          ? `Koneksi OK (${res.latencyMs}ms) · Tool Calling didukung`
          : `Connection OK (${res.latencyMs}ms) · Tool Calling supported`,
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Test failed')
    } finally {
      setTestingId(null)
    }
  }

  const modeCards: { id: AutonomyMode; icon: React.ComponentType<{ className?: string }>; titleKey: string; descKey: string }[] = [
    { id: 'manual', icon: UserCog, titleKey: 'modes.manualFull', descKey: 'modes.manualDesc' },
    { id: 'supervised', icon: Handshake, titleKey: 'modes.supervisedFull', descKey: 'modes.supervisedDesc' },
    { id: 'autonomous', icon: Bot, titleKey: 'modes.autonomousFull', descKey: 'modes.autonomousDesc' },
  ]

  const tgChannel = notificationChannels.find((c) => c.type === 'telegram')
  const emailChannel = notificationChannels.find((c) => c.type === 'email')
  const whatsappChannel = notificationChannels.find((c) => c.type === 'whatsapp')
  const discordChannel = notificationChannels.find((c) => c.type === 'discord')
  const allNotifEvents: NotificationEvent[] = ['incident', 'approval', 'ai_action', 'report', 'agent_offline']

  const renderEventCheckboxes = (ch: { id: string; events: NotificationEvent[] }) => (
    <div className="space-y-1.5 pt-1">
      <Label className="text-xs">Events</Label>
      <div className="flex flex-wrap gap-3">
        {allNotifEvents.map((ev) => {
          const checked = ch.events.includes(ev)
          return (
            <label key={ev} className="flex items-center gap-1.5 text-xs">
              <Checkbox
                checked={checked}
                onCheckedChange={(chk) => {
                  const next = chk
                    ? [...ch.events, ev]
                    : ch.events.filter((x) => x !== ev)
                  updateNotificationChannel(ch.id, { events: next })
                }}
              />
              <span>{ev}</span>
            </label>
          )
        })}
      </div>
    </div>
  )

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{t('settings.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('settings.subtitle')}</p>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => setSearchParams(v === 'policy' ? {} : { tab: v })}
      >
        <TabsList className="flex-wrap">
          <TabsTrigger value="policy">{t('settings.tabs.policy')}</TabsTrigger>
          <TabsTrigger value="providers">{t('settings.tabs.providers')}</TabsTrigger>
          <TabsTrigger value="notifications">{t('settings.tabs.notifications')}</TabsTrigger>
          <TabsTrigger value="general">{t('settings.tabs.general')}</TabsTrigger>
        </TabsList>

        {/* POLICY & MODES */}
        <TabsContent value="policy" className="mt-5 space-y-5">
          {/* Global Autonomy Mode */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('settings.globalMode')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-3">
              {modeCards.map((mc) => {
                const Icon = mc.icon
                const active = policy.globalMode === mc.id
                return (
                  <button
                    key={mc.id}
                    type="button"
                    onClick={() => handleGlobalModeSelect(mc.id)}
                    className={cn(
                      'flex flex-col items-start rounded-xl border p-4 text-left transition',
                      active
                        ? 'border-primary bg-primary/10 ring-1 ring-primary'
                        : 'border-border hover:border-primary/40 hover:bg-accent/40',
                    )}
                  >
                    <div className="flex w-full items-center justify-between">
                      <Icon className={cn('size-5', active ? 'text-primary' : 'text-muted-foreground')} />
                      {active && <Check className="size-4 text-primary" />}
                    </div>
                    <div className="mt-3 text-sm font-semibold">{t(mc.titleKey)}</div>
                    <p className="mt-1 text-xs text-muted-foreground">{t(mc.descKey)}</p>
                  </button>
                )
              })}
            </CardContent>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Env overrides */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t('settings.envOverrides')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(['production', 'staging', 'lab'] as Env[]).map((env) => (
                  <div key={env} className="flex items-center justify-between gap-3">
                    <EnvBadge env={env} />
                    <Select
                      value={policy.envModes[env] ?? '__inherit__'}
                      onValueChange={(v) => handleEnvModeChange(env, v)}
                    >
                      <SelectTrigger className="w-56">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__inherit__">{t('common.inherit')}</SelectItem>
                        <SelectItem value="manual">{t('modes.manualFull')}</SelectItem>
                        <SelectItem value="supervised">{t('modes.supervisedFull')}</SelectItem>
                        <SelectItem value="autonomous">{t('modes.autonomousFull')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Supervised Risk Matrix */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t('settings.supervisedMatrix')}</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('common.risk')}</TableHead>
                      <TableHead className="text-right">Policy</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(['read', 'low', 'medium', 'high'] as RiskLevel[]).map((risk) => (
                      <TableRow key={risk}>
                        <TableCell>
                          <RiskBadge risk={risk} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Select
                            value={policy.supervisedMatrix[risk]}
                            disabled={risk === 'read'}
                            onValueChange={(v) => {
                              setSupervisedRule(risk, v as ApprovalRule)
                              toast.success(t('common.saved'))
                            }}
                          >
                            <SelectTrigger className="ml-auto h-8 w-44">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="auto">{t('settings.auto')}</SelectItem>
                              <SelectItem value="approval">{t('settings.requireApproval')}</SelectItem>
                              <SelectItem value="deny">{t('settings.denyAction')}</SelectItem>
                            </SelectContent>
                          </Select>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          {/* Safety Limits & Hard Deny */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldAlert className="size-4 text-red-400" />
                {t('settings.safetyLimits')}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('settings.rateLimit')}</Label>
                  <Input
                    type="number"
                    value={policy.rateLimitPerHour}
                    onChange={(e) =>
                      updatePolicyLimits({ rateLimitPerHour: Math.max(1, Number(e.target.value) || 1) })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('settings.circuitBreaker')}</Label>
                  <Input
                    type="number"
                    value={policy.circuitBreakerFailures}
                    onChange={(e) =>
                      updatePolicyLimits({ circuitBreakerFailures: Math.max(1, Number(e.target.value) || 1) })
                    }
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-border/60 pt-3">
                <Label className="text-sm">{t('settings.autoSnapshot')}</Label>
                <Switch
                  checked={policy.autoSnapshotBeforeHigh}
                  onCheckedChange={(v) => updatePolicyLimits({ autoSnapshotBeforeHigh: v })}
                />
              </div>

              <div className="flex items-center justify-between border-t border-border/60 pt-3">
                <Label className="text-sm text-red-400">{t('topbar.killSwitch')}</Label>
                <Switch checked={policy.killSwitch} onCheckedChange={(v) => toggleKillSwitch(v)} />
              </div>

              <div className="rounded-lg border border-red-500/25 bg-red-500/5 p-3">
                <div className="mb-2 text-xs font-semibold text-red-400">
                  {t('settings.hardDenyTitle')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {policy.hardDeny.map((item) => (
                    <Badge key={item} variant="outline" className="border-red-500/30 font-mono text-[11px] text-red-400">
                      {item}
                    </Badge>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* LLM PROVIDERS */}
        <TabsContent value="providers" className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">{t('settings.providersTitle')}</h2>
              <p className="text-xs text-muted-foreground">{t('settings.providersDesc')}</p>
            </div>
            <Button
              onClick={() => {
                setEditingProv(null)
                setProvOpen(true)
              }}
              className="gap-1.5"
            >
              <Plus className="size-4" />
              {t('settings.addProvider')}
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {aiProviders.map((prov) => (
              <Card key={prov.id} className={cn(prov.isDefault && 'border-foreground/30')}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base">
                        <Cpu className="size-4 text-muted-foreground" />
                        {prov.name}
                        {prov.isDefault && (
                          <Badge className="text-[10px]">{t('settings.defaultBadge')}</Badge>
                        )}
                      </CardTitle>
                      <CardDescription className="mt-1 font-mono text-xs">{prov.model}</CardDescription>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className={
                          prov.hasApiKey
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'border-border text-muted-foreground'
                        }
                      >
                        {prov.hasApiKey ? t('settings.tokenActive') : t('settings.tokenDemo')}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={
                          prov.status === 'ok'
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : prov.status === 'error'
                              ? 'border-red-500/30 bg-red-500/10 text-red-500'
                              : 'border-border text-muted-foreground'
                        }
                      >
                        {prov.status.toUpperCase()}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1 text-muted-foreground">
                    <div>Endpoint: <code className="font-mono text-foreground">{prov.baseUrl}</code></div>
                    <div>API Key: <code className="font-mono text-foreground">{prov.apiKeyMasked}</code></div>
                    <div>
                      {t('settings.toolSupport')}:{' '}
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">
                        {prov.supportsTools ? 'Supported' : 'Chat only'}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-border/60 bg-muted/30 p-2.5">
                    <div>
                      <div className="text-[11px] text-muted-foreground">{t('settings.tokensToday')}</div>
                      <div className="font-mono font-semibold tabular-nums">{formatNumber(prov.tokensToday)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">{t('settings.costToday')}</div>
                      <div className="font-mono font-semibold tabular-nums">${prov.costTodayUsd.toFixed(2)}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={testingId === prov.id}
                        onClick={() => void handleTestProvider(prov.id)}
                      >
                        {testingId === prov.id && <Loader2 className="size-3 animate-spin" />}
                        {t('settings.testConnection')}
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setEditingProv(prov)
                          setProvOpen(true)
                        }}
                      >
                        <Pencil className="size-3" />
                        {t('common.edit')}
                      </Button>
                      {!prov.isDefault && (
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => {
                            setDefaultAIProvider(prov.id)
                            toast.success(t('common.saved'))
                          }}
                        >
                          {t('settings.setDefault')}
                        </Button>
                      )}
                    </div>
                    {!prov.isDefault && (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => deleteAIProvider(prov.id)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* NOTIFICATIONS */}
        <TabsContent value="notifications" className="mt-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold">{t('settings.notifTitle')}</h2>
            <p className="text-xs text-muted-foreground">{t('settings.notifDesc')}</p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {tgChannel && (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Send className="size-4 text-muted-foreground" />
                      Telegram Bot
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Alerts, approval buttons, /stop_ai
                    </CardDescription>
                  </div>
                  <Switch
                    checked={tgChannel.enabled}
                    onCheckedChange={(v) => updateNotificationChannel(tgChannel.id, { enabled: v })}
                  />
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <Label className="text-xs">Bot Token</Label>
                    <div className="relative">
                      <Input
                        type={revealedSecrets.tgToken ? 'text' : 'password'}
                        value={tgChannel.config.botToken ?? ''}
                        onChange={(e) =>
                          updateNotificationChannel(tgChannel.id, {
                            config: { ...tgChannel.config, botToken: e.target.value },
                          })
                        }
                        className="pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => toggleSecret('tgToken')}
                        className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground"
                        aria-label="Toggle Bot Token visibility"
                      >
                        {revealedSecrets.tgToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Admin Chat ID</Label>
                    <Input
                      value={tgChannel.config.chatId ?? ''}
                      onChange={(e) =>
                        updateNotificationChannel(tgChannel.id, {
                          config: { ...tgChannel.config, chatId: e.target.value },
                        })
                      }
                      className="font-mono text-xs"
                    />
                  </div>

                  {renderEventCheckboxes(tgChannel)}

                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    disabled={testingChId === tgChannel.id}
                    onClick={() => void handleTestChannel(tgChannel.id)}
                  >
                    {testingChId === tgChannel.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                    {t('settings.testSend')}
                  </Button>
                </CardContent>
              </Card>
            )}

            {emailChannel && (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Mail className="size-4 text-muted-foreground" />
                      Gmail / Email SMTP
                    </CardTitle>
                    <CardDescription className="text-xs">{t('settings.gmailDesc')}</CardDescription>
                  </div>
                  <Switch
                    checked={emailChannel.enabled}
                    onCheckedChange={(v) => updateNotificationChannel(emailChannel.id, { enabled: v })}
                  />
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2 space-y-1">
                      <Label className="text-xs">SMTP Host</Label>
                      <Input
                        value={emailChannel.config.smtpHost ?? 'smtp.gmail.com'}
                        onChange={(e) =>
                          updateNotificationChannel(emailChannel.id, {
                            config: { ...emailChannel.config, smtpHost: e.target.value },
                          })
                        }
                        className="font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Port</Label>
                      <Input
                        value={emailChannel.config.smtpPort ?? '587'}
                        onChange={(e) =>
                          updateNotificationChannel(emailChannel.id, {
                            config: { ...emailChannel.config, smtpPort: e.target.value },
                          })
                        }
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Gmail Address</Label>
                    <Input
                      type="email"
                      placeholder="admin@gmail.com"
                      value={emailChannel.config.username ?? ''}
                      onChange={(e) =>
                        updateNotificationChannel(emailChannel.id, {
                          config: { ...emailChannel.config, username: e.target.value },
                        })
                      }
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">App Password</Label>
                    <div className="relative">
                      <Input
                        type={revealedSecrets.gmailPw ? 'text' : 'password'}
                        placeholder="xxxx xxxx xxxx xxxx"
                        value={emailChannel.config.appPassword ?? ''}
                        onChange={(e) =>
                          updateNotificationChannel(emailChannel.id, {
                            config: { ...emailChannel.config, appPassword: e.target.value },
                          })
                        }
                        className="pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => toggleSecret('gmailPw')}
                        className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground"
                        aria-label="Toggle App Password visibility"
                      >
                        {revealedSecrets.gmailPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{t('settings.gmailHint')}</p>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Recipient Email</Label>
                    <Input
                      type="email"
                      placeholder="ops@yourdomain.com (blank = sender)"
                      value={emailChannel.config.toEmail ?? ''}
                      onChange={(e) =>
                        updateNotificationChannel(emailChannel.id, {
                          config: { ...emailChannel.config, toEmail: e.target.value },
                        })
                      }
                      className="font-mono text-xs"
                    />
                  </div>

                  {renderEventCheckboxes(emailChannel)}

                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    disabled={testingChId === emailChannel.id}
                    onClick={() => void handleTestChannel(emailChannel.id)}
                  >
                    {testingChId === emailChannel.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                    {t('settings.testSend')}
                  </Button>
                </CardContent>
              </Card>
            )}

            {whatsappChannel && (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <MessageCircle className="size-4 text-muted-foreground" />
                      WhatsApp
                    </CardTitle>
                    <CardDescription className="text-xs">{t('settings.whatsappDesc')}</CardDescription>
                  </div>
                  <Switch
                    checked={whatsappChannel.enabled}
                    onCheckedChange={(v) => updateNotificationChannel(whatsappChannel.id, { enabled: v })}
                  />
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Provider</Label>
                      <Select
                        value={whatsappChannel.config.provider ?? 'fonnte'}
                        onValueChange={(v) =>
                          updateNotificationChannel(whatsappChannel.id, {
                            config: { ...whatsappChannel.config, provider: v },
                          })
                        }
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="fonnte">Fonnte</SelectItem>
                          <SelectItem value="waha">WAHA (Self-Hosted)</SelectItem>
                          <SelectItem value="callmebot">CallMeBot</SelectItem>
                          <SelectItem value="webhook">Custom Webhook</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Phone / Target</Label>
                      <Input
                        placeholder="6281234567890"
                        value={whatsappChannel.config.phone ?? ''}
                        onChange={(e) =>
                          updateNotificationChannel(whatsappChannel.id, {
                            config: { ...whatsappChannel.config, phone: e.target.value },
                          })
                        }
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{t('settings.whatsappHint')}</p>

                  <div className="space-y-1">
                    <Label className="text-xs">API Token / Key</Label>
                    <div className="relative">
                      <Input
                        type={revealedSecrets.waToken ? 'text' : 'password'}
                        value={whatsappChannel.config.apiToken ?? ''}
                        onChange={(e) =>
                          updateNotificationChannel(whatsappChannel.id, {
                            config: { ...whatsappChannel.config, apiToken: e.target.value },
                          })
                        }
                        className="pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => toggleSecret('waToken')}
                        className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground"
                        aria-label="Toggle WA Token visibility"
                      >
                        {revealedSecrets.waToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                  </div>

                  {['waha', 'webhook'].includes(whatsappChannel.config.provider ?? 'fonnte') && (
                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2 space-y-1">
                        <Label className="text-xs">API URL</Label>
                        <Input
                          placeholder="http://localhost:3000"
                          value={whatsappChannel.config.apiUrl ?? ''}
                          onChange={(e) =>
                            updateNotificationChannel(whatsappChannel.id, {
                              config: { ...whatsappChannel.config, apiUrl: e.target.value },
                            })
                          }
                          className="font-mono text-xs"
                        />
                      </div>
                      {(whatsappChannel.config.provider ?? 'fonnte') === 'waha' && (
                        <div className="space-y-1">
                          <Label className="text-xs">Session</Label>
                          <Input
                            value={whatsappChannel.config.session ?? 'default'}
                            onChange={(e) =>
                              updateNotificationChannel(whatsappChannel.id, {
                                config: { ...whatsappChannel.config, session: e.target.value },
                              })
                            }
                            className="font-mono text-xs"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {renderEventCheckboxes(whatsappChannel)}

                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    disabled={testingChId === whatsappChannel.id}
                    onClick={() => void handleTestChannel(whatsappChannel.id)}
                  >
                    {testingChId === whatsappChannel.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                    {t('settings.testSend')}
                  </Button>
                </CardContent>
              </Card>
            )}

            {discordChannel && (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <MessageSquare className="size-4 text-muted-foreground" />
                      Discord Webhook
                    </CardTitle>
                    <CardDescription className="text-xs">{t('settings.discordDesc')}</CardDescription>
                  </div>
                  <Switch
                    checked={discordChannel.enabled}
                    onCheckedChange={(v) => updateNotificationChannel(discordChannel.id, { enabled: v })}
                  />
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <Label className="text-xs">Webhook URL</Label>
                    <div className="relative">
                      <Input
                        type={revealedSecrets.discordUrl ? 'text' : 'password'}
                        placeholder="https://discord.com/api/webhooks/..."
                        value={discordChannel.config.webhookUrl ?? ''}
                        onChange={(e) =>
                          updateNotificationChannel(discordChannel.id, {
                            config: { ...discordChannel.config, webhookUrl: e.target.value },
                          })
                        }
                        className="pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => toggleSecret('discordUrl')}
                        className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground"
                        aria-label="Toggle Discord Webhook visibility"
                      >
                        {revealedSecrets.discordUrl ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{t('settings.discordHint')}</p>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Bot Display Name</Label>
                    <Input
                      value={discordChannel.config.username ?? 'HyperView Alerts'}
                      onChange={(e) =>
                        updateNotificationChannel(discordChannel.id, {
                          config: { ...discordChannel.config, username: e.target.value },
                        })
                      }
                      className="font-mono text-xs"
                    />
                  </div>

                  {renderEventCheckboxes(discordChannel)}

                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    disabled={testingChId === discordChannel.id}
                    onClick={() => void handleTestChannel(discordChannel.id)}
                  >
                    {testingChId === discordChannel.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                    {t('settings.testSend')}
                  </Button>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>

        {/* GENERAL & SECURITY */}
        <TabsContent value="general" className="mt-5 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('settings.generalTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm">
                  <Languages className="size-4 text-muted-foreground" />
                  <span>{t('settings.langSetting')}</span>
                </div>
                <Select value={lang} onValueChange={(v) => setLang(v as 'id' | 'en')}>
                  <SelectTrigger className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="id">Bahasa Indonesia</SelectItem>
                    <SelectItem value="en">English</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
                <div className="flex items-center gap-2 text-sm">
                  {theme === 'dark' ? (
                    <Moon className="size-4 text-muted-foreground" />
                  ) : (
                    <Sun className="size-4 text-muted-foreground" />
                  )}
                  <span>{t('settings.themeSetting')}</span>
                </div>
                <Select value={theme} onValueChange={(v) => setTheme(v as 'dark' | 'light')}>
                  <SelectTrigger className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="dark">{t('settings.dark')}</SelectItem>
                    <SelectItem value="light">{t('settings.light')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-500" />
                <div>
                  <div className="text-sm font-semibold">{t('settings.twoFaTitle')}</div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{t('settings.twoFaDesc')}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('settings.changePasswordTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleChangePassword(e)} className="grid max-w-md gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">{t('settings.currentPassword')}</Label>
                  <Input
                    type="password"
                    value={curPw}
                    onChange={(e) => setCurPw(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">{t('settings.newPassword')}</Label>
                  <Input
                    type="password"
                    minLength={6}
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Button type="submit" size="sm" disabled={savingPw}>
                    {savingPw && <Loader2 className="size-3.5 animate-spin" />}
                    {t('settings.updatePassword')}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <AIProviderDialog
        open={provOpen}
        onOpenChange={setProvOpen}
        editingProvider={editingProv}
      />
    </div>
  )
}
