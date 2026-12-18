import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileBarChart2,
  FileSearch,
  Globe,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Power,
  ScrollText,
  Server,
  Settings,
  ShieldAlert,
  Sun,
  Terminal,
  TerminalSquare,
  Workflow,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { AIConsoleDrawer } from '@/components/ai/AIConsoleDrawer'
import { ReauthDialog } from '@/components/shared/ReauthDialog'
import { AutonomyModeBadge } from '@/components/shared/StatusBadge'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'

interface NavItem {
  to: string
  labelKey: string
  icon: React.ComponentType<{ className?: string }>
  badge?: number
}

export function AppShell() {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()

  const theme = useAppStore((s) => s.theme)
  const lang = useAppStore((s) => s.lang)
  const user = useAppStore((s) => s.user)
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed)
  const toggleTheme = useAppStore((s) => s.toggleTheme)
  const toggleLang = useAppStore((s) => s.toggleLang)
  const toggleSidebar = useAppStore((s) => s.toggleSidebar)
  const toggleAIDrawer = useAppStore((s) => s.toggleAIDrawer)
  const logout = useAppStore((s) => s.logout)

  const policy = useDataStore((s) => s.policy)
  const backendConnected = useDataStore((s) => s.backendConnected)
  const bootstrap = useDataStore((s) => s.bootstrap)
  const toggleKillSwitch = useDataStore((s) => s.toggleKillSwitch)
  const tickMetrics = useDataStore((s) => s.tickMetrics)
  const incidents = useDataStore((s) => s.incidents)
  const approvals = useDataStore((s) => s.approvals)

  const [mobileOpen, setMobileOpen] = useState(false)
  const [killConfirmOpen, setKillConfirmOpen] = useState(false)

  const openIncidentsCount = incidents.filter((i) => !['resolved', 'ignored'].includes(i.status)).length
  const pendingApprovalsCount = approvals.filter((a) => a.status === 'pending').length

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  // Live telemetry polling (2s for near-realtime VM metrics)
  useEffect(() => {
    const id = setInterval(() => {
      tickMetrics()
    }, 2000)
    return () => clearInterval(id)
  }, [tickMetrics])

  // Ctrl+K / Cmd+K shortcut to toggle AI Console drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (location.pathname !== '/console') {
          toggleAIDrawer()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [location.pathname, toggleAIDrawer])

  const navGroups: { titleKey: string; items: NavItem[] }[] = [
    {
      titleKey: 'nav.groupMain',
      items: [
        { to: '/', labelKey: 'nav.overview', icon: LayoutDashboard },
        { to: '/servers', labelKey: 'nav.servers', icon: Server },
        { to: '/uptime', labelKey: 'nav.uptime', icon: Globe },
        { to: '/logs', labelKey: 'nav.logs', icon: FileSearch },
        { to: '/incidents', labelKey: 'nav.incidents', icon: AlertTriangle, badge: openIncidentsCount },
      ],
    },
    {
      titleKey: 'nav.groupAI',
      items: [
        { to: '/console', labelKey: 'nav.console', icon: TerminalSquare },
        { to: '/approvals', labelKey: 'nav.approvals', icon: CheckSquare, badge: pendingApprovalsCount },
        { to: '/jobs', labelKey: 'nav.jobs', icon: Terminal },
        { to: '/recipes', labelKey: 'nav.recipes', icon: BookOpen },
        { to: '/automations', labelKey: 'nav.automations', icon: Workflow },
        { to: '/reports', labelKey: 'nav.reports', icon: FileBarChart2 },
      ],
    },
    {
      titleKey: 'nav.groupSystem',
      items: [
        { to: '/alerts', labelKey: 'nav.alerts', icon: Bell },
        { to: '/audit', labelKey: 'nav.audit', icon: ScrollText },
        { to: '/settings', labelKey: 'nav.settings', icon: Settings },
      ],
    },
  ]

  const renderNav = (collapsed: boolean, onItemClick?: () => void) => (
    <div className="flex h-full flex-col">
      {/* Brand */}
      <div className={cn('flex h-14 items-center border-b border-sidebar-border px-3', collapsed ? 'justify-center' : 'justify-between')}>
        <NavLink to="/" onClick={onItemClick} className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Activity className="size-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight">{t('app.name')}</div>
              <div className="truncate text-[10px] text-muted-foreground">Ops &amp; Monitoring</div>
            </div>
          )}
        </NavLink>
      </div>

      {/* Nav links */}
      <div className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
        {navGroups.map((grp) => (
          <div key={grp.titleKey}>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                {t(grp.titleKey)}
              </div>
            )}
            <div className="space-y-0.5">
              {grp.items.map((item) => {
                const Icon = item.icon
                const link = (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={onItemClick}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                        collapsed && 'justify-center px-0',
                        isActive
                          ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                          : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
                      )
                    }
                  >
                    <Icon className="size-4 shrink-0" />
                    {!collapsed && <span className="flex-1 truncate">{t(item.labelKey)}</span>}
                    {!collapsed && item.badge !== undefined && item.badge > 0 && (
                      <Badge
                        variant="secondary"
                        className="h-5 min-w-5 justify-center bg-primary/15 px-1.5 text-[11px] font-semibold text-primary"
                      >
                        {item.badge}
                      </Badge>
                    )}
                  </NavLink>
                )

                if (collapsed) {
                  return (
                    <Tooltip key={item.to} delayDuration={100}>
                      <TooltipTrigger asChild>{link}</TooltipTrigger>
                      <TooltipContent side="right" className="flex items-center gap-2">
                        <span>{t(item.labelKey)}</span>
                        {item.badge !== undefined && item.badge > 0 && (
                          <span className="rounded bg-primary/20 px-1 text-[10px]">{item.badge}</span>
                        )}
                      </TooltipContent>
                    </Tooltip>
                  )
                }
                return link
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Footer collapse & demo tag */}
      <div className="border-t border-sidebar-border p-2.5">
        {!collapsed && (
          <div className="mb-2 flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[10.5px] text-muted-foreground">
            <span
              className={cn(
                'size-1.5 rounded-full',
                backendConnected ? 'bg-emerald-500' : 'bg-amber-500',
              )}
            />
            <span>
              {backendConnected
                ? lang === 'id'
                  ? 'Backend FastAPI Aktif'
                  : 'FastAPI Backend Live'
                : t('app.demoBadge')}
            </span>
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          onClick={toggleSidebar}
          className={cn('hidden w-full lg:flex', collapsed ? 'justify-center px-0' : 'justify-between')}
        >
          {!collapsed && <span className="text-xs text-muted-foreground">v0.1.0</span>}
          {collapsed ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
        </Button>
      </div>
    </div>
  )

  const handleKillSwitchClick = () => {
    if (policy.killSwitch) {
      toggleKillSwitch(false)
      toast.success(lang === 'id' ? 'Kill Switch dinonaktifkan' : 'Kill Switch disabled')
    } else {
      setKillConfirmOpen(true)
    }
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background text-foreground print:block print:h-auto print:overflow-visible">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden shrink-0 border-r border-sidebar-border bg-sidebar transition-all duration-200 lg:block print:hidden',
          sidebarCollapsed ? 'w-16' : 'w-60',
        )}
      >
        {renderNav(sidebarCollapsed)}
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden print:block print:overflow-visible">
        {/* Topbar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3 sm:px-6 print:hidden">
          <div className="flex items-center gap-2">
            {/* Mobile menu trigger */}
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="lg:hidden">
                  <Menu className="size-4" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-64 bg-sidebar p-0">
                {renderNav(false, () => setMobileOpen(false))}
              </SheetContent>
            </Sheet>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="hidden items-center gap-2 rounded-lg border border-border/70 bg-background/70 px-2.5 py-1 text-xs transition hover:border-primary/40 sm:flex"
            >
              <span className="text-muted-foreground">{t('topbar.modeLabel')}:</span>
              <AutonomyModeBadge mode={policy.globalMode} />
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Kill Switch */}
            <Button
              size="sm"
              variant={policy.killSwitch ? 'destructive' : 'outline'}
              onClick={handleKillSwitchClick}
              className={cn(
                'h-8 gap-1.5 text-xs',
                !policy.killSwitch && 'border-red-500/30 text-red-500 hover:bg-red-500/10 hover:text-red-400',
              )}
            >
              <Power className="size-3.5" />
              <span className="hidden md:inline">
                {policy.killSwitch ? t('topbar.killSwitchActive') : t('topbar.killSwitch')}
              </span>
            </Button>

            {/* AI Console Drawer Toggle */}
            {location.pathname !== '/console' && (
              <Button
                size="sm"
                variant="default"
                onClick={toggleAIDrawer}
                className="h-8 gap-1.5 text-xs"
              >
                <TerminalSquare className="size-3.5" />
                <span>{t('topbar.openConsole')}</span>
                <kbd className="hidden rounded bg-primary-foreground/15 px-1 font-mono text-[10px] sm:inline">⌘K</kbd>
              </Button>
            )}

            {/* Language toggle */}
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleLang}
              className="h-8 gap-1 px-2 text-xs font-semibold"
              title={t('topbar.language')}
            >
              <Languages className="size-3.5" />
              <span className="uppercase">{lang}</span>
            </Button>

            {/* Theme toggle */}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={toggleTheme}
              title={t('topbar.theme')}
            >
              {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>

            {/* User Menu */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-8 gap-2 px-1.5">
                  <Avatar className="size-6">
                    <AvatarFallback className="bg-primary/20 text-[11px] font-semibold text-primary">
                      AD
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden text-xs font-medium sm:inline">{user.username}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuLabel className="text-xs">
                  <div>{user.username}</div>
                  <div className="font-normal text-muted-foreground">{user.email}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate('/settings')}>
                  <Settings className="size-4" />
                  {t('nav.settings')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    logout()
                    navigate('/login')
                  }}
                  className="text-destructive focus:text-destructive"
                >
                  <LogOut className="size-4" />
                  {t('common.logout')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Global Kill Switch Banner */}
        {policy.killSwitch && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-red-500/40 bg-red-500/15 px-4 py-2 text-xs font-medium text-red-400 print:hidden">
            <div className="flex items-center gap-2">
              <ShieldAlert className="size-4 shrink-0" />
              <span>{t('topbar.killSwitchBanner')}</span>
            </div>
            <Button
              size="xs"
              variant="destructive"
              onClick={() => {
                toggleKillSwitch(false)
                toast.success(lang === 'id' ? 'Kill Switch dinonaktifkan' : 'Kill Switch disabled')
              }}
            >
              {t('topbar.killSwitchResume')}
            </Button>
          </div>
        )}

        {/* Routed Page Content */}
        <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 print:overflow-visible print:p-0">
          <Outlet />
        </main>
      </div>

      {/* Kill Switch Confirm Dialog */}
      <AlertDialog open={killConfirmOpen} onOpenChange={setKillConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('topbar.killSwitchConfirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('topbar.killSwitchConfirmDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                toggleKillSwitch(true)
                toast.error(t('topbar.killSwitchActive'))
              }}
            >
              {t('topbar.killSwitch')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AIConsoleDrawer />
      <ReauthDialog />
    </div>
  )
}
