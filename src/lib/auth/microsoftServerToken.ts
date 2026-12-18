import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { SupabaseClient, User } from '@supabase/supabase-js'
import { MicrosoftTokenService } from '@/lib/auth/microsoftTokenService'
import { logger } from '@/lib/logger'

export const MS_GRAPH_ACCESS_COOKIE = 'ms_graph_access'
export const MS_GRAPH_REFRESH_COOKIE = 'ms_graph_refresh'

interface AccessCookiePayload {
  accessToken: string
  expiresAt: number
  userId: string
  msEmail?: string
}

interface RefreshCookiePayload {
  refreshToken: string
  userId: string
  msEmail?: string
}

// In-memory cache for optional Azure client_credentials token (directory read fallback)
let cachedAppToken: { accessToken: string; expiresAt: number } | null = null
let appTokenUnavailableUntil = 0

function parseJsonCookie<T>(raw: string | undefined): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export function setMicrosoftSessionCookies(
  response: NextResponse,
  params: {
    userId: string
    accessToken?: string | null
    refreshToken?: string | null
    msEmail?: string
    expiresAt?: number
  }
): void {
  const isProd = process.env.NODE_ENV === 'production'
  const expiresAt = params.expiresAt || Date.now() + 50 * 60 * 1000

  if (params.accessToken) {
    const accessPayload: AccessCookiePayload = {
      accessToken: params.accessToken,
      expiresAt,
      userId: params.userId,
      msEmail: params.msEmail,
    }
    response.cookies.set(MS_GRAPH_ACCESS_COOKIE, JSON.stringify(accessPayload), {
      path: '/',
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: 60 * 60, // 1 hour
    })
  }

  if (params.refreshToken) {
    const refreshPayload: RefreshCookiePayload = {
      refreshToken: params.refreshToken,
      userId: params.userId,
      msEmail: params.msEmail,
    }
    response.cookies.set(MS_GRAPH_REFRESH_COOKIE, JSON.stringify(refreshPayload), {
      path: '/',
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30, // 30 days
    })
  }
}

export function clearMicrosoftSessionCookies(response: NextResponse): void {
  response.cookies.delete(MS_GRAPH_ACCESS_COOKIE)
  response.cookies.delete(MS_GRAPH_REFRESH_COOKIE)
}

