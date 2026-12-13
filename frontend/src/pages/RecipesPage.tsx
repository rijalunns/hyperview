import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronUp, Play, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  AutonomyModeBadge,
  PolicyDecisionBadge,
  RiskBadge,
} from '@/components/shared/StatusBadge'
import { evaluatePolicy, loc } from '@/lib/format'
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { Recipe } from '@/types'

export function RecipesPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const lang = useAppStore((s) => s.lang)

  const recipes = useDataStore((s) => s.recipes)
  const servers = useDataStore((s) => s.servers)
  const policy = useDataStore((s) => s.policy)
  const runRecipe = useDataStore((s) => s.runRecipe)

  const [category, setCategory] = useState<'all' | Recipe['category']>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  // Run Recipe Dialog
  const [activeRecipe, setActiveRecipe] = useState<Recipe | null>(null)
  const [targetServerId, setTargetServerId] = useState<string>(
    servers.find((s) => s.env === 'lab' && s.status !== 'offline')?.id ?? servers[0]?.id ?? '',
  )
  const [paramValues, setParamValues] = useState<Record<string, string | number | boolean>>({})

  const openRunDialog = (recipe: Recipe) => {
    const defaults: Record<string, string | number | boolean> = {}
    for (const p of recipe.params) {
      defaults[p.name] = p.default ?? (p.type === 'boolean' ? false : p.name === 'server_name' ? 'app.local' : '')
    }
    setParamValues(defaults)
    setActiveRecipe(recipe)
  }

  const targetServer = servers.find((s) => s.id === targetServerId) ?? servers[0]
  const prediction =
    activeRecipe && targetServer
      ? evaluatePolicy({
          server: targetServer,
          risk: activeRecipe.risk,
          command: `recipe:${activeRecipe.name}`,
          policy,
        })
      : null

  const filtered = recipes.filter((r) => category === 'all' || r.category === category)

  const handleExecute = async () => {
    if (!activeRecipe || !targetServer) return
    const outcome = await runRecipe(activeRecipe.id, targetServer.id, paramValues, 'admin')
    setActiveRecipe(null)
    if (outcome.decision === 'DENY') {
      toast.error(loc(outcome.reason, lang))
    } else if (outcome.approvalId) {
      toast.info(
        lang === 'id'
          ? `Diajukan ke antrean persetujuan (${outcome.approvalId})`
          : `Submitted to approval queue (${outcome.approvalId})`,
      )
      navigate('/approvals')
    } else if (outcome.jobId) {
      toast.success(
        lang === 'id'
          ? `Recipe ${activeRecipe.name} dijalankan (${outcome.jobId})`
          : `Recipe ${activeRecipe.name} started (${outcome.jobId})`,
      )
      navigate('/jobs')
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{t('recipes.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('recipes.subtitle')}</p>
      </div>

      <Tabs value={category} onValueChange={(v) => setCategory(v as 'all' | Recipe['category'])}>
        <TabsList>
          <TabsTrigger value="all">{t('common.all')}</TabsTrigger>
          <TabsTrigger value="web">Web</TabsTrigger>
          <TabsTrigger value="container">Container</TabsTrigger>
          <TabsTrigger value="runtime">Runtime</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((recipe) => {
          const isOpen = expandedId === recipe.id
          return (
            <Card key={recipe.id} className="flex flex-col justify-between">
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="font-mono text-base">{recipe.name}</CardTitle>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        v{recipe.version}
                      </Badge>
                      <RiskBadge risk={recipe.risk} />
                      {recipe.os.map((o) => (
                        <Badge key={o} variant="outline" className="text-[10px]">
                          {o}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
                <CardDescription className="pt-2 text-xs">
                  {loc(recipe.description, lang)}
                </CardDescription>
              </CardHeader>

              <CardContent className="pb-3">
                <Collapsible
                  open={isOpen}
                  onOpenChange={(next) => setExpandedId(next ? recipe.id : null)}
                >
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="xs" className="gap-1 px-0 text-xs text-muted-foreground">
                      {isOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                      {t('recipes.lifecycle')}
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="mt-2 space-y-1.5 rounded-lg border border-border bg-muted/35 p-2.5 text-xs">
                    <div>
                      <span className="font-medium text-foreground">1. {t('recipes.stepCheck')}: </span>
                      <span className="text-muted-foreground">{loc(recipe.steps.check, lang)}</span>
                    </div>
                    <div>
                      <span className="font-medium text-foreground">2. {t('recipes.stepApply')}: </span>
                      <span className="text-muted-foreground">{loc(recipe.steps.apply, lang)}</span>
                    </div>
                    <div>
                      <span className="font-medium text-foreground">3. {t('recipes.stepVerify')}: </span>
                      <span className="text-muted-foreground">{loc(recipe.steps.verify, lang)}</span>
                    </div>
                    <div>
                      <span className="font-medium text-foreground">4. {t('recipes.stepRollback')}: </span>
                      <span className="text-muted-foreground">{loc(recipe.steps.rollback, lang)}</span>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </CardContent>

              <CardFooter className="border-t border-border/60 pt-3">
                <Button size="sm" className="w-full gap-1.5" onClick={() => openRunDialog(recipe)}>
                  <Play className="size-3.5" />
                  {t('recipes.runRecipe')}
                </Button>
              </CardFooter>
            </Card>
          )
        })}
      </div>

      {/* Run Recipe Dialog */}
      <Dialog open={Boolean(activeRecipe)} onOpenChange={(open) => !open && setActiveRecipe(null)}>
        <DialogContent className="sm:max-w-lg">
          {activeRecipe && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">
                  {t('recipes.runRecipe')}: {activeRecipe.name}
                </DialogTitle>
                <DialogDescription>{loc(activeRecipe.description, lang)}</DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-1">
                <div className="space-y-1.5">
                  <Label>{t('recipes.targetServer')}</Label>
                  <Select value={targetServerId} onValueChange={setTargetServerId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {servers
                        .filter((s) => s.status !== 'offline')
                        .map((srv) => (
                          <SelectItem key={srv.id} value={srv.id}>
                            {srv.name} ({srv.env} · {srv.os})
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>

                {prediction && (
                  <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-muted-foreground">{t('recipes.predictedPolicy')}</span>
                      <div className="flex items-center gap-1.5">
                        <AutonomyModeBadge mode={prediction.effectiveMode} />
                        <PolicyDecisionBadge decision={prediction.decision} />
                      </div>
                    </div>
                    <p className="mt-1.5 text-muted-foreground">{loc(prediction.reason, lang)}</p>
                  </div>
                )}

                {activeRecipe.params.length > 0 && (
                  <div className="space-y-3">
                    <Label className="text-xs uppercase tracking-wider text-muted-foreground">
                      {t('recipes.paramsTitle')}
                    </Label>
                    {activeRecipe.params.map((p) => (
                      <div key={p.name} className="space-y-1">
                        {p.type === 'boolean' ? (
                          <div className="flex items-center gap-2">
                            <Checkbox
                              id={`param-${p.name}`}
                              checked={Boolean(paramValues[p.name])}
                              onCheckedChange={(chk) =>
                                setParamValues((prev) => ({ ...prev, [p.name]: Boolean(chk) }))
                              }
                            />
                            <Label htmlFor={`param-${p.name}`} className="text-xs">
                              {p.name} — {loc(p.description, lang)}
                            </Label>
                          </div>
                        ) : p.type === 'select' && p.options ? (
                          <>
                            <Label className="text-xs">
                              {p.name} <span className="text-muted-foreground">({loc(p.description, lang)})</span>
                            </Label>
                            <Select
                              value={String(paramValues[p.name] ?? p.default ?? '')}
                              onValueChange={(v) => setParamValues((prev) => ({ ...prev, [p.name]: v }))}
                            >
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {p.options.map((opt) => (
                                  <SelectItem key={opt} value={opt}>
                                    {opt}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </>
                        ) : (
                          <>
                            <Label className="text-xs">
                              {p.name} <span className="text-muted-foreground">({loc(p.description, lang)})</span>
                            </Label>
                            <Input
                              value={String(paramValues[p.name] ?? '')}
                              onChange={(e) => setParamValues((prev) => ({ ...prev, [p.name]: e.target.value }))}
                            />
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label className="text-xs uppercase tracking-wider text-muted-foreground">
                    {t('recipes.dryRunPreview')}
                  </Label>
                  <pre className="overflow-x-auto rounded-md border border-border bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-200">
                    {`hyperview-recipe run ${activeRecipe.name} --target ${targetServer?.name ?? ''}\n` +
                      Object.entries(paramValues)
                        .map(([k, v]) => `  --${k}=${String(v)}`)
                        .join('\n')}
                  </pre>
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setActiveRecipe(null)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  onClick={() => void handleExecute()}
                  disabled={prediction?.decision === 'DENY'}
                  variant={prediction?.decision === 'DENY' ? 'destructive' : 'default'}
                >
                  {prediction?.decision === 'DENY' ? (
                    <>
                      <ShieldAlert className="size-4" />
                      {t('recipes.blockedPolicy')}
                    </>
                  ) : prediction?.decision === 'REQUIRE_APPROVAL' ? (
                    t('recipes.submitApproval')
                  ) : (
                    t('recipes.executeNow')
                  )}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
