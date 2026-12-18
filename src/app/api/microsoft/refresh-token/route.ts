import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { createClient } from '@/lib/supabase/server'
import {
  resolveMicrosoftAccessToken,
  setMicrosoftSessionCookies,
} from '@/lib/auth/microsoftServerToken'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()

    if (userError || !user) {
      return NextResponse.json(
        { error: 'Unauthorized', sessionExpired: true, requiresReauth: true },
        { status: 401 }
      )
    }

    // First, try to refresh the Supabase session (for primary Azure OAuth logins)
    const {
      data: { session: refreshedSession },
      error: refreshError,
    } = await supabase.auth.refreshSession()

    if (!refreshError && refreshedSession?.provider_token) {
      return NextResponse.json({
        accessToken: refreshedSession.provider_token,
        source: 'supabase_refresh',
        connected: true,
      })
    }

    // Otherwise resolve via connected Microsoft session, user_tokens, or app-only credentials
    const { searchParams } = new URL(request.url)
    const allowAppOnly = (searchParams.get('purpose') || 'directory') === 'directory'

    const resolved = await resolveMicrosoftAccessToken({
      supabase,
      user,
      request,
      allowAppOnly,
      forceRefresh: true,
    })

    if (resolved.accessToken) {
      const response = NextResponse.json({
        accessToken: resolved.accessToken,
        expiresAt: resolved.expiresAt,
        source: resolved.source,
        connected: true,
        msEmail: resolved.msEmail,
      })

      if (
        resolved.source === 'ms_connect_refreshed' ||
        resolved.source === 'user_tokens_refreshed'
      ) {
        setMicrosoftSessionCookies(response, {
          userId: user.id,
          accessToken: resolved.accessToken,
          refreshToken: resolved.updatedRefreshToken,
          msEmail: resolved.msEmail,
          expiresAt: resolved.expiresAt,
        })
      }

      return response
    }

    if (resolved.needsMicrosoftConnect) {
      return NextResponse.json({
        accessToken: null,
        connected: false,
        needsMicrosoftConnect: true,
        requiresReauth: false,
      })
    }

    logger.warn('Failed to refresh Microsoft token - user needs to re-authenticate')
    return NextResponse.json(
      {
        error: 'Token refresh failed. Please sign in again.',
        requiresReauth: true,
        sessionExpired: true,
      },
      { status: 401 }
    )
  } catch (error) {
    logger.error('Error refreshing Microsoft token:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
