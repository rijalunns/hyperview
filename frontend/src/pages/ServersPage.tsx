import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import {
  Copy,
  LayoutGrid,
  List,
  Plus,
  Search,
  Terminal,
  TerminalSquare,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { apiFetch } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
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
import {
  AutonomyModeBadge,
  EnvBadge,
  ProviderBadge,
  ServerStatusBadge,
} from '@/components/shared/StatusBadge'
import { formatRelativeTime, formatUptime, getEffectiveMode } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { Env, ServerProvider, ServerStatus } from '@/types'

export function ServersPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const lang = useAppStore((s) => s.lang)
  const openAIDrawer = useAppStore((s) => s.openAIDrawer)

  const servers = useDataStore((s) => s.servers)
  const policy = useDataStore((s) => s.policy)
  const backendConnected = useDataStore((s) => s.backendConnected)
  const enrollMockServer = useDataStore((s) => s.enrollMockServer)
  const deleteServer = useDataStore((s) => s.deleteServer)

  const [search, setSearch] = useState('')
  const [envFilter, setEnvFilter] = useState<'all' | Env>('all')
  const [providerFilter, setProviderFilter] = useState<'all' | ServerProvider>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | ServerStatus>('all')
  const [view, setView] = useState<'card' | 'table'>('card')

  // Enroll Dialog
  const [enrollOpen, setEnrollOpen] = useState(false)
  const [newName, setNewName] = useState('vbox-ubuntu-01')
  const [newEnv, setNewEnv] = useState<Env>('lab')
  const [newProvider, setNewProvider] = useState<ServerProvider>('virtualbox')
  const [controlUrl, setControlUrl] = useState('http://192.168.1.3:8000')
  const [candidateHosts, setCandidateHosts] = useState<string[]>([])
  const [rustBinaryArches, setRustBinaryArches] = useState<string[]>([])
  const [agentVersion, setAgentVersion] = useState('0.2.0-rs')

  useEffect(() => {
    if (!enrollOpen || !backendConnected) return
    void apiFetch<{
      defaultHost: string
      candidateHosts: string[]
      port: number
      rustBinaryArches?: string[]
      agentVersion?: string
    }>('/api/agent/info')
      .then((info) => {
        setCandidateHosts(info.candidateHosts)
        setControlUrl(`http://${info.defaultHost}:${info.port}`)
        setRustBinaryArches(info.rustBinaryArches ?? [])
        if (info.agentVersion) setAgentVersion(info.agentVersion)
      })
      .catch(() => {})
  }, [enrollOpen, backendConnected])

  const cleanControlUrl = controlUrl.trim().replace(/\/+$/, '') || 'http://192.168.1.3:8000'
  const installCmd = `curl -sSL ${cleanControlUrl}/api/agent/install.sh | sudo bash -s -- --server ${cleanControlUrl} --name ${newName.trim() || 'vm-node'} --env ${newEnv} --provider ${newProvider}`

  const filtered = servers.filter((srv) => {
    if (envFilter !== 'all' && srv.env !== envFilter) return false
    if (providerFilter !== 'all' && srv.provider !== providerFilter) return false
    if (statusFilter !== 'all' && srv.status !== statusFilter) return false
    if (search.trim()) {
      const q = search.toLowerCase()
      const hit =
        srv.name.toLowerCase().includes(q) ||
        srv.hostname.toLowerCase().includes(q) ||
        srv.ip.toLowerCase().includes(q) ||
        srv.tags.some((tg) => tg.toLowerCase().includes(q))
      if (!hit) return false
    }
    return true
  })

  const handleSimulateEnroll = () => {
    const clean = newName.trim() || `node-${Date.now().toString().slice(-3)}`
    const created = enrollMockServer(clean, newEnv, newProvider)
    setEnrollOpen(false)
    toast.success(t('servers.enrollSuccess', { name: created.name }))
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('servers.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('servers.subtitle')}</p>
        </div>
        <Button onClick={() => setEnrollOpen(true)} className="gap-1.5">
          <Plus className="size-4" />
          {t('servers.addServer')}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('servers.searchPlaceholder')}
            className="pl-8"
          />
        </div>

        <Select value={envFilter} onValueChange={(v) => setEnvFilter(v as 'all' | Env)}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('servers.allEnv')}</SelectItem>
            <SelectItem value="production">{t('common.production')}</SelectItem>
            <SelectItem value="staging">{t('common.staging')}</SelectItem>
            <SelectItem value="lab">{t('common.lab')}</SelectItem>
          </SelectContent>
        </Select>

        <Select value={providerFilter} onValueChange={(v) => setProviderFilter(v as 'all' | ServerProvider)}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('servers.allProvider')}</SelectItem>
            <SelectItem value="proxmox">{t('common.proxmox')}</SelectItem>
            <SelectItem value="virtualbox">{t('common.virtualbox')}</SelectItem>
            <SelectItem value="vps">{t('common.vps')}</SelectItem>
            <SelectItem value="baremetal">{t('common.baremetal')}</SelectItem>
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | ServerStatus)}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('servers.allStatus')}</SelectItem>
            <SelectItem value="online">{t('common.online')}</SelectItem>
            <SelectItem value="warning">{t('common.warning')}</SelectItem>
            <SelectItem value="critical">{t('common.critical')}</SelectItem>
            <SelectItem value="offline">{t('common.offline')}</SelectItem>
          </SelectContent>
        </Select>

        <div className="flex rounded-md border border-border p-0.5">
          <Button
            variant={view === 'card' ? 'secondary' : 'ghost'}
            size="icon-sm"
            onClick={() => setView('card')}
            title={t('servers.cardView')}
          >
            <LayoutGrid className="size-4" />
          </Button>
          <Button
            variant={view === 'table' ? 'secondary' : 'ghost'}
            size="icon-sm"
            onClick={() => setView('table')}
            title={t('servers.tableView')}
          >
            <List className="size-4" />
          </Button>
        </div>
      </div>

      {/* Views */}
      {view === 'card' ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((srv) => {
            const eff = getEffectiveMode(srv, policy)
            return (
              <Card
                key={srv.id}
                className="group cursor-pointer transition hover:border-primary/50"
                onClick={() => navigate(`/servers/${srv.id}`)}
              >
                <CardContent className="space-y-3.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold group-hover:text-primary">{srv.name}</div>
                      <div className="truncate font-mono text-xs text-muted-foreground">{srv.ip}</div>
                    </div>
                    <ServerStatusBadge status={srv.status} />
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <EnvBadge env={srv.env} />
                    <ProviderBadge provider={srv.provider} />
                    <AutonomyModeBadge mode={eff.mode} />
                  </div>

                  <div className="text-xs text-muted-foreground">
                    {srv.os} · {srv.cpuCores} vCPU · {srv.ramTotalGb} GB
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <div>
                      <div className="mb-0.5 flex justify-between">
                        <span className="text-muted-foreground">CPU</span>
                        <span className="font-mono">{srv.metrics.cpu}%</span>
                      </div>
                      <Progress value={srv.metrics.cpu} className="h-1.5" />
                    </div>
                    <div>
                      <div className="mb-0.5 flex justify-between">
                        <span className="text-muted-foreground">RAM</span>
                        <span className="font-mono">{srv.metrics.ram}%</span>
                      </div>
                      <Progress value={srv.metrics.ram} className="h-1.5" />
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                    <span>
                      {t('servers.uptime')}: {formatUptime(srv.uptimeSec, lang)}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="xs"
                        variant="ghost"
                        className="h-6 gap-1 text-foreground hover:text-foreground"
                        onClick={(e) => {
                          e.stopPropagation()
                          openAIDrawer({ serverId: srv.id })
                        }}
                      >
                        <TerminalSquare className="size-3" />
                        {t('common.askAI')}
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        className="h-6 w-6 text-muted-foreground hover:text-destructive"
                        title={t('common.delete')}
                        onClick={(e) => {
                          e.stopPropagation()
                          void deleteServer(srv.id)
                        }}
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.server')}</TableHead>
                <TableHead>{t('common.status')}</TableHead>
                <TableHead>{t('servers.environment')}</TableHead>
                <TableHead>{t('servers.provider')}</TableHead>
                <TableHead>{t('servers.mode')}</TableHead>
                <TableHead>CPU</TableHead>
                <TableHead>RAM</TableHead>
                <TableHead>Disk</TableHead>
                <TableHead>{t('servers.lastSeen')}</TableHead>
                <TableHead className="text-right">{t('common.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((srv) => {
                const eff = getEffectiveMode(srv, policy)
                return (
                  <TableRow
                    key={srv.id}
                    className="cursor-pointer"
                    onClick={() => navigate(`/servers/${srv.id}`)}
                  >
                    <TableCell>
                      <div className="font-medium">{srv.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{srv.ip}</div>
                    </TableCell>
                    <TableCell>
                      <ServerStatusBadge status={srv.status} />
                    </TableCell>
                    <TableCell>
                      <EnvBadge env={srv.env} />
                    </TableCell>
                    <TableCell>
                      <ProviderBadge provider={srv.provider} />
                    </TableCell>
                    <TableCell>
                      <AutonomyModeBadge mode={eff.mode} />
                    </TableCell>
                    <TableCell className="font-mono text-xs">{srv.metrics.cpu}%</TableCell>
                    <TableCell className="font-mono text-xs">{srv.metrics.ram}%</TableCell>
                    <TableCell className="font-mono text-xs">{srv.metrics.disk}%</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatRelativeTime(srv.lastSeen, lang)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation()
                          openAIDrawer({ serverId: srv.id })
                        }}
                      >
                        <TerminalSquare className="size-3" />
                        {t('common.askAI')}
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      {/* Enroll New Agent Dialog */}
      <Dialog open={enrollOpen} onOpenChange={setEnrollOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('servers.enrollTitle')}</DialogTitle>
            <DialogDescription>{t('servers.enrollDesc')}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{t('servers.serverName')}</Label>
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>{t('servers.environment')}</Label>
                <Select value={newEnv} onValueChange={(v) => setNewEnv(v as Env)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="lab">{t('common.lab')}</SelectItem>
                    <SelectItem value="staging">{t('common.staging')}</SelectItem>
                    <SelectItem value="production">{t('common.production')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t('servers.provider')}</Label>
                <Select value={newProvider} onValueChange={(v) => setNewProvider(v as ServerProvider)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="virtualbox">{t('common.virtualbox')}</SelectItem>
                    <SelectItem value="proxmox">{t('common.proxmox')}</SelectItem>
                    <SelectItem value="vps">{t('common.vps')}</SelectItem>
                    <SelectItem value="baremetal">{t('common.baremetal')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>Control Plane URL</Label>
                {candidateHosts.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {candidateHosts.slice(0, 3).map((ip) => (
                      <button
                        key={ip}
                        type="button"
                        onClick={() => setControlUrl(`http://${ip}:8000`)}
                        className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:border-foreground/40 hover:text-foreground"
                      >
                        {ip}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <Input
                value={controlUrl}
                onChange={(e) => setControlUrl(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>{t('servers.commandLabel')}</Label>
                <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {rustBinaryArches.length > 0
                    ? `Rust v${agentVersion} (${rustBinaryArches.join(', ')})`
                    : 'Rust / Python fallback'}
                </span>
              </div>
              <div className="relative rounded-md border border-border bg-zinc-950 p-3 pr-10 font-mono text-xs text-emerald-400">
                <code className="break-all">{installCmd}</code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute right-2 top-2 text-zinc-400 hover:text-white"
                  onClick={() => {
                    void navigator.clipboard.writeText(installCmd)
                    toast.success(t('common.copied'))
                  }}
                >
                  <Copy className="size-3.5" />
                </Button>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEnrollOpen(false)}>
              {t('common.close')}
            </Button>
            <Button onClick={handleSimulateEnroll} className="gap-1.5">
              <Terminal className="size-4" />
              {t('servers.simulateEnroll')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
