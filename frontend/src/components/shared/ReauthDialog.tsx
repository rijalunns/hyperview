import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
import { useAppStore } from '@/store/useAppStore'

export function ReauthDialog() {
  const { t } = useTranslation()
  const reauthRequest = useAppStore((s) => s.reauthRequest)
  const clearReauth = useAppStore((s) => s.clearReauth)

  const [password, setPassword] = useState('')
  const [totp, setTotp] = useState('')
  const [error, setError] = useState('')

  const handleClose = () => {
    setPassword('')
    setTotp('')
    setError('')
    clearReauth()
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!password.trim() || totp.trim().length !== 6) {
      setError(t('reauth.invalid'))
      return
    }
    const cb = reauthRequest?.onConfirm
    handleClose()
    cb?.()
  }

  return (
    <Dialog open={Boolean(reauthRequest)} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-amber-500/15 text-amber-500">
              <ShieldAlert className="size-5" />
            </div>
            <div>
              <DialogTitle>{reauthRequest?.title || t('reauth.title')}</DialogTitle>
              <DialogDescription className="mt-0.5">
                {reauthRequest?.description || t('reauth.subtitle')}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="reauth-pw">{t('reauth.passwordLabel')}</Label>
            <Input
              id="reauth-pw"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reauth-totp">{t('reauth.totpLabel')}</Label>
            <Input
              id="reauth-totp"
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              className="font-mono tracking-widest"
            />
          </div>
          <p className="text-xs text-muted-foreground">{t('reauth.hint')}</p>
          {error && <p className="text-xs font-medium text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('reauth.verify')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
