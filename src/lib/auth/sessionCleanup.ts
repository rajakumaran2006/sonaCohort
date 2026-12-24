export const SESSION_EXPIRED_STORAGE_KEY = 'sona_session_expired_notice'
export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Please sign in again.'

const PROTECTED_PREFIXES = [
  '/admin',
  '/faculty',
  '/faculty-portal',
  '/peer',
  '/student',
  '/superadmin',
  '/incharge',
  '/auth/select-role',
  '/auth/select-department',
  '/auth/detect-role',
]

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

/**
 * Clears all client-accessible auth, role, and batch state from localStorage,
 * sessionStorage, and non-httpOnly cookies.
 */
export function clearClientAuthStorage(): void {
  if (typeof window === 'undefined') return

  localStorage.removeItem('user_mode')
  localStorage.removeItem('active_faculty_dept_id')
  localStorage.removeItem('active_peer_tutor_id')
  localStorage.removeItem('active_student_id')
  localStorage.removeItem('ms_connect_event')

  for (const storage of [localStorage, sessionStorage]) {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i)
      if (
        key &&
        (key.startsWith('active_faculty_dept_id_') ||
          key.startsWith('active_peer_tutor_id_') ||
          key.startsWith('active_student_id_') ||
          key.startsWith('sb-'))
      ) {
        storage.removeItem(key)
      }
    }
  }

  const cookiesToClear = [
    'active_faculty_dept_id',
    'active_peer_tutor_id',
    'active_student_id',
    'auth_login_method',
    'ms_connect_pending',
    'ms_connect_popup',
    'ms_connect_return_to',
  ]

  const secureFlag = window.location.protocol === 'https:' ? '; Secure' : ''
  for (const name of cookiesToClear) {
    document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax${secureFlag}`
  }

  // Clear any non-httpOnly Supabase cookies that might remain on document.cookie
  const allCookies = document.cookie.split(';')
  for (const rawCookie of allCookies) {
    const cookieName = rawCookie.split('=')[0]?.trim()
    if (
      cookieName &&
      ((cookieName.startsWith('sb-') && cookieName.includes('-auth-token')) ||
        cookieName.startsWith('sb-ms-connect-auth'))
    ) {
      document.cookie = `${cookieName}=; path=/; max-age=0; SameSite=Lax${secureFlag}`
    }
  }
}

export function setSessionExpiredNotice(message: string = SESSION_EXPIRED_MESSAGE): void {
  if (typeof window === 'undefined') return
  try {
    sessionStorage.setItem(SESSION_EXPIRED_STORAGE_KEY, message)
  } catch {
    // Ignore storage errors
  }
}

export function consumeSessionExpiredNotice(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const notice = sessionStorage.getItem(SESSION_EXPIRED_STORAGE_KEY)
    if (notice) {
      sessionStorage.removeItem(SESSION_EXPIRED_STORAGE_KEY)
      return notice
    }
  } catch {
    // Ignore storage errors
  }
  return null
}

export function getLoginMethodCookie(): 'azure' | 'password' | null {
  if (typeof document === 'undefined') return null
  const match = document.cookie.match(/(?:^|;\s*)auth_login_method=([^;]+)/)
  const val = match?.[1]
  if (val === 'azure' || val === 'password') return val
  return null
}

export function setLoginMethodCookie(method: 'azure' | 'password'): void {
  if (typeof document === 'undefined') return
  const secureFlag = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `auth_login_method=${method}; path=/; max-age=2592000; SameSite=Lax${secureFlag}`
}
