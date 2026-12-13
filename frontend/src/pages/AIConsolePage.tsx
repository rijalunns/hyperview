import { useTranslation } from 'react-i18next'
import { MessageSquare, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AIConsolePanel } from '@/components/ai/AIConsolePanel'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { useChatStore } from '@/store/useChatStore'

export function AIConsolePage() {
  const { t } = useTranslation()
  const lang = useAppStore((s) => s.lang)

  const sessions = useChatStore((s) => s.sessions)
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const createSession = useChatStore((s) => s.createSession)
  const selectSession = useChatStore((s) => s.selectSession)
  const deleteSession = useChatStore((s) => s.deleteSession)

  return (
    <div className="-m-4 flex h-[calc(100vh-3.5rem)] overflow-hidden sm:-m-6">
      {/* Left session list */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-card/40 md:flex">
        <div className="flex items-center justify-between border-b border-border p-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('console.sessions')}
          </span>
          <Button size="xs" onClick={() => createSession(null)} className="gap-1">
            <Plus className="size-3.5" />
            {t('console.newChat')}
          </Button>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {sessions.map((sess) => (
            <div
              key={sess.id}
              onClick={() => selectSession(sess.id)}
              className={cn(
                'group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition',
                sess.id === activeSessionId
                  ? 'bg-accent text-accent-foreground font-medium'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <MessageSquare className="size-3.5 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate">{sess.title}</div>
                  <div className="text-[10px] opacity-70">{formatRelativeTime(sess.createdAt, lang)}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  deleteSession(sess.id)
                }}
                className="opacity-0 transition hover:text-destructive group-hover:opacity-100"
                title={t('common.delete')}
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Main console */}
      <div className="min-w-0 flex-1">
        <AIConsolePanel />
      </div>
    </div>
  )
}
