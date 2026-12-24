import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@/lib/supabase/server'
import { RoleDetectionService } from '@/lib/services/roleDetectionService'
import { MicrosoftTokenService } from '@/lib/auth/microsoftTokenService'
import { setMicrosoftSessionCookies } from '@/lib/auth/microsoftServerToken'
import { FacultyService } from '@/lib/services/facultyService'
import { peertutorsAuthService } from '@/lib/auth/peerTutorAuthService'
import { StudentService } from '@/lib/services/studentService'
import { logger } from '@/lib/logger'

function setAzureAuthMethodCookie(response: NextResponse): NextResponse {
  response.cookies.set('auth_login_method', 'azure', {
    path: '/',
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 2592000,
  })
  return response
}

function clearMsConnectTempCookies(response: NextResponse, allCookies: { name: string }[]): void {
  response.cookies.delete('ms_connect_pending')
  response.cookies.delete('ms_connect_popup')
  response.cookies.delete('ms_connect_return_to')
  for (const c of allCookies) {
    if (c.name.startsWith('sb-ms-connect-auth')) {
      response.cookies.delete(c.name)
    }
  }
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const next = searchParams.get('next') ?? '/'
  const cookieStore = await cookies()
  const isMsConnect =
    searchParams.get('mode') === 'ms-connect' ||
    cookieStore.get('ms_connect_pending')?.value === '1'
  const isPopup =
    searchParams.get('popup') !== undefined && searchParams.get('popup') !== null
      ? searchParams.get('popup') !== '0'
      : cookieStore.get('ms_connect_popup')?.value !== '0'
  const rawReturnTo =
    searchParams.get('returnTo') ||
    (cookieStore.get('ms_connect_return_to')?.value
      ? decodeURIComponent(cookieStore.get('ms_connect_return_to')!.value)
      : '/')
  const safeReturnTo = rawReturnTo.startsWith('/') ? rawReturnTo : '/'

  // Check if provider returned an error in query params (e.g. access_denied, consent_required)
  const authError = searchParams.get('error_description') || searchParams.get('error')
  if (authError) {
    logger.error('Auth callback received error from provider:', {
      error: searchParams.get('error'),
      error_description: searchParams.get('error_description'),
      error_code: searchParams.get('error_code')
    })
    if (isMsConnect) {
      const errRes = NextResponse.redirect(
        `${origin}/auth/connect-microsoft?popup=${isPopup ? '1' : '0'}&error=${encodeURIComponent(authError)}&returnTo=${encodeURIComponent(safeReturnTo)}`
      )
      clearMsConnectTempCookies(errRes, request.cookies.getAll())
      return errRes
    }
    return NextResponse.redirect(`${origin}/auth/auth-code-error?error=${encodeURIComponent(authError)}`)
  }

  // Handle secondary Microsoft Graph connection (for username/password logins)
  // without touching the primary user's Supabase auth cookies.
  if (isMsConnect && code) {
    try {
      const supabase = await createClient()
      const { data: { user: mainUser } } = await supabase.auth.getUser()

      if (!mainUser) {
        const loginUrl = new URL('/login', origin)
        loginUrl.searchParams.set('session_expired', 'true')
        const res = NextResponse.redirect(loginUrl)
        clearMsConnectTempCookies(res, request.cookies.getAll())
        return res
      }

      const msSupabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
          cookieOptions: {
            name: 'sb-ms-connect-auth',
          },
          cookies: {
            getAll() {
              return cookieStore.getAll()
            },
            setAll() {
              // Intentionally ignored so secondary Microsoft OAuth never alters primary session cookies
            },
          },
        }
      )

      const { data: msData, error: msError } = await msSupabase.auth.exchangeCodeForSession(code)

      if (msError || !msData.session?.provider_token) {
        const errMessage = msError?.message || 'Could not obtain Microsoft access token.'
        logger.error('Failed isolated Microsoft connect code exchange:', msError)
        const errRes = NextResponse.redirect(
          `${origin}/auth/connect-microsoft?popup=${isPopup ? '1' : '0'}&error=${encodeURIComponent(errMessage)}&returnTo=${encodeURIComponent(safeReturnTo)}`
        )
        clearMsConnectTempCookies(errRes, request.cookies.getAll())
        return errRes
      }

      const msEmail = msData.user?.email || msData.user?.user_metadata?.email || ''
      const providerToken = msData.session.provider_token
      const providerRefreshToken = msData.session.provider_refresh_token

      if (providerRefreshToken) {
        await MicrosoftTokenService.storeRefreshToken(
          mainUser.id,
          providerRefreshToken,
          supabase
        )
      }

      const targetUrl = isPopup
        ? `${origin}/auth/connect-microsoft?connected=1&popup=1&email=${encodeURIComponent(msEmail)}`
        : `${origin}${safeReturnTo}`

      const response = NextResponse.redirect(targetUrl)
      setMicrosoftSessionCookies(response, {
        userId: mainUser.id,
        accessToken: providerToken,
        refreshToken: providerRefreshToken,
        msEmail,
      })
      clearMsConnectTempCookies(response, request.cookies.getAll())
      return response
    } catch (err) {
      logger.error('Unexpected error in ms-connect callback:', err)
      const errRes = NextResponse.redirect(
        `${origin}/auth/connect-microsoft?popup=${isPopup ? '1' : '0'}&error=${encodeURIComponent('Failed to connect Microsoft session.')}&returnTo=${encodeURIComponent(safeReturnTo)}`
      )
      clearMsConnectTempCookies(errRes, request.cookies.getAll())
      return errRes
    }
  }

  if (code) {
    const supabase = await createClient()
    const { error, data } = await supabase.auth.exchangeCodeForSession(code)
    
    if (!error && data.user) {
      // Store the Microsoft refresh token for future token refreshes
      if (data.session?.provider_refresh_token) {
        await MicrosoftTokenService.storeRefreshToken(
          data.user.id,
          data.session.provider_refresh_token
        )
        logger.info('Stored Microsoft refresh token for user:', data.user.id)
      }
      
      const userEmail = data.user.email
      
      if (!userEmail) {
        logger.error('No email found for user')
        return NextResponse.redirect(`${origin}/login?error=no_email`)
      }

      try {
        // Detect all available roles for the user
        const { roles, dashboardPaths } = await RoleDetectionService.detectUserRoles(userEmail, supabase)
        
        logger.info(`Detected roles for ${userEmail}:`, roles)

        // If user has no active roles, distinguish inactive batch vs unallocated account
        if (roles.length === 0) {
          const hasInactiveOnly = await RoleDetectionService.hasInactiveOnlyAccess(userEmail, supabase)
          logger.info(`User ${userEmail} has no active access (inactiveOnly=${hasInactiveOnly})`)
          await supabase.auth.signOut()
          return NextResponse.redirect(`${origin}/login?error=${hasInactiveOnly ? 'inactive_batch' : 'no_access'}`)
        }

        // If user has exactly one role, check whether they have multiple batches/allocations
        const safeNext = next && next !== '/' && next.startsWith('/') && !next.startsWith('//') ? next : ''
        const nextQuery = safeNext ? `?next=${encodeURIComponent(safeNext)}` : ''
        const nextAmpQuery = safeNext ? `&next=${encodeURIComponent(safeNext)}` : ''
        const isSafeNextForRole = (r: string) => {
          if (!safeNext) return false
          const map: Record<string, string[]> = {
            admin: ['/admin', '/superadmin'],
            faculty: ['/faculty', '/faculty-portal', '/incharge'],
            peer: ['/peer'],
            student: ['/student'],
          }
          return (map[r] || []).some(p => safeNext === p || safeNext.startsWith(`${p}/`))
        }

        if (roles.length === 1) {
          const role = roles[0]
          const roleTarget = isSafeNextForRole(role) ? safeNext : ''

          // Check if single-role faculty has multiple active batches
          if (role === 'faculty') {
            const departments = await FacultyService.getAllFacultyDepartments(userEmail, supabase)
            if (departments.length > 1) {
              logger.info(`Faculty ${userEmail} has ${departments.length} active batches, redirecting to select-department`)
              const response = NextResponse.redirect(`${origin}/auth/select-department${nextQuery}`)
              response.cookies.set('user_role', 'faculty', {
                path: '/',
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax'
              })
              return setAzureAuthMethodCookie(response)
            } else if (departments.length === 1) {
              const dashboardPath = roleTarget || dashboardPaths[role] || '/faculty/dashboard'
              const response = NextResponse.redirect(`${origin}${dashboardPath}`)
              response.cookies.set('user_role', 'faculty', {
                path: '/',
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax'
              })
              response.cookies.set('active_faculty_dept_id', departments[0].id, {
                path: '/',
                httpOnly: false,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax',
                maxAge: 2592000
              })
              return setAzureAuthMethodCookie(response)
            }
          }

          // Check if single-role peer tutor has multiple allocations
          if (role === 'peer') {
            const allocations = await peertutorsAuthService.getAllpeertutorsByEmail(userEmail, supabase)
            if (allocations.length > 1) {
              logger.info(`Peer tutor ${userEmail} has ${allocations.length} allocations, redirecting to select-department`)
              const response = NextResponse.redirect(`${origin}/auth/select-department?role=peer${nextAmpQuery}`)
              response.cookies.set('user_role', 'peer', {
                path: '/',
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax'
              })
              return setAzureAuthMethodCookie(response)
            } else if (allocations.length === 1) {
              const dashboardPath = roleTarget || dashboardPaths[role] || '/peer/dashboard'
              const response = NextResponse.redirect(`${origin}${dashboardPath}`)
              response.cookies.set('user_role', 'peer', {
                path: '/',
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax'
              })
              response.cookies.set('active_peer_tutor_id', allocations[0].id, {
                path: '/',
                httpOnly: false,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax',
                maxAge: 2592000
              })
              return setAzureAuthMethodCookie(response)
            }
          }

          // Check if single-role student has multiple active batch allocations
          if (role === 'student') {
            const studentAllocs = await StudentService.getAllStudentAllocationsByEmail(userEmail, supabase)

            if (studentAllocs.length > 1) {
              logger.info(`Student ${userEmail} has ${studentAllocs.length} active batch allocations, redirecting to select-department`)
              const response = NextResponse.redirect(`${origin}/auth/select-department?role=student${nextAmpQuery}`)
              response.cookies.set('user_role', 'student', {
                path: '/',
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax'
              })
              return setAzureAuthMethodCookie(response)
            } else if (studentAllocs.length === 1) {
              const dashboardPath = roleTarget || dashboardPaths[role] || '/student/dashboard'
              const response = NextResponse.redirect(`${origin}${dashboardPath}`)
              response.cookies.set('user_role', 'student', {
                path: '/',
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax'
              })
              response.cookies.set('active_student_id', studentAllocs[0].id, {
                path: '/',
                httpOnly: false,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax',
                maxAge: 2592000
              })
              return setAzureAuthMethodCookie(response)
            }
          }

          const dashboardPath = roleTarget || dashboardPaths[role]
          logger.info(`User has single role: ${role}, redirecting to ${dashboardPath}`)
          
          // Store the selected role
          const response = NextResponse.redirect(`${origin}${dashboardPath}`)
          response.cookies.set('user_role', role, { 
            path: '/',
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax'
          })
          return setAzureAuthMethodCookie(response)
        }

        // If user has multiple roles, redirect to role selection page
        logger.info(`User has multiple roles: ${roles.join(', ')}, redirecting to role selection`)
        const pathsParam = encodeURIComponent(JSON.stringify(dashboardPaths))
        const response = NextResponse.redirect(`${origin}/auth/select-role?roles=${roles.join(',')}&paths=${pathsParam}${nextAmpQuery}`)
        return setAzureAuthMethodCookie(response)

      } catch (roleError) {
        logger.error('Error detecting user roles:', roleError)
        await supabase.auth.signOut()
        return NextResponse.redirect(`${origin}/login?error=role_detection_failed`)
      }
    } else if (error) {
      logger.error('Error exchanging code for session:', error)
      return NextResponse.redirect(`${origin}/login?error=auth_failed`)
    }
  }

  // return the user to an error page with instructions
  const fallbackError = searchParams.get('error') || 'Authentication flow failed or session code was missing. Please try logging in again.'
  return NextResponse.redirect(`${origin}/auth/auth-code-error?error=${encodeURIComponent(fallbackError)}`)
}
