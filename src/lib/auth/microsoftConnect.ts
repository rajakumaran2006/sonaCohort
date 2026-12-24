'use client'

export interface MicrosoftConnectResult {
  connected: boolean
  email?: string
  error?: string
  redirected?: boolean
}

export const MS_CONNECT_EVENT_KEY = 'ms_connect_event'

/**
 * Opens an isolated Microsoft OAuth flow (in a popup window when possible)
 * so users logged in via username & password can connect a Microsoft Graph
 * session without logging out or replacing their primary app account.
 */
export function connectMicrosoftSession(returnTo?: string): Promise<MicrosoftConnectResult> {
  if (typeof window === 'undefined') {
    return Promise.resolve({ connected: false, error: 'Window unavailable' })
  }

  const targetReturnTo =
    returnTo || `${window.location.pathname}${window.location.search}`

  const width = 520
  const height = 680
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2))
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2))

  const connectUrl = `/auth/connect-microsoft?popup=1&returnTo=${encodeURIComponent(targetReturnTo)}`
  const popup = window.open(
    connectUrl,
    'sona_ms_connect',
    `width=${width},height=${height},left=${left},top=${top},scrollbars=yes,resizable=yes`
  )

  if (!popup || popup.closed || typeof popup.closed === 'undefined') {
    // Popup blocked — fall back to full-page navigation and return back here afterwards
    window.location.href = `/auth/connect-microsoft?popup=0&returnTo=${encodeURIComponent(targetReturnTo)}`
    return Promise.resolve({ connected: false, redirected: true })
  }

  try {
    localStorage.removeItem(MS_CONNECT_EVENT_KEY)
  } catch {
    // Ignore storage error
  }

  return new Promise<MicrosoftConnectResult>((resolve) => {
    let settled = false

    const cleanup = () => {
      window.removeEventListener('message', handleMessage)
      window.removeEventListener('storage', handleStorage)
      clearInterval(pollTimer)
      clearTimeout(timeoutTimer)
    }

    const finish = (result: MicrosoftConnectResult) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const payload = event.data as {
        type?: string
        email?: string
        error?: string
      } | null
      if (!payload) return

      if (payload.type === 'MICROSOFT_CONNECTED') {
        finish({ connected: true, email: payload.email })
      } else if (payload.type === 'MICROSOFT_CONNECT_ERROR') {
        finish({
          connected: false,
          error: payload.error || 'Failed to connect Microsoft session.',
        })
      }
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== MS_CONNECT_EVENT_KEY || !event.newValue) return
      try {
        const parsed = JSON.parse(event.newValue) as {
          status?: string
          email?: string
          error?: string
        }
        if (parsed.status === 'connected') {
          finish({ connected: true, email: parsed.email })
        } else if (parsed.status === 'error') {
          finish({
            connected: false,
            error: parsed.error || 'Failed to connect Microsoft session.',
          })
        }
      } catch {
        // Ignore parse errors
      }
    }

    let verifying = false
    const verifyViaServer = async () => {
      if (verifying || settled) return
      verifying = true
      try {
        const res = await fetch('/api/microsoft/token?purpose=directory&check=1')
        const data = await res.json()
        if (res.ok && data.connected && data.accessToken) {
          finish({ connected: true, email: data.msEmail })
          return
        }
      } catch {
        // Ignore verification error
      } finally {
        verifying = false
      }
      finish({ connected: false, error: 'Microsoft sign-in window was closed.' })
    }

    const pollTimer = setInterval(() => {
      try {
        const raw = localStorage.getItem(MS_CONNECT_EVENT_KEY)
        if (raw) {
          const parsed = JSON.parse(raw) as {
            status?: string
            email?: string
            error?: string
          }
          if (parsed.status === 'connected') {
            localStorage.removeItem(MS_CONNECT_EVENT_KEY)
            finish({ connected: true, email: parsed.email })
            return
          } else if (parsed.status === 'error') {
            localStorage.removeItem(MS_CONNECT_EVENT_KEY)
            finish({
              connected: false,
              error: parsed.error || 'Failed to connect Microsoft session.',
            })
            return
          }
        }
      } catch {
        // Ignore storage error
      }

      if (popup.closed) {
        void verifyViaServer()
      }
    }, 450)

    // Safety timeout after 5 minutes
    const timeoutTimer = setTimeout(() => {
      finish({ connected: false, error: 'Microsoft connection timed out.' })
    }, 5 * 60 * 1000)

    window.addEventListener('message', handleMessage)
    window.addEventListener('storage', handleStorage)
  })
}

export async function disconnectMicrosoftSession(): Promise<void> {
  await fetch('/api/auth/logout?scope=microsoft', { method: 'POST' })
}
