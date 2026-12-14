import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Activity, ArrowLeft, KeyRound, Languages, Loader2, Moon, ShieldCheck, Sun } from 'lucide-react'
import { toast } from 'sonner'
import { apiFetch } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAppStore } from '@/store/useAppStore'

export function LoginPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const login = useAppStore((s) => s.login)
  const theme = useAppStore((s) => s.theme)
  const lang = useAppStore((s) => s.lang)
  const toggleTheme = useAppStore((s) => s.toggleTheme)
  const toggleLang = useAppStore((s) => s.toggleLang)

  const [step, setStep] = useState<'creds' | 'totp'>('creds')
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('hyperview')
  const [totp, setTotp] = useState('123456')
  const [loading, setLoading] = useState(false)

  const performLogin = async (u: string, p: string) => {
    setLoading(true)
    try {
      const res = await apiFetch<{ token: string; user: { username: string } }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: u, password: p }),
      })
      login(res.user.username, res.token)
      navigate('/')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  const handleCreds = (e: React.FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password.trim()) return
    setStep('totp')
  }

  const handleTotp = (e: React.FormEvent) => {
    e.preventDefault()
    if (totp.trim().length !== 6) return
    void performLogin(username.trim(), password)
  }

  const handleQuickDemo = () => {
    void performLogin(username.trim() || 'admin', password || 'hyperview')
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background p-4">
      {/* Top right quick controls */}
      <div className="absolute right-4 top-4 flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={toggleLang} className="gap-1.5 text-xs uppercase">
          <Languages className="size-3.5" />
          {lang}
        </Button>
        <Button variant="outline" size="icon-sm" onClick={toggleTheme}>
          {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
      </div>

      <Card className="relative w-full max-w-sm border-border shadow-none">
        <CardHeader className="text-center">
          <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Activity className="size-5" />
          </div>
          <CardTitle className="text-lg font-semibold tracking-tight">
            {step === 'creds' ? t('login.title') : t('login.totpTitle')}
          </CardTitle>
          <CardDescription className="text-xs">
            {step === 'creds' ? t('login.subtitle') : t('login.totpSubtitle')}
          </CardDescription>
        </CardHeader>

        <CardContent>
          {step === 'creds' ? (
            <form onSubmit={handleCreds} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="login-user">{t('login.username')}</Label>
                <Input
                  id="login-user"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="login-pass">{t('login.password')}</Label>
                <Input
                  id="login-pass"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full">
                {t('login.signIn')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleQuickDemo}
                className="w-full gap-2"
              >
                <KeyRound className="size-4 text-muted-foreground" />
                {t('login.demoLogin')}
              </Button>
              <p className="text-center text-xs text-muted-foreground">{t('login.hintCreds')}</p>
            </form>
          ) : (
            <form onSubmit={handleTotp} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="login-totp" className="flex items-center gap-1.5">
                  <ShieldCheck className="size-4 text-emerald-500" />
                  {t('login.totpCode')}
                </Label>
                <Input
                  id="login-totp"
                  value={totp}
                  onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="text-center font-mono text-lg tracking-[0.4em]"
                  autoFocus
                />
              </div>
              <Button type="submit" disabled={loading} className="w-full">
                {loading && <Loader2 className="size-4 animate-spin" />}
                {t('login.verifyTotp')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setStep('creds')}
                className="w-full gap-1.5 text-xs"
              >
                <ArrowLeft className="size-3.5" />
                {t('login.back')}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
