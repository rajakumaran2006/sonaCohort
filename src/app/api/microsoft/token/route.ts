import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { createClient } from '@/lib/supabase/server'
import {
  resolveMicrosoftAccessToken,
  setMicrosoftSessionCookies,
} from '@/lib/auth/microsoftServerToken'

export async function GET(request: NextRequest) {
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

    const { searchParams } = new URL(request.url)
    const purpose = searchParams.get('purpose') || 'directory'
    const allowAppOnly = purpose === 'directory'

    const resolved = await resolveMicrosoftAccessToken({
      supabase,
      user,
      request,
      allowAppOnly,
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

    logger.warn('No Microsoft token available for Azure user - session expired')
    return NextResponse.json(
      {
        error: 'Microsoft session expired. Please sign in again.',
        requiresReauth: true,
        sessionExpired: true,
      },
      { status: 401 }
    )
  } catch (error) {
    logger.error('Error getting Microsoft token:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
