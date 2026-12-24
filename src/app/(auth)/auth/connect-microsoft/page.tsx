'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { createBrowserClient } from '@supabase/ssr'
import { CircleNotch, CheckCircle, WarningCircle } from '@phosphor-icons/react'
import { MS_CONNECT_EVENT_KEY } from '@/lib/auth/microsoftConnect'

function ConnectMicrosoftContent() {
  const searchParams = useSearchParams()
  const isConnected = searchParams.get('connected') === '1'
  const errorMsg = searchParams.get('error')
  const email = searchParams.get('email') || ''
  const isPopup = searchParams.get('popup') !== '0'
  const returnTo = searchParams.get('returnTo') || '/'

  const [statusText, setStatusText] = useState('Connecting to Microsoft...')
  const oauthStartedRef = useRef(false)

  useEffect(() => {
    if (isConnected) {
      try {
        localStorage.setItem(
          MS_CONNECT_EVENT_KEY,
          JSON.stringify({ status: 'connected', email, ts: Date.now() })
        )
      } catch {
        // Ignore storage errors
      }
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage(
          { type: 'MICROSOFT_CONNECTED', email },
          window.location.origin
        )
      }
      const closeTimer = setTimeout(() => {
        window.close()
      }, 300)
      return () => clearTimeout(closeTimer)
    }

    if (errorMsg) {
      try {
        localStorage.setItem(
          MS_CONNECT_EVENT_KEY,
          JSON.stringify({ status: 'error', error: errorMsg, ts: Date.now() })
        )
      } catch {
        // Ignore storage errors
      }
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage(
          { type: 'MICROSOFT_CONNECT_ERROR', error: errorMsg },
          window.location.origin
        )
      }
      return
    }

    if (oauthStartedRef.current) return
    oauthStartedRef.current = true

    const startOAuth = async () => {
      try {
        setStatusText('Redirecting to Microsoft sign-in...')

        // Set fallback cookies in case query params are stripped by redirect config
        document.cookie = 'ms_connect_pending=1; path=/; max-age=600; SameSite=Lax'
        document.cookie = `ms_connect_popup=${isPopup ? '1' : '0'}; path=/; max-age=600; SameSite=Lax`
        document.cookie = `ms_connect_return_to=${encodeURIComponent(returnTo)}; path=/; max-age=600; SameSite=Lax`

        // Isolated Supabase browser client using a dedicated cookie name so the
        // primary username/password session cookies are never modified.
        const msClient = createBrowserClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          {
            cookieOptions: {
              name: 'sb-ms-connect-auth',
            },
          }
        )

        const callbackUrl = new URL('/auth/callback', window.location.origin)
        callbackUrl.searchParams.set('mode', 'ms-connect')
        callbackUrl.searchParams.set('popup', isPopup ? '1' : '0')
        callbackUrl.searchParams.set('returnTo', returnTo)

        const { error } = await msClient.auth.signInWithOAuth({
          provider: 'azure',
          options: {
            redirectTo: callbackUrl.toString(),
            scopes: 'email openid profile User.Read User.ReadBasic.All Mail.Send offline_access',
            queryParams: {
              prompt: 'select_account',
              access_type: 'offline',
            },
          },
        })

        if (error) {
          setStatusText(error.message || 'Failed to start Microsoft sign-in.')
        }
      } catch (err) {
        setStatusText(
          err instanceof Error ? err.message : 'Failed to connect Microsoft session.'
        )
      }
    }

    void startOAuth()
  }, [isConnected, errorMsg, email, isPopup, returnTo])

  if (isConnected) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-8 max-w-sm w-full text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
            <CheckCircle className="w-7 h-7" weight="fill" />
          </div>
          <h1 className="text-lg font-bold text-gray-900">Microsoft Connected</h1>
          <p className="text-sm text-gray-600">
            {email
              ? `Connected as ${email}. You can now search and add faculty & students.`
              : 'Microsoft directory session is now active.'}
          </p>
          <button
            type="button"
            onClick={() => window.close()}
            className="w-full py-2.5 px-4 bg-gray-900 hover:bg-gray-800 text-white text-sm font-semibold rounded-xl transition-colors"
          >
            Close Window
          </button>
        </div>
      </div>
    )
  }

  if (errorMsg) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="bg-white rounded-2xl shadow-lg border border-red-100 p-8 max-w-sm w-full text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <WarningCircle className="w-7 h-7" weight="fill" />
          </div>
          <h1 className="text-lg font-bold text-gray-900">Connection Failed</h1>
          <p className="text-sm text-red-600 break-words">{errorMsg}</p>
          <div className="flex gap-2">
            {!isPopup && (
              <a
                href={returnTo}
                className="flex-1 py-2.5 px-4 bg-gray-100 hover:bg-gray-200 text-gray-800 text-sm font-semibold rounded-xl transition-colors text-center"
              >
                Go Back
              </a>
            )}
            <button
              type="button"
              onClick={() => window.close()}
              className="flex-1 py-2.5 px-4 bg-gray-900 hover:bg-gray-800 text-white text-sm font-semibold rounded-xl transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-8 max-w-sm w-full text-center space-y-4">
        <CircleNotch className="w-8 h-8 animate-spin text-blue-600 mx-auto" />
        <p className="text-sm font-semibold text-gray-700">{statusText}</p>
      </div>
    </div>
  )
}

export default function ConnectMicrosoftPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
          <CircleNotch className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      }
    >
      <ConnectMicrosoftContent />
    </Suspense>
  )
}
