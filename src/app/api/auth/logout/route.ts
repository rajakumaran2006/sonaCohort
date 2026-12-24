import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { clearMicrosoftSessionCookies } from '@/lib/auth/microsoftServerToken'
import { MicrosoftTokenService } from '@/lib/auth/microsoftTokenService'
import { logger } from '@/lib/logger'

/**
 * Server-side logout helper that clears httpOnly role, auth, and Microsoft
 * Graph cookies (useful when logging out manually or on session expiration).
 */
export async function POST(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const scope = searchParams.get('scope') // 'microsoft' | null (full logout)

    const response = NextResponse.json({ success: true })

    if (scope === 'microsoft') {
      try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (user?.id) {
          await MicrosoftTokenService.deleteRefreshToken(user.id)
        }
      } catch (err) {
        logger.warn('Failed to delete stored Microsoft refresh token during scope disconnect:', err)
      }
      clearMicrosoftSessionCookies(response)
      return response
    }

    try {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (user?.id) {
        await MicrosoftTokenService.deleteRefreshToken(user.id)
      }
      await supabase.auth.signOut()
    } catch (err) {
      logger.warn('Supabase signOut during /api/auth/logout failed (clearing cookies anyway):', err)
    }

    clearMicrosoftSessionCookies(response)

    const cookiesToDelete = [
      'user_role',
      'auth_login_method',
      'active_faculty_dept_id',
      'active_peer_tutor_id',
      'active_student_id',
      'ms_connect_pending',
      'ms_connect_popup',
      'ms_connect_return_to',
    ]

    for (const name of cookiesToDelete) {
      response.cookies.delete(name)
    }

    for (const cookie of request.cookies.getAll()) {
      if (
        (cookie.name.startsWith('sb-') && cookie.name.includes('-auth-token')) ||
        cookie.name.startsWith('sb-ms-connect-auth')
      ) {
        response.cookies.delete(cookie.name)
      }
    }

    return response
  } catch (error) {
    logger.error('Error in /api/auth/logout:', error)
    return NextResponse.json({ success: false }, { status: 500 })
  }
}
