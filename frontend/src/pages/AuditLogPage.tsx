import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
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
import { PolicyDecisionBadge } from '@/components/shared/StatusBadge'
import { formatDateTime, loc } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { AuditEntry, PolicyDecision } from '@/types'

export function AuditLogPage() {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const auditLog = useDataStore((s) => s.auditLog)

  const [search, setSearch] = useState('')
  const [actorFilter, setActorFilter] = useState<'all' | AuditEntry['actor']>('all')
  const [decisionFilter, setDecisionFilter] = useState<'all' | PolicyDecision>('all')

  const filtered = auditLog.filter((entry) => {
    if (actorFilter !== 'all' && entry.actor !== actorFilter) return false
    if (decisionFilter !== 'all' && entry.decision !== decisionFilter) return false
    if (search.trim()) {
      const q = search.toLowerCase()
      const hit =
        entry.action.toLowerCase().includes(q) ||
        entry.target.toLowerCase().includes(q) ||
        entry.actorName.toLowerCase().includes(q) ||
        loc(entry.detail, lang).toLowerCase().includes(q)
      if (!hit) return false
    }
    return true
  })

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(filtered, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `hyperview-audit-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('audit.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('audit.subtitle')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={exportJson} className="gap-1.5">
          <Download className="size-3.5" />
          {t('audit.exportJson')}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="pl-8"
          />
        </div>

        <Select value={actorFilter} onValueChange={(v) => setActorFilter(v as 'all' | AuditEntry['actor'])}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all')} Actors</SelectItem>
            <SelectItem value="admin">admin</SelectItem>
            <SelectItem value="ai">ai</SelectItem>
            <SelectItem value="system">system</SelectItem>
            <SelectItem value="agent">agent</SelectItem>
          </SelectContent>
        </Select>

        <Select value={decisionFilter} onValueChange={(v) => setDecisionFilter(v as 'all' | PolicyDecision)}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all')} Decisions</SelectItem>
            <SelectItem value="ALLOW">ALLOW</SelectItem>
            <SelectItem value="REQUIRE_APPROVAL">REQUIRE_APPROVAL</SelectItem>
            <SelectItem value="DENY">DENY</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.time')}</TableHead>
              <TableHead>{t('audit.actor')}</TableHead>
              <TableHead>{t('audit.action')}</TableHead>
              <TableHead>{t('audit.target')}</TableHead>
              <TableHead>{t('audit.decision')}</TableHead>
              <TableHead>{t('common.details')}</TableHead>
              <TableHead>IP</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((entry) => (
              <TableRow key={entry.id}>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                  {formatDateTime(entry.at, lang)}
                </TableCell>
                <TableCell>
                  <Badge variant="secondary" className="text-[11px]">
                    {entry.actorName}
                  </Badge>
                </TableCell>
                <TableCell className="font-mono text-xs font-medium text-primary">
                  {entry.action}
                </TableCell>
                <TableCell className="font-mono text-xs">{entry.target}</TableCell>
                <TableCell>
                  {entry.decision ? (
                    <PolicyDecisionBadge decision={entry.decision} />
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="max-w-md text-xs text-foreground/90">
                  {loc(entry.detail, lang)}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {entry.ip ?? '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  )
}
