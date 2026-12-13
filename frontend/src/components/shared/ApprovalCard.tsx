import { useTranslation } from 'react-i18next'
import { Check, RotateCcw, Server as ServerIcon, ShieldCheck, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import {
  ApprovalStatusBadge,
  EnvBadge,
  RiskBadge,
} from '@/components/shared/StatusBadge'
import { formatRelativeTime, loc } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { Approval } from '@/types'

interface ApprovalCardProps {
  approval: Approval
  compact?: boolean
}

export function ApprovalCard({ approval, compact = false }: ApprovalCardProps) {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const requestReauth = useAppStore((s) => s.requestReauth)
  const servers = useDataStore((s) => s.servers)
  const approveRequest = useDataStore((s) => s.approveRequest)
  const rejectRequest = useDataStore((s) => s.rejectRequest)

  const server = servers.find((s) => s.id === approval.serverId)

  const runApprove = () => {
    const job = approveRequest(approval.id)
    if (job) {
      toast.success(
        lang === 'id'
          ? `${approval.id} disetujui — Job ${job.id} sedang berjalan`
          : `${approval.id} approved — Job ${job.id} is running`,
      )
    }
  }

  const handleApprove = () => {
    if (approval.risk === 'high') {
      requestReauth({
        title: t('reauth.title'),
        description:
          lang === 'id'
            ? `Aksi ${approval.tool} di ${server?.name ?? approval.serverId} berisiko TINGGI.`
            : `Action ${approval.tool} on ${server?.name ?? approval.serverId} is HIGH risk.`,
        onConfirm: runApprove,
      })
      return
    }
    runApprove()
  }

  const handleReject = () => {
    rejectRequest(approval.id)
    toast.info(
      lang === 'id' ? `${approval.id} ditolak` : `${approval.id} rejected`,
    )
  }

  return (
    <Card className="border-border shadow-none">
      <CardHeader className="pb-2.5 pt-3.5 px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{approval.id}</span>
            <span className="font-mono text-xs font-medium text-foreground">{approval.tool}</span>
            <RiskBadge risk={approval.risk} />
            {server && (
              <span className="inline-flex items-center gap-1 text-xs font-medium">
                <ServerIcon className="size-3 text-muted-foreground" />
                {server.name}
              </span>
            )}
            {server && <EnvBadge env={server.env} />}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground">
              {formatRelativeTime(approval.requestedAt, lang)}
            </span>
            <ApprovalStatusBadge status={approval.status} />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 px-4 pb-3 text-sm">
        <p className="text-foreground/90">{loc(approval.reason, lang)}</p>

        {!compact && approval.plan.length > 0 && (
          <div>
            <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {t('approvals.plan')}
            </div>
            <ol className="list-decimal space-y-0.5 pl-4 text-xs text-muted-foreground">
              {approval.plan.map((step, i) => (
                <li key={i}>{loc(step, lang)}</li>
              ))}
            </ol>
          </div>
        )}

        <div>
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {t('approvals.preview')}
          </div>
          <pre className="overflow-x-auto rounded-md border border-border bg-muted/70 p-2.5 font-mono text-xs text-foreground">
            {approval.preview}
          </pre>
        </div>

        {!compact && approval.rollback && (
          <div className="flex items-start gap-2 rounded-md border border-border/60 bg-muted/40 px-2.5 py-2 text-xs">
            <RotateCcw className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <span className="font-medium text-muted-foreground">{t('approvals.rollback')}: </span>
              <code className="break-all font-mono text-foreground">{approval.rollback}</code>
            </div>
          </div>
        )}
      </CardContent>

      {approval.status === 'pending' && (
        <CardFooter className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="size-3.5 text-muted-foreground" />
            {approval.risk === 'high'
              ? lang === 'id'
                ? 'Butuh 2FA untuk eksekusi'
                : '2FA required to execute'
              : lang === 'id'
                ? 'Perintah akan ditandatangani Ed25519'
                : 'Command will be Ed25519-signed'}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={handleReject}>
              <X className="size-3.5" />
              {t('common.reject')}
            </Button>
            <Button size="sm" onClick={handleApprove}>
              <Check className="size-3.5" />
              {t('common.approve')}
            </Button>
          </div>
        </CardFooter>
      )}
    </Card>
  )
}
