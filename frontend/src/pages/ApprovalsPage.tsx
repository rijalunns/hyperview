import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ApprovalCard } from '@/components/shared/ApprovalCard'
import { useDataStore } from '@/store/useDataStore'
import type { RiskLevel } from '@/types'

export function ApprovalsPage() {
  const { t } = useTranslation()
  const approvals = useDataStore((s) => s.approvals)
  const [riskFilter, setRiskFilter] = useState<'all' | RiskLevel>('all')

  const pending = approvals.filter(
    (a) => a.status === 'pending' && (riskFilter === 'all' || a.risk === riskFilter),
  )
  const history = approvals.filter(
    (a) => a.status !== 'pending' && (riskFilter === 'all' || a.risk === riskFilter),
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('approvals.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('approvals.subtitle')}</p>
        </div>

        <Select value={riskFilter} onValueChange={(v) => setRiskFilter(v as 'all' | RiskLevel)}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('common.all')} {t('common.risk')}</SelectItem>
            <SelectItem value="low">{t('common.low')}</SelectItem>
            <SelectItem value="medium">{t('common.medium')}</SelectItem>
            <SelectItem value="high">{t('common.high')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Tabs defaultValue="pending">
        <TabsList>
          <TabsTrigger value="pending">{t('approvals.pendingTab', { count: pending.length })}</TabsTrigger>
          <TabsTrigger value="history">{t('approvals.historyTab', { count: history.length })}</TabsTrigger>
        </TabsList>

        <TabsContent value="pending" className="mt-4 space-y-4">
          {pending.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center gap-2 p-10 text-center text-sm text-muted-foreground">
                <CheckCircle2 className="size-8 text-emerald-500" />
                <span>{t('approvals.emptyPending')}</span>
              </CardContent>
            </Card>
          ) : (
            pending.map((apr) => <ApprovalCard key={apr.id} approval={apr} />)
          )}
        </TabsContent>

        <TabsContent value="history" className="mt-4 space-y-4">
          {history.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                {t('common.noData')}
              </CardContent>
            </Card>
          ) : (
            history.map((apr) => <ApprovalCard key={apr.id} approval={apr} />)
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