async function getAppOnlyDirectoryToken(): Promise<string | null> {
  const now = Date.now()
  if (cachedAppToken && now < cachedAppToken.expiresAt - 60_000) {
    return cachedAppToken.accessToken
  }
  if (now < appTokenUnavailableUntil) {
    return null
  }

  const clientId = process.env.AZURE_CLIENT_ID
  const clientSecret = process.env.AZURE_CLIENT_SECRET
  const tenantId = process.env.AZURE_TENANT_ID

  if (!clientId || !clientSecret || !tenantId || tenantId === 'common') {
    appTokenUnavailableUntil = now + 10 * 60 * 1000
    return null
  }

  try {
    const tokenEndpoint = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`
    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
      scope: 'https://graph.microsoft.com/.default',
    })

    const res = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })

    if (!res.ok) {
      appTokenUnavailableUntil = now + 10 * 60 * 1000
      return null
    }

    const data = await res.json()
    if (!data.access_token) {
      appTokenUnavailableUntil = now + 10 * 60 * 1000
      return null
    }

    cachedAppToken = {
      accessToken: data.access_token,
      expiresAt: now + (data.expires_in ? data.expires_in * 1000 : 3500 * 1000),
    }
    return cachedAppToken.accessToken
  } catch (error) {
    logger.warn('App-only Microsoft token lookup failed:', error)
    appTokenUnavailableUntil = now + 5 * 60 * 1000
    return null
  }
}

export interface ResolvedMicrosoftToken {
  accessToken: string | null
  source:
    | 'session'
    | 'ms_connect_cookie'
    | 'ms_connect_refreshed'
    | 'user_tokens_refreshed'
    | 'app_credentials'
    | 'none'
  connected: boolean
  msEmail?: string
  expiresAt?: number
  needsMicrosoftConnect?: boolean
  requiresReauth?: boolean
  updatedRefreshToken?: string
}

export async function resolveMicrosoftAccessToken(params: {
  supabase: SupabaseClient
  user: User
  request?: NextRequest
  allowAppOnly?: boolean
  forceRefresh?: boolean
}): Promise<ResolvedMicrosoftToken> {
  const { supabase, user, request, allowAppOnly = false, forceRefresh = false } = params
  const cookieStore = request ? request.cookies : await cookies()

  const loginMethodCookie = cookieStore.get('auth_login_method')?.value
  const isAzurePrimaryLogin =
    loginMethodCookie === 'azure' ||
    (!loginMethodCookie && user.app_metadata?.provider === 'azure')

  // 1. Check active Supabase session.provider_token (unless forceRefresh is requested)
  const {
    data: { session },
  } = await supabase.auth.getSession()

  if (!forceRefresh && session?.provider_token) {
    return {
      accessToken: session.provider_token,
      source: 'session',
      connected: true,
      msEmail: user.email || undefined,
    }
  }

  // 2. Check connected Microsoft Graph cookie (bound to this user.id)
  const accessCookie = parseJsonCookie<AccessCookiePayload>(
    cookieStore.get(MS_GRAPH_ACCESS_COOKIE)?.value
  )
  if (
    !forceRefresh &&
    accessCookie &&
    accessCookie.userId === user.id &&
    accessCookie.accessToken &&
    accessCookie.expiresAt > Date.now() + 60_000
  ) {
    return {
      accessToken: accessCookie.accessToken,
      source: 'ms_connect_cookie',
      connected: true,
      msEmail: accessCookie.msEmail,
      expiresAt: accessCookie.expiresAt,
    }
  }

  // 3. Try refreshing via connected Microsoft refresh cookie
  const refreshCookie = parseJsonCookie<RefreshCookiePayload>(
    cookieStore.get(MS_GRAPH_REFRESH_COOKIE)?.value
  )
  if (refreshCookie && refreshCookie.userId === user.id && refreshCookie.refreshToken) {
    const refreshed = await MicrosoftTokenService.refreshWithRefreshToken(
      refreshCookie.refreshToken,
      user.id,
      supabase
    )
    if (refreshed?.accessToken) {
      return {
        accessToken: refreshed.accessToken,
        source: 'ms_connect_refreshed',
        connected: true,
        msEmail: refreshCookie.msEmail,
        expiresAt: refreshed.expiresAt,
        updatedRefreshToken: refreshed.refreshToken,
      }
    }
  }

  // 4. Try refreshing via user_tokens table
  const tokenData = await MicrosoftTokenService.refreshAccessToken(user.id, supabase)
  if (tokenData?.accessToken) {
    return {
      accessToken: tokenData.accessToken,
      source: 'user_tokens_refreshed',
      connected: true,
      msEmail: accessCookie?.msEmail || refreshCookie?.msEmail || user.email || undefined,
      expiresAt: tokenData.expiresAt,
      updatedRefreshToken: tokenData.refreshToken,
    }
  }

  // 5. Try optional app-only client_credentials for directory reads when logged in via password
  if (allowAppOnly && !isAzurePrimaryLogin) {
    const appToken = await getAppOnlyDirectoryToken()
    if (appToken) {
      return {
        accessToken: appToken,
        source: 'app_credentials',
        connected: true,
      }
    }
  }

  // 6. No Microsoft token available:
  //    - If user logged in via Microsoft OAuth, their Microsoft session expired -> force re-auth.
  //    - If user logged in via username & password, prompt to connect Microsoft (do NOT log them out!).
  if (isAzurePrimaryLogin) {
    return {
      accessToken: null,
      source: 'none',
      connected: false,
      requiresReauth: true,
    }
  }

  return {
    accessToken: null,
    source: 'none',
    connected: false,
    needsMicrosoftConnect: true,
  }
}
