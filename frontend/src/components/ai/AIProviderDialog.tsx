import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { useAppStore } from '@/store/useAppStore'
import { useDataStore } from '@/store/useDataStore'
import type { AIProvider, AIProviderType } from '@/types'

export const PROVIDER_DEFAULTS: Record<
  AIProviderType,
  { label: string; baseUrl: string; model: string }
> = {
  '9router': {
    label: '9Router',
    baseUrl: 'http://localhost:20128/v1',
    model: 'ag/gemini-4-hydrogen',
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-sonnet-4.5',
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
  },
  anthropic: {
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5',
  },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-pro',
  },
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
  },
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
  },
  ollama: {
    label: 'Ollama (Local)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.2',
  },
  openai_compatible: {
    label: 'OpenAI-Compatible',
    baseUrl: 'https://api.example.com/v1',
    model: 'llama-3.3-70b',
  },
}

interface AIProviderFormProps {
  editingProvider: AIProvider | null
  onClose: () => void
  onSaved?: (providerId?: string) => void
}

function AIProviderForm({ editingProvider, onClose, onSaved }: AIProviderFormProps) {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)
  const addAIProvider = useDataStore((s) => s.addAIProvider)
  const updateAIProvider = useDataStore((s) => s.updateAIProvider)
  const fetchProviderModels = useDataStore((s) => s.fetchProviderModels)

  const initialType: AIProviderType = editingProvider?.type ?? 'openrouter'
  const [provType, setProvType] = useState<AIProviderType>(initialType)
  const [name, setName] = useState(editingProvider?.name ?? PROVIDER_DEFAULTS[initialType].label)
  const [baseUrl, setBaseUrl] = useState(
    editingProvider?.baseUrl ?? PROVIDER_DEFAULTS[initialType].baseUrl,
  )
  const [model, setModel] = useState(
    editingProvider?.model ?? PROVIDER_DEFAULTS[initialType].model,
  )
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [role, setRole] = useState<'agent' | 'summary' | 'both'>(editingProvider?.role ?? 'both')
  const [isDefault, setIsDefault] = useState(editingProvider?.isDefault ?? false)

  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [fetchingModels, setFetchingModels] = useState(false)

  const handleTypeChange = (next: AIProviderType) => {
    setProvType(next)
    if (!editingProvider) {
      setName(PROVIDER_DEFAULTS[next].label)
      setBaseUrl(PROVIDER_DEFAULTS[next].baseUrl)
      setModel(PROVIDER_DEFAULTS[next].model)
    } else {
      setBaseUrl(PROVIDER_DEFAULTS[next].baseUrl)
    }
    setFetchedModels([])
  }

  const handleFetchModels = async () => {
    if (!baseUrl.trim()) return
    setFetchingModels(true)
    try {
      const models = await fetchProviderModels({
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        providerId: editingProvider?.id,
      })
      setFetchedModels(models)
      if (models.length === 0) {
        toast.info(lang === 'id' ? 'Tidak ada daftar model yang dikembalikan endpoint.' : 'No models returned by endpoint.')
      } else {
        toast.success(
          lang === 'id'
            ? `Ditemukan ${models.length} model dari endpoint`
            : `Fetched ${models.length} models from endpoint`,
        )
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to fetch models')
    } finally {
      setFetchingModels(false)
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (editingProvider) {
      updateAIProvider(editingProvider.id, {
        name: name.trim() || PROVIDER_DEFAULTS[provType].label,
        type: provType,
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        role,
        isDefault,
      })
      toast.success(t('common.saved'))
      onSaved?.(editingProvider.id)
      onClose()
      return
    }

    const cleanKey = apiKey.trim()
    const masked =
      cleanKey.length > 8
        ? `${cleanKey.slice(0, 5)}...${cleanKey.slice(-4)}`
        : cleanKey
          ? `${cleanKey.slice(0, 2)}...${cleanKey.slice(-2)}`
          : 'sk-...demo'

    addAIProvider({
      name: name.trim() || PROVIDER_DEFAULTS[provType].label,
      type: provType,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: cleanKey,
      apiKeyMasked: masked,
      hasApiKey: Boolean(cleanKey),
      role,
      supportsTools: true,
      isDefault,
    })
    toast.success(t('common.saved'))
    onSaved?.()
    onClose()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label className="text-xs">Provider</Label>
          <Select value={provType} onValueChange={(v) => handleTypeChange(v as AIProviderType)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="9router">9Router (AI Gateway)</SelectItem>
              <SelectItem value="openrouter">OpenRouter</SelectItem>
              <SelectItem value="openai">OpenAI</SelectItem>
              <SelectItem value="anthropic">Anthropic</SelectItem>
              <SelectItem value="gemini">Google Gemini</SelectItem>
              <SelectItem value="deepseek">DeepSeek</SelectItem>
              <SelectItem value="groq">Groq</SelectItem>
              <SelectItem value="ollama">Ollama (Local)</SelectItem>
              <SelectItem value="openai_compatible">Custom OpenAI-Compatible</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs">{t('settings.providerName')}</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">{t('settings.endpointLabel')}</Label>
        <Input
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="https://api.openai.com/v1"
          className="font-mono text-xs"
          required
        />
        {provType === '9router' && (
          <p className="text-[11px] text-muted-foreground">
            {lang === 'id'
              ? 'Gunakan http://localhost:20128/v1 (lokal) atau domain 9Router Anda (mis. https://9router.domain/v1), lalu klik Ambil Model.'
              : 'Use http://localhost:20128/v1 (local) or your 9Router domain (e.g. https://9router.domain/v1), then click Fetch Models.'}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs">{t('settings.apiTokenLabel')}</Label>
          {editingProvider && (
            <span className="font-mono text-[11px] text-muted-foreground">
              {editingProvider.hasApiKey ? editingProvider.apiKeyMasked : t('settings.noTokenSet')}
            </span>
          )}
        </div>
        <div className="relative">
          <Input
            type={showKey ? 'text' : 'password'}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              editingProvider
                ? t('settings.apiTokenKeepHint')
                : 'sk-r9k-... / sk-... / AIza...'
            }
            className="pr-9 font-mono text-xs"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground"
            aria-label="Toggle API token visibility"
          >
            {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs">{t('settings.modelIdLabel')}</Label>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={fetchingModels || !baseUrl.trim()}
            onClick={() => void handleFetchModels()}
            className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {fetchingModels ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <RefreshCw className="size-3" />
            )}
            {t('settings.fetchModels')}
          </Button>
        </div>

        <Input
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="gpt-4o / deepseek-chat / anthropic/claude-sonnet-4.5"
          className="font-mono text-xs"
          required
        />

        {fetchedModels.length > 0 && (
          <Select value={fetchedModels.includes(model) ? model : ''} onValueChange={setModel}>
            <SelectTrigger className="h-8 font-mono text-xs">
              <SelectValue placeholder={t('settings.pickFetchedModel')} />
            </SelectTrigger>
            <SelectContent className="max-h-60">
              {fetchedModels.map((m) => (
                <SelectItem key={m} value={m} className="font-mono text-xs">
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 pt-1">
        <div className="space-y-1.5">
          <Label className="text-xs">Role</Label>
          <Select value={role} onValueChange={(v) => setRole(v as 'agent' | 'summary' | 'both')}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="both">Agent + Summary</SelectItem>
              <SelectItem value="agent">Agent Only</SelectItem>
              <SelectItem value="summary">Summary Only</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-end pb-2">
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={isDefault} onCheckedChange={(c) => setIsDefault(Boolean(c))} />
            <span>{t('settings.setDefault')}</span>
          </label>
        </div>
      </div>

      <DialogFooter className="pt-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit">{t('common.save')}</Button>
      </DialogFooter>
    </form>
  )
}

interface AIProviderDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingProvider?: AIProvider | null
  onSaved?: (providerId?: string) => void
}

export function AIProviderDialog({
  open,
  onOpenChange,
  editingProvider = null,
  onSaved,
}: AIProviderDialogProps) {
  const { t } = useTranslation()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editingProvider ? t('settings.editProvider') : t('settings.addProvider')}
          </DialogTitle>
          <DialogDescription className="text-xs">{t('settings.providersDesc')}</DialogDescription>
        </DialogHeader>

        {open && (
          <AIProviderForm
            key={editingProvider?.id ?? 'new'}
            editingProvider={editingProvider}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
