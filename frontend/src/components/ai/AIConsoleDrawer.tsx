import { useTranslation } from 'react-i18next'
import { Maximize2, Plus, TerminalSquare } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { AIConsolePanel } from '@/components/ai/AIConsolePanel'
import { useAppStore } from '@/store/useAppStore'
import { useChatStore } from '@/store/useChatStore'

export function AIConsoleDrawer() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const open = useAppStore((s) => s.aiDrawerOpen)
  const close = useAppStore((s) => s.closeAIDrawer)
  const ctx = useAppStore((s) => s.aiDrawerContext)
  const createSession = useChatStore((s) => s.createSession)

  return (
    <Sheet open={open} onOpenChange={(next) => !next && close()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
        <SheetHeader className="flex flex-row items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-md border border-border bg-muted text-foreground">
              <TerminalSquare className="size-4" />
            </div>
            <SheetTitle className="text-sm font-semibold">{t('console.title')}</SheetTitle>
          </div>
          <div className="flex items-center gap-1 pr-6">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => createSession(ctx?.serverId ?? null)}
              title={t('console.newChat')}
            >
              <Plus className="size-3.5" />
              {t('console.newChat')}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                close()
                navigate('/console')
              }}
            >
              <Maximize2 className="size-3.5" />
            </Button>
          </div>
        </SheetHeader>

        <div className="min-h-0 flex-1">
          <AIConsolePanel
            compact
            initialServerId={ctx?.serverId}
            prefillPrompt={ctx?.prefillPrompt}
          />
        </div>
      </SheetContent>
    </Sheet>
  )
}
