import { create } from 'zustand'
import i18n from '@/i18n'
import type { Lang } from '@/types'

export interface AIDrawerContext {
  serverId?: string
  incidentId?: string
  prefillPrompt?: string
}

export interface ReauthRequest {
  title: string
  description: string
  onConfirm: () => void
}

interface AppState {
  isAuthenticated: boolean
  token: string | null
  user: {
    username: string
    email: string
    role: 'admin'
    twoFactorEnabled: boolean
  }
  theme: 'dark' | 'light'
  lang: Lang
  sidebarCollapsed: boolean
  aiDrawerOpen: boolean
  aiDrawerContext: AIDrawerContext | null
  reauthRequest: ReauthRequest | null

  login: (username?: string, token?: string) => void
  logout: () => void
  setTheme: (theme: 'dark' | 'light') => void
  toggleTheme: () => void
  setLang: (lang: Lang) => void
  toggleLang: () => void
  toggleSidebar: () => void
  openAIDrawer: (ctx?: AIDrawerContext) => void
  closeAIDrawer: () => void
  toggleAIDrawer: () => void
  requestReauth: (req: ReauthRequest) => void
  clearReauth: () => void
}

function getInitialTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem('hv_theme') === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function getInitialLang(): Lang {
  try {
    return localStorage.getItem('hv_lang') === 'en' ? 'en' : 'id'
  } catch {
    return 'id'
  }
}

function getInitialToken(): string | null {
  try {
    return localStorage.getItem('hv_token')
  } catch {
    return null
  }
}

function getInitialUsername(): string {
  try {
    return localStorage.getItem('hv_user') || 'admin'
  } catch {
    return 'admin'
  }
}

function getInitialAuth(): boolean {
  try {
    return Boolean(localStorage.getItem('hv_token'))
  } catch {
    return false
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  isAuthenticated: getInitialAuth(),
  token: getInitialToken(),
  user: {
    username: getInitialUsername(),
    email: 'admin@hyperview.local',
    role: 'admin',
    twoFactorEnabled: true,
  },
  theme: getInitialTheme(),
  lang: getInitialLang(),
  sidebarCollapsed: false,
  aiDrawerOpen: false,
  aiDrawerContext: null,
  reauthRequest: null,

  login: (username = 'admin', token?: string) => {
    try {
      localStorage.setItem('hv_auth', '1')
      localStorage.setItem('hv_user', username || 'admin')
      if (token) localStorage.setItem('hv_token', token)
    } catch {
      // ignore storage errors
    }
    set((s) => ({
      isAuthenticated: true,
      token: token ?? s.token,
      user: { ...s.user, username: username || 'admin' },
    }))
  },

  logout: () => {
    try {
      localStorage.removeItem('hv_auth')
      localStorage.removeItem('hv_token')
    } catch {
      // ignore
    }
    set({ isAuthenticated: false, token: null, aiDrawerOpen: false })
  },

  setTheme: (theme) => {
    try {
      localStorage.setItem('hv_theme', theme)
    } catch {
      // ignore
    }
    document.documentElement.classList.toggle('dark', theme === 'dark')
    set({ theme })
  },

  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark'
    get().setTheme(next)
  },

  setLang: (lang) => {
    try {
      localStorage.setItem('hv_lang', lang)
    } catch {
      // ignore
    }
    void i18n.changeLanguage(lang)
    set({ lang })
  },

  toggleLang: () => {
    const next = get().lang === 'id' ? 'en' : 'id'
    get().setLang(next)
  },

  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  openAIDrawer: (ctx) =>
    set({
      aiDrawerOpen: true,
      aiDrawerContext: ctx ?? null,
    }),

  closeAIDrawer: () => set({ aiDrawerOpen: false }),

  toggleAIDrawer: () => set((s) => ({ aiDrawerOpen: !s.aiDrawerOpen })),

  requestReauth: (req) => set({ reauthRequest: req }),
  clearReauth: () => set({ reauthRequest: null }),
}))

if (typeof window !== 'undefined') {
  window.addEventListener('hv:unauthorized', () => {
    useAppStore.getState().logout()
  })
}
