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

  login: (username?: string) => void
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

function getInitialAuth(): boolean {
  try {
    return localStorage.getItem('hv_auth') === '1'
  } catch {
    return false
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  isAuthenticated: getInitialAuth(),
  user: {
    username: 'admin',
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

  login: (username = 'admin') => {
    try {
      localStorage.setItem('hv_auth', '1')
    } catch {
      // ignore storage errors
    }
    set((s) => ({
      isAuthenticated: true,
      user: { ...s.user, username: username || 'admin' },
    }))
  },

  logout: () => {
    try {
      localStorage.removeItem('hv_auth')
    } catch {
      // ignore
    }
    set({ isAuthenticated: false, aiDrawerOpen: false })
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
