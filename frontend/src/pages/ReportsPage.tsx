import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Calendar, Clock, Download, FileText, Plus, Printer, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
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

  const typeLabel = (rtype: string) => {
    if (rtype === 'daily') return t('reports.daily')
    if (rtype === 'weekly') return t('reports.weekly')
    return rtype.toUpperCase()
  }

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
    const periodText = `${formatDateTime(active.periodStart, lang)} — ${formatDateTime(active.periodEnd, lang)}`
    const createdText = formatDateTime(active.createdAt, lang)
    const kpiRows = active.highlights
      .map((h) => `| ${loc(h.label, lang)} | **${h.value}** |`)
      .join('\n')
    const kpiSection =
      active.highlights.length > 0
        ? `\n| ${lang === 'id' ? 'Metrik Utama' : 'Key Metric'} | ${lang === 'id' ? 'Nilai' : 'Value'} |\n| --- | ---: |\n${kpiRows}\n`
        : ''

    const md = [
      `# ${loc(active.title, lang)}`,
      '',
      `| Field | Detail |`,
      `| --- | --- |`,
      `| **ID** | \`${active.id}\` |`,
      `| **${lang === 'id' ? 'Tipe' : 'Type'}** | ${typeLabel(active.type)} |`,
      `| **${t('reports.period')}** | ${periodText} |`,
      `| **${t('reports.generatedAt')}** | ${createdText} |`,
      '',
      `> **${t('reports.summary')}:** ${loc(active.summary, lang)}`,
      kpiSection,
      '---',
      '',
      loc(active.content, lang),
      '',
      '---',
      `_HyperView Control Plane · ${active.id} · ${createdText}_`,
      '',
    ].join('\n')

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
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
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
        <div className="space-y-2.5 lg:col-span-4 print:hidden">
          {reports.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center gap-2 py-10 text-center text-xs text-muted-foreground">
                <FileText className="size-5 opacity-60" />
                <span>{t('reports.emptyList')}</span>
              </CardContent>
            </Card>
          ) : (
            reports.map((rpt) => (
              <Card
                key={rpt.id}
                onClick={() => setSelectedId(rpt.id)}
                className={cn(
                  'cursor-pointer transition hover:border-foreground/30',
                  active?.id === rpt.id && 'border-foreground/50 bg-accent/35',
                )}
              >
                <CardContent className="space-y-2 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="secondary" className="text-[10px] font-medium uppercase tracking-wide">
                      {typeLabel(rpt.type)}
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
                  <div className="text-sm font-semibold leading-snug">{loc(rpt.title, lang)}</div>
                  <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    {loc(rpt.summary, lang)}
                  </p>
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Calendar className="size-3" />
                    <span>{formatDateTime(rpt.createdAt, lang)}</span>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>

        <div className="lg:col-span-8 print:col-span-12">
          {!active ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-sm text-muted-foreground">
                <FileText className="size-6 opacity-50" />
                <p className="max-w-md">{t('reports.empty')}</p>
              </CardContent>
            </Card>
          ) : (
            <Card className="overflow-hidden print:border-0 print:bg-white print:shadow-none">
              {/* Top Action Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-5 py-2.5 print:hidden">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <FileText className="size-3.5" />
                  <span className="font-mono">{active.id}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button variant="outline" size="sm" onClick={handleExportMd} className="h-8 gap-1.5 text-xs">
                    <Download className="size-3.5" />
                    {t('reports.exportMd')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => window.print()} className="h-8 gap-1.5 text-xs">
                    <Printer className="size-3.5" />
                    {t('reports.print')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void handleTelegram()} className="h-8 gap-1.5 text-xs">
                    <Send className="size-3.5" />
                    {t('reports.sendTelegram')}
                  </Button>
                  <Button size="sm" onClick={() => void handleSendAll()} className="h-8 gap-1.5 text-xs">
                    <Send className="size-3.5" />
                    {t('reports.sendAllChannels')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={t('common.delete')}
                    className="h-8 w-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => void handleDelete(active.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>

              {/* Formal Report Document Sheet */}
              <div id="report-sheet" className="space-y-6 px-6 py-6 sm:px-8 sm:py-7 print:px-0 print:py-0">
                {/* Masthead */}
                <div className="space-y-3 border-b border-border/70 pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">
                      HYPERVIEW · OPERATIONAL REPORT
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px] font-medium uppercase tracking-wide">
                        {typeLabel(active.type)}
                      </Badge>
                      <span className="font-mono text-[11px] text-muted-foreground">{active.id}</span>
                    </div>
                  </div>

                  <h2 className="text-xl font-semibold tracking-tight text-foreground">
                    {loc(active.title, lang)}
                  </h2>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="size-3.5" />
                      <span>
                        <strong className="font-medium text-foreground/85">{t('reports.period')}:</strong>{' '}
                        {formatDateTime(active.periodStart, lang)} — {formatDateTime(active.periodEnd, lang)}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="size-3.5" />
                      <span>
                        <strong className="font-medium text-foreground/85">{t('reports.generatedAt')}:</strong>{' '}
                        {formatDateTime(active.createdAt, lang)}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Executive Summary Callout */}
                <div className="rounded-md border border-border/70 border-l-2 border-l-foreground/60 bg-muted/30 px-4 py-3">
                  <div className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                    {t('reports.summary')}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-foreground/95">
                    {loc(active.summary, lang)}
                  </p>
                </div>

                {/* KPI Highlights */}
                {active.highlights.length > 0 && (
                  <div className="report-kpi-grid grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {active.highlights.map((h, i) => (
                      <div key={i} className="rounded-md border border-border/70 bg-muted/25 px-3.5 py-3">
                        <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                          {loc(h.label, lang)}
                        </div>
                        <div className="mt-1 text-xl font-semibold tracking-tight tabular-nums">
                          {h.value}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Report Sections */}
                <div className="prose-hv prose-report">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      table: ({ children }) => (
                        <div className="my-3 overflow-x-auto rounded-md border border-border/80">
                          <table>{children}</table>
                        </div>
                      ),
                    }}
                  >
                    {loc(active.content, lang)}
                  </ReactMarkdown>
                </div>

                {/* Document Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 font-mono text-[11px] text-muted-foreground">
                  <span>HyperView Control Plane</span>
                  <span>
                    {active.id} · {formatDateTime(active.createdAt, lang)}
                  </span>
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
