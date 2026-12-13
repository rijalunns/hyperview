import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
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
import { JobLogCard } from '@/components/shared/JobLogCard'
import { JobStatusBadge } from '@/components/shared/StatusBadge'
import { formatRelativeTime, loc } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { Job, JobStatus } from '@/types'

export function JobsPage() {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const jobs = useDataStore((s) => s.jobs)
  const servers = useDataStore((s) => s.servers)

  const [statusFilter, setStatusFilter] = useState<'all' | JobStatus>('all')
  const [kindFilter, setKindFilter] = useState<'all' | Job['kind']>('all')
  const [selectedId, setSelectedId] = useState<string>(jobs[0]?.id ?? '')

  const filtered = jobs.filter((j) => {
    if (statusFilter !== 'all' && j.status !== statusFilter) return false
    if (kindFilter !== 'all' && j.kind !== kindFilter) return false
    return true
  })

  const selectedJob = filtered.find((j) => j.id === selectedId) ?? filtered[0] ?? null

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{t('jobs.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('jobs.subtitle')}</p>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | JobStatus)}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all')} Status</SelectItem>
            <SelectItem value="running">{t('common.running')}</SelectItem>
            <SelectItem value="success">{t('common.success')}</SelectItem>
            <SelectItem value="failed">{t('common.failed')}</SelectItem>
            <SelectItem value="rolled_back">{t('common.rolled_back')}</SelectItem>
          </SelectContent>
        </Select>

        <Select value={kindFilter} onValueChange={(v) => setKindFilter(v as 'all' | Job['kind'])}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all')} Types</SelectItem>
            <SelectItem value="action">{t('jobs.kindAction')}</SelectItem>
            <SelectItem value="recipe">{t('jobs.kindRecipe')}</SelectItem>
            <SelectItem value="script">{t('jobs.kindScript')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Job</TableHead>
                <TableHead>{t('common.server')}</TableHead>
                <TableHead>{t('jobs.triggeredBy')}</TableHead>
                <TableHead>{t('common.status')}</TableHead>
                <TableHead>{t('common.time')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((job) => {
                const srv = servers.find((s) => s.id === job.serverId)
                return (
                  <TableRow
                    key={job.id}
                    onClick={() => setSelectedId(job.id)}
                    className={cn('cursor-pointer', selectedJob?.id === job.id && 'bg-accent/50')}
                  >
                    <TableCell>
                      <div className="font-mono text-[11px] text-muted-foreground">{job.id}</div>
                      <div className="text-xs font-medium">{loc(job.title, lang)}</div>
                    </TableCell>
                    <TableCell className="text-xs">{srv?.name ?? job.serverId}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="text-[11px]">
                        {job.triggeredBy}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <JobStatusBadge status={job.status} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatRelativeTime(job.startedAt, lang)}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>

        <div className="lg:col-span-6">
          {selectedJob ? (
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t('jobs.logOutput')}
              </div>
              <JobLogCard job={selectedJob} />
            </div>
          ) : (
            <Card>
              <CardContent className="p-8 text-center text-xs text-muted-foreground">
                {t('jobs.selectJob')}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
