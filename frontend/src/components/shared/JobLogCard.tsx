import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { JobStatusBadge } from '@/components/shared/StatusBadge'
import { formatRelativeTime, loc } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { Job } from '@/types'

export function JobLogCard({ job }: { job: Job }) {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const servers = useDataStore((s) => s.servers)
  const preRef = useRef<HTMLPreElement | null>(null)

  const server = servers.find((s) => s.id === job.serverId)

  useEffect(() => {
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight
    }
  }, [job.log.length])

  const copyLog = () => {
    void navigator.clipboard.writeText(job.log.join('\n'))
    toast.success(t('common.copied'))
  }

  return (
    <Card className="overflow-hidden border-border shadow-none">
      <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-border bg-muted/40 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="font-mono text-xs text-muted-foreground">{job.id}</span>
          <span className="truncate text-xs font-medium">{loc(job.title, lang)}</span>
          {server && (
            <span className="hidden text-xs text-muted-foreground sm:inline">· {server.name}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">
            {formatRelativeTime(job.startedAt, lang)}
          </span>
          <JobStatusBadge status={job.status} />
          <Button variant="ghost" size="icon-xs" onClick={copyLog} title={t('common.copy')}>
            <Copy className="size-3" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <pre
          ref={preRef}
          className="max-h-56 overflow-y-auto bg-zinc-950 p-3 font-mono text-[11.5px] leading-relaxed text-zinc-200"
        >
          {job.log.map((line, i) => (
            <div
              key={i}
              className={
                line.startsWith('[done]') || line.includes('passed') || line.includes('OK')
                  ? 'text-emerald-400'
                  : line.startsWith('Error') || line.includes('FAILED')
                    ? 'text-red-400'
                    : line.startsWith('[policy]') || line.startsWith('[recipe]') || line.startsWith('[agent]') || line.startsWith('[verify]')
                      ? 'text-zinc-400'
                      : 'text-zinc-200'
              }
            >
              {line}
            </div>
          ))}
        </pre>
      </CardContent>
    </Card>
  )
}
