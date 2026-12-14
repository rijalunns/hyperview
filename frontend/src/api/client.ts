export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let token: string | null = null
  try {
    token = localStorage.getItem('hv_token')
  } catch {
    token = null
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  }
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`
  }

  const res = await fetch(path, {
    ...init,
    headers,
  })
  if (res.status === 401 && !path.startsWith('/api/auth/login')) {
    try {
      localStorage.removeItem('hv_token')
      localStorage.removeItem('hv_auth')
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('hv:unauthorized'))
    }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new Error(text || `HTTP ${res.status}`)
  }
  return (await res.json()) as T
}
