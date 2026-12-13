import type {
  AutonomyMode,
  Lang,
  Localized,
  PolicyDecision,
  PolicySettings,
  RiskLevel,
  Server,
} from '@/types'

export function loc(text: Localized | null | undefined, lang: Lang): string {
  if (!text) return ''
  return text[lang] || text.id || text.en || ''
}

export function formatRelativeTime(iso: string, lang: Lang): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const sec = Math.max(0, Math.floor(diffMs / 1000))
  if (sec < 45) return lang === 'id' ? 'baru saja' : 'just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return lang === 'id' ? `${min} mnt lalu` : `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return lang === 'id' ? `${hr} jam lalu` : `${hr}h ago`
  const day = Math.floor(hr / 24)
  return lang === 'id' ? `${day} hari lalu` : `${day}d ago`
}

export function formatDateTime(iso: string, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'id' ? 'id-ID' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso))
}

export function formatUptime(seconds: number, lang: Lang): string {
  if (seconds <= 0) return lang === 'id' ? 'Mati' : 'Down'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}${lang === 'id' ? 'h' : 'd'} ${hours}${lang === 'id' ? 'j' : 'h'}`
  if (hours > 0) return `${hours}${lang === 'id' ? 'j' : 'h'} ${mins}${lang === 'id' ? 'm' : 'm'}`
  return `${mins}m`
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-US').format(n)
}

export function getEffectiveMode(
  server: Server,
  policy: PolicySettings,
): { mode: AutonomyMode; source: 'server' | 'env' | 'global' } {
  if (server.modeOverride) {
    return { mode: server.modeOverride, source: 'server' }
  }
  const envMode = policy.envModes[server.env]
  if (envMode) {
    return { mode: envMode, source: 'env' }
  }
  return { mode: policy.globalMode, source: 'global' }
}

const HARD_DENY_PATTERNS: Array<{ re: RegExp; label: Localized }> = [
  {
    re: /\brm\s+(-[a-z]*[rf][a-z]*\s+)*(\/|\/\*|~\/\*|\$HOME\/\*)/i,
    label: { id: 'Penghapusan root/sistem (rm -rf)', en: 'Root/system deletion (rm -rf)' },
  },
  {
    re: /\bmkfs(\.\w+)?\b/i,
    label: { id: 'Format filesystem (mkfs)', en: 'Filesystem format (mkfs)' },
  },
  {
    re: /\bdd\b[^\n]*\bof=\/dev\//i,
    label: { id: 'Penulisan langsung ke block device (dd)', en: 'Direct block device write (dd)' },
  },
  {
    re: /\biptables\s+(-F|--flush)\b/i,
    label: { id: 'Flush seluruh aturan firewall (iptables -F)', en: 'Flush all firewall rules (iptables -F)' },
  },
  {
    re: /\b(userdel|passwd\s+root|chpasswd)\b/i,
    label: { id: 'Perubahan kredensial / hapus user sistem', en: 'System account / password modification' },
  },
  {
    re: /\bsystemctl\s+(stop|disable|mask)\s+hyperview-agent\b/i,
    label: { id: 'Mematikan hyperview-agent sendiri', en: 'Stopping hyperview-agent itself' },
  },
  {
    re: /\b(shutdown|poweroff|halt)\b/i,
    label: { id: 'Mematikan host (shutdown/poweroff)', en: 'Host poweroff / shutdown' },
  },
  {
    re: /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/i,
    label: { id: 'Download & eksekusi skrip langsung (curl | sh)', en: 'Remote download & pipe to shell (curl | sh)' },
  },
]

export function matchHardDeny(command: string | undefined): Localized | null {
  if (!command) return null
  for (const rule of HARD_DENY_PATTERNS) {
    if (rule.re.test(command)) return rule.label
  }
  return null
}

export function evaluatePolicy(opts: {
  server: Server
  risk: RiskLevel
  command?: string
  policy: PolicySettings
}): {
  decision: PolicyDecision
  reason: Localized
  effectiveMode: AutonomyMode
  modeSource: 'server' | 'env' | 'global'
} {
  const { server, risk, command, policy } = opts
  const { mode: effectiveMode, source: modeSource } = getEffectiveMode(server, policy)

  if (policy.killSwitch) {
    return {
      decision: 'DENY',
      effectiveMode,
      modeSource,
      reason: {
        id: 'Kill Switch global sedang aktif. Semua eksekusi aksi AI dihentikan sementara.',
        en: 'Global Kill Switch is active. All AI action execution is temporarily halted.',
      },
    }
  }

  const deniedMatch = matchHardDeny(command)
  if (deniedMatch) {
    return {
      decision: 'DENY',
      effectiveMode,
      modeSource,
      reason: {
        id: `Diblokir oleh Hard-Deny Guardrail (${deniedMatch.id}) — tetap ditolak di semua mode termasuk Full Access.`,
        en: `Blocked by Hard-Deny Guardrail (${deniedMatch.en}) — rejected in all modes including Full Access.`,
      },
    }
  }

  if (risk === 'read') {
    return {
      decision: 'ALLOW',
      effectiveMode,
      modeSource,
      reason: {
        id: 'Operasi read-only selalu diizinkan.',
        en: 'Read-only operations are always allowed.',
      },
    }
  }

  if (effectiveMode === 'manual') {
    return {
      decision: 'REQUIRE_APPROVAL',
      effectiveMode,
      modeSource,
      reason: {
        id: `Server ${server.name} berada di mode Manual (Admin Full Control). Persetujuan admin wajib.`,
        en: `Server ${server.name} is in Manual (Admin Full Control) mode. Admin approval required.`,
      },
    }
  }

  if (effectiveMode === 'autonomous') {
    return {
      decision: 'ALLOW',
      effectiveMode,
      modeSource,
      reason: {
        id: `Server ${server.name} berada di mode Full Access. Dieksekusi otomatis dalam batas guardrail.`,
        en: `Server ${server.name} is in Full Access mode. Executed automatically within guardrails.`,
      },
    }
  }

  // Supervised mode -> consult matrix
  const rule = policy.supervisedMatrix[risk]
  if (rule === 'auto') {
    return {
      decision: 'ALLOW',
      effectiveMode,
      modeSource,
      reason: {
        id: `Mode Sebagian mengizinkan aksi risiko "${risk}" secara otomatis.`,
        en: `Supervised mode allows "${risk}" risk actions automatically.`,
      },
    }
  }
  if (rule === 'deny') {
    return {
      decision: 'DENY',
      effectiveMode,
      modeSource,
      reason: {
        id: `Matriks Mode Sebagian melarang aksi risiko "${risk}".`,
        en: `Supervised mode matrix denies "${risk}" risk actions.`,
      },
    }
  }
  return {
    decision: 'REQUIRE_APPROVAL',
    effectiveMode,
    modeSource,
    reason: {
      id: `Mode Sebagian mewajibkan persetujuan admin untuk aksi risiko "${risk}" di ${server.name}.`,
      en: `Supervised mode requires admin approval for "${risk}" risk actions on ${server.name}.`,
    },
  }
}
