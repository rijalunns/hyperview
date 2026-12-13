import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type {
  ApprovalStatus,
  AutonomyMode,
  Env,
  IncidentStatus,
  JobStatus,
  PolicyDecision,
  RiskLevel,
  ServerProvider,
  ServerStatus,
  Severity,
} from '@/types'

export function ServerStatusBadge({ status }: { status: ServerStatus }) {
  const { t } = useTranslation()
  const dot: Record<ServerStatus, string> = {
    online: 'bg-emerald-500',
    warning: 'bg-amber-500',
    critical: 'bg-red-500',
    offline: 'bg-zinc-500',
  }
  return (
    <Badge
      variant="outline"
      className="gap-1.5 border-border bg-transparent font-normal text-foreground"
    >
      <span className={cn('size-1.5 rounded-full', dot[status])} />
      {t(`common.${status}`)}
    </Badge>
  )
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const { t } = useTranslation()
  const styles: Record<Severity, string> = {
    info: 'border-border bg-muted text-muted-foreground',
    warning: 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400',
    critical: 'border-red-500/25 bg-red-500/10 text-red-600 dark:text-red-400',
  }
  return (
    <Badge variant="outline" className={cn('font-normal', styles[severity])}>
      {t(`common.${severity}`)}
    </Badge>
  )
}

export function RiskBadge({ risk }: { risk: RiskLevel }) {
  const { t } = useTranslation()
  const styles: Record<RiskLevel, string> = {
    read: 'border-border bg-transparent text-muted-foreground',
    low: 'border-border bg-transparent text-emerald-600 dark:text-emerald-400',
    medium: 'border-border bg-transparent text-amber-600 dark:text-amber-400',
    high: 'border-border bg-transparent text-red-600 dark:text-red-400',
  }
  return (
    <Badge variant="outline" className={cn('font-normal', styles[risk])}>
      {t(`common.${risk}`)}
    </Badge>
  )
}

export function AutonomyModeBadge({ mode }: { mode: AutonomyMode }) {
  const { t } = useTranslation()
  const dot: Record<AutonomyMode, string> = {
    manual: 'bg-zinc-400',
    supervised: 'bg-amber-500',
    autonomous: 'bg-emerald-500',
  }
  return (
    <Badge variant="outline" className="gap-1.5 border-border bg-muted/60 font-normal text-foreground">
      <span className={cn('size-1.5 rounded-full', dot[mode])} />
      {t(`modes.${mode}`)}
    </Badge>
  )
}

export function EnvBadge({ env }: { env: Env }) {
  const { t } = useTranslation()
  const styles: Record<Env, string> = {
    production: 'border-border text-foreground font-medium',
    staging: 'border-border text-muted-foreground font-normal',
    lab: 'border-border/70 text-muted-foreground font-normal',
  }
  return (
    <Badge variant="outline" className={cn('text-[11px]', styles[env])}>
      {t(`common.${env}`)}
    </Badge>
  )
}

export function ProviderBadge({ provider }: { provider: ServerProvider }) {
  const { t } = useTranslation()
  return (
    <Badge variant="secondary" className="text-[11px] font-normal">
      {t(`common.${provider}`)}
    </Badge>
  )
}

export function PolicyDecisionBadge({ decision }: { decision: PolicyDecision }) {
  const { t } = useTranslation()
  const styles: Record<PolicyDecision, string> = {
    ALLOW: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    REQUIRE_APPROVAL: 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400',
    DENY: 'border-red-500/25 bg-red-500/10 text-red-600 dark:text-red-400',
  }
  return (
    <Badge variant="outline" className={cn('font-mono text-[10px] font-normal', styles[decision])}>
      {t(`common.${decision.toLowerCase()}`)}
    </Badge>
  )
}

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  const { t } = useTranslation()
  const styles: Record<IncidentStatus, string> = {
    open: 'border-red-500/25 bg-red-500/10 text-red-600 dark:text-red-400',
    investigating: 'border-border bg-muted text-foreground',
    waiting_approval: 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400',
    resolved: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    ignored: 'border-border bg-transparent text-muted-foreground',
  }
  return (
    <Badge variant="outline" className={cn('font-normal', styles[status])}>
      {t(`common.${status}`)}
    </Badge>
  )
}

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const { t } = useTranslation()
  const styles: Record<JobStatus, string> = {
    queued: 'border-border bg-transparent text-muted-foreground',
    running: 'border-border bg-muted text-foreground',
    success: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    failed: 'border-red-500/25 bg-red-500/10 text-red-600 dark:text-red-400',
    rolled_back: 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  }
  return (
    <Badge variant="outline" className={cn('font-normal', styles[status])}>
      {t(`common.${status}`)}
    </Badge>
  )
}

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  const { t } = useTranslation()
  const styles: Record<ApprovalStatus, string> = {
    pending: 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400',
    approved: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    rejected: 'border-red-500/25 bg-red-500/10 text-red-600 dark:text-red-400',
    expired: 'border-border bg-transparent text-muted-foreground',
  }
  return (
    <Badge variant="outline" className={cn('font-normal', styles[status])}>
      {t(`common.${status}`)}
    </Badge>
  )
}
