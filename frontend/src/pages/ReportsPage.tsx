import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Calendar, Download, FileText, Plus, Printer, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime, loc } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'

export function ReportsPage() {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const reports = useDataStore((s) => s.reports)
  const generateReport = useDataStore((s) => s.generateReport)
  const deleteReport = useDataStore((s) => s.deleteReport)
  const sendReportTelegram = useDataStore((s) => s.sendReportTelegram)
  const sendReportAllChannels = useDataStore((s) => s.sendReportAllChannels)

  const [selectedId, setSelectedId] = useState<string>(reports[0]?.id ?? '')
  const active = reports.find((r) => r.id === selectedId) ?? reports[0] ?? null

  const handleGen = async (type: 'daily' | 'weekly') => {
    const rpt = await generateReport(type)
    setSelectedId(rpt.id)
    toast.success(loc(rpt.title, lang))
  }

  const handleDelete = async (id: string) => {
    await deleteReport(id)
    if (selectedId === id) {
      setSelectedId('')
    }
    toast.success(t('reports.deleted'))
  }

  const handleTelegram = async () => {
    if (!active) return
    const res = await sendReportTelegram(active.id)
    if (res.ok) {
      toast.success(t('reports.sentTelegram'))
    } else {
      toast.info(`${t('reports.sentTelegram')} (${res.detail})`)
    }
  }

  const handleSendAll = async () => {
    if (!active) return
    const res = await sendReportAllChannels(active.id)
    const entries = Object.entries(res.results || {})
    if (entries.length === 0) {
      toast.info(lang === 'id' ? 'Tidak ada channel aktif dengan event report.' : 'No active channels subscribed to report events.')
      return
    }
    const okList = entries.filter(([, v]) => v.ok).map(([k]) => k)
    if (okList.length > 0) {
      toast.success(`${t('reports.sentAll')}: ${okList.join(', ')}`)
    } else {
      toast.error(entries.map(([k, v]) => `${k}: ${v.detail}`).join(' | '))
    }
  }

  const handleExportMd = () => {
    if (!active) return
    const md = `# ${loc(active.title, lang)}\n\n> ${loc(active.summary, lang)}\n\n${loc(active.content, lang)}\n`
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${active.id}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('reports.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('reports.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void handleGen('daily')} className="gap-1.5">
            <Plus className="size-3.5" />
            {t('reports.generateDaily')}
          </Button>
          <Button size="sm" onClick={() => void handleGen('weekly')} className="gap-1.5">
            <Plus className="size-3.5" />
            {t('reports.generateWeekly')}
          </Button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-2.5 lg:col-span-4">
          {reports.map((rpt) => (
            <Card
              key={rpt.id}
              onClick={() => setSelectedId(rpt.id)}
              className={cn(
                'cursor-pointer transition hover:border-primary/50',
                active?.id === rpt.id && 'border-primary bg-accent/30',
              )}
            >
              <CardContent className="space-y-1.5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="secondary" className="text-[10px] uppercase">
                    {rpt.type}
                  </Badge>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] text-muted-foreground">{rpt.id}</span>
                    <button
                      type="button"
                      title={t('common.delete')}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleDelete(rpt.id)
                      }}
                      className="rounded p-1 text-muted-foreground transition hover:bg-destructive/15 hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
                <div className="text-sm font-semibold">{loc(rpt.title, lang)}</div>
                <p className="line-clamp-2 text-xs text-muted-foreground">{loc(rpt.summary, lang)}</p>
                <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Calendar className="size-3" />
                  {formatDateTime(rpt.createdAt, lang)}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="lg:col-span-8">
          {!active ? (
            <Card>
              <CardContent className="py-14 text-center text-sm text-muted-foreground">
                {t('reports.empty')}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="border-b border-border/60 pb-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <FileText className="size-4 text-primary" />
                      <span className="font-mono text-xs text-muted-foreground">{active.id}</span>
                    </div>
                    <CardTitle className="mt-1 text-lg">{loc(active.title, lang)}</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t('reports.period')}: {formatDateTime(active.periodStart, lang)} —{' '}
                      {formatDateTime(active.periodEnd, lang)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={handleExportMd}>
                      <Download className="size-3.5" />
                      {t('reports.exportMd')}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => window.print()}>
                      <Printer className="size-3.5" />
                      {t('reports.print')}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => void handleTelegram()}>
                      <Send className="size-3.5" />
                      {t('reports.sendTelegram')}
                    </Button>
                    <Button size="sm" onClick={() => void handleSendAll()}>
                      <Send className="size-3.5" />
                      {t('reports.sendAllChannels')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => void handleDelete(active.id)}
                    >
                      <Trash2 className="size-3.5" />
                      {t('common.delete')}
                    </Button>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-5 pt-4">
                <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
                  {active.highlights.map((h, i) => (
                    <div key={i} className="rounded-lg border border-border/70 bg-muted/35 p-3">
                      <div className="text-[11px] text-muted-foreground">{loc(h.label, lang)}</div>
                      <div className="mt-1 text-lg font-bold">{h.value}</div>
                    </div>
                  ))}
                </div>

                <div className="prose-hv">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{loc(active.content, lang)}</ReactMarkdown>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
