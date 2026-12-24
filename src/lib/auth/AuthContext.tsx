'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { User, Session } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { NotificationService } from '@/lib/utils/notificationService'
import {
  clearClientAuthStorage,
  getLoginMethodCookie,
  isProtectedPath,
  SESSION_EXPIRED_MESSAGE,
  setLoginMethodCookie,
  setSessionExpiredNotice,
} from '@/lib/auth/sessionCleanup'
import { toast } from 'sonner'
import { logger } from '@/lib/logger'

type UserMode = 'admin' | 'faculty' | 'peer' | 'student'

interface AuthContextType {
  user: User | null
  session: Session | null
  loading: boolean
  signInWithMicrosoft: () => Promise<void>
  signInWithPassword: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  userMode: UserMode
  setUserMode: (mode: UserMode) => void
  // Keep backward compatibility
  isFacultyMode: boolean
  setIsFacultyMode: (mode: boolean) => void
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

function isAuthFailureError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false

  const e = err as { status?: number; name?: string; code?: string; message?: string }
  if (e.status === 401 || e.status === 403) return true
  if (e.name === 'AuthSessionMissingError') return true

  const combined = `${e.code || ''} ${e.message || ''}`.toLowerCase()
  return (
    combined.includes('session_not_found') ||
    combined.includes('refresh_token_not_found') ||
    combined.includes('refresh token not found') ||
    combined.includes('invalid_jwt') ||
    combined.includes('jwt expired') ||
    combined.includes('token is expired') ||
    combined.includes('auth session missing') ||
    combined.includes('user_not_found') ||
    combined.includes('bad_jwt')
  )
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [userMode, setUserModeState] = useState<UserMode>('admin')

  const wasAuthenticatedRef = useRef(false)
  const isManualSignOutRef = useRef(false)
  const isHandlingExpiryRef = useRef(false)
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastServerCheckRef = useRef<number>(0)

  // Load userMode from localStorage on mount
  useEffect(() => {
    const savedMode = localStorage.getItem('user_mode') as UserMode
    if (savedMode && ['admin', 'faculty', 'peer', 'student'].includes(savedMode)) {
      setUserModeState(savedMode)
    }
  }, [])

  const setUserMode = (mode: UserMode) => {
    setUserModeState(mode)
    localStorage.setItem('user_mode', mode)
  }

  // Backward compatibility
  const isFacultyMode = userMode === 'faculty'
  const setIsFacultyMode = (mode: boolean) => setUserMode(mode ? 'faculty' : 'admin')

  const handleSessionExpired = useCallback(async (message: string = SESSION_EXPIRED_MESSAGE) => {
    if (isHandlingExpiryRef.current || isManualSignOutRef.current) return
    isHandlingExpiryRef.current = true
    wasAuthenticatedRef.current = false

    if (expiryTimerRef.current) {
      clearTimeout(expiryTimerRef.current)
      expiryTimerRef.current = null
    }

    const currentPath =
      typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`
        : ''
    const currentPathname = typeof window !== 'undefined' ? window.location.pathname : ''

    setUser(null)
    setSession(null)
    setLoading(false)
    queryClient.clear()
    clearClientAuthStorage()
    setSessionExpiredNotice(message)
    NotificationService.showSessionExpired()
    toast.warning(message)

    try {
      const supabase = createClient()
      await Promise.race([
        Promise.allSettled([
          supabase.auth.signOut(),
          fetch('/api/auth/logout', { method: 'POST' }),
        ]),
        new Promise((resolve) => setTimeout(resolve, 350)),
      ])
    } catch {
      // Ignore cleanup errors during forced expiry logout
    }

    if (typeof window !== 'undefined' && currentPathname !== '/login') {
      const loginUrl = new URL('/login', window.location.origin)
      loginUrl.searchParams.set('session_expired', 'true')
      if (currentPath && isProtectedPath(currentPathname)) {
        loginUrl.searchParams.set('redirectTo', currentPath)
      }
      window.location.replace(loginUrl.toString())
    }
  }, [])

  useEffect(() => {
    const supabase = createClient()
    let mounted = true

    // Get initial session and validate against Supabase server
    const getInitialSession = async () => {
      try {
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession()

        if (!mounted) return

        if (initialSession?.user) {
          let activeSession = initialSession

          // If access token is already expired or within 5s of expiry, force refresh check
          if (
            activeSession.expires_at &&
            activeSession.expires_at * 1000 <= Date.now() + 5000
          ) {
            const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession()
            if (refreshErr || !refreshed.session?.user) {
              if (!refreshErr || isAuthFailureError(refreshErr)) {
                logger.warn('Initial session expired and refresh failed, logging out immediately')
                await handleSessionExpired()
                return
              }
              logger.warn('Transient error refreshing initial session; keeping cached session:', refreshErr)
            } else {
              activeSession = refreshed.session
            }
          }

          // Verify token validity with Auth server
          const { data: userData, error: userErr } = await supabase.auth.getUser()
          if (!mounted) return

          if ((userErr && isAuthFailureError(userErr)) || (!userErr && !userData.user)) {
            logger.warn('Initial session server check failed, logging out immediately')
            await handleSessionExpired()
            return
          }

          wasAuthenticatedRef.current = true
          isHandlingExpiryRef.current = false
          setSession(activeSession)
          setUser(userData?.user || activeSession.user)
        } else {
          logger.info('No initial session found')
          const hadPriorClientSession =
            typeof window !== 'undefined' &&
            isProtectedPath(window.location.pathname) &&
            (Boolean(localStorage.getItem('user_mode')) || Boolean(getLoginMethodCookie()))

          if (hadPriorClientSession) {
            await handleSessionExpired()
            return
          }

          setSession(null)
          setUser(null)
        }
      } catch (error) {
        logger.error('Error getting initial session:', error)
        setSession(null)
        setUser(null)
      } finally {
        if (mounted) {
          setLoading(false)
        }
      }
    }

    getInitialSession()

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!mounted) return

      if (nextSession?.user) {
        wasAuthenticatedRef.current = true
        isManualSignOutRef.current = false
        isHandlingExpiryRef.current = false
        setUser(nextSession.user)
        setSession(nextSession)
        setLoading(false)
      } else {
        setUser(null)
        setSession(null)
        setLoading(false)

        if (
          !isManualSignOutRef.current &&
          wasAuthenticatedRef.current &&
          typeof window !== 'undefined' &&
          isProtectedPath(window.location.pathname)
        ) {
          logger.warn('Auth state changed to signed-out unexpectedly on protected route')
          void handleSessionExpired()
        }
      }
    })

    const onExternalExpiry = (event: Event) => {
      const custom = event as CustomEvent<{ message?: string }>
      void handleSessionExpired(custom.detail?.message)
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('sona:session-expired', onExternalExpiry)
    }

    return () => {
      mounted = false
      subscription.unsubscribe()
      if (typeof window !== 'undefined') {
        window.removeEventListener('sona:session-expired', onExternalExpiry)
      }
    }
  }, [handleSessionExpired])

  // Monitor active session expiration via exact expiry timer, tab focus/visibility, and periodic checks
  useEffect(() => {
    if (!user || !session) return

    const supabase = createClient()

    const verifySessionAlive = async (force = false) => {
      if (!wasAuthenticatedRef.current || isManualSignOutRef.current || isHandlingExpiryRef.current) {
        return
      }
      if (!force && Date.now() - lastServerCheckRef.current < 15_000) {
        return
      }
      lastServerCheckRef.current = Date.now()

      try {
        const {
          data: { session: currentSession },
          error: sessionError,
        } = await supabase.auth.getSession()

        if ((sessionError && isAuthFailureError(sessionError)) || !currentSession) {
          logger.warn('Active session disappeared, logging out immediately')
          await handleSessionExpired()
          return
        }

        if (
          currentSession.expires_at &&
          currentSession.expires_at * 1000 <= Date.now() + 15_000
        ) {
          const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession()
          if (refreshError || !refreshed.session) {
            if (!refreshError || isAuthFailureError(refreshError)) {
              logger.warn('Session expired and auto-refresh failed, logging out immediately')
              await handleSessionExpired()
              return
            }
            logger.warn('Transient error refreshing active session:', refreshError)
          }
        }

        const { data: userData, error: userError } = await supabase.auth.getUser()
        if ((userError && isAuthFailureError(userError)) || (!userError && !userData.user)) {
          logger.warn('Session server validation failed, logging out immediately')
          await handleSessionExpired()
        }
      } catch (err) {
        logger.error('Error verifying active session:', err)
      }
    }

    if (expiryTimerRef.current) {
      clearTimeout(expiryTimerRef.current)
      expiryTimerRef.current = null
    }

    if (session.expires_at) {
      const msUntilExpiry = session.expires_at * 1000 - Date.now() + 1500
      const delay = Math.min(Math.max(1000, msUntilExpiry), 2_147_483_647)
      expiryTimerRef.current = setTimeout(() => {
        void verifySessionAlive(true)
      }, delay)
    }

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void verifySessionAlive(false)
      }
    }

    const handleFocus = () => {
      void verifySessionAlive(false)
    }

    const intervalId = setInterval(() => {
      void verifySessionAlive(false)
    }, 60_000)

    document.addEventListener('visibilitychange', handleVisibilityOrFocus)
    window.addEventListener('focus', handleFocus)
    window.addEventListener('online', handleFocus)

    return () => {
      if (expiryTimerRef.current) {
        clearTimeout(expiryTimerRef.current)
        expiryTimerRef.current = null
      }
      clearInterval(intervalId)
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
      window.removeEventListener('focus', handleFocus)
      window.removeEventListener('online', handleFocus)
    }
  }, [user, session, handleSessionExpired])

  const signInWithMicrosoft = async () => {
    try {
      isManualSignOutRef.current = false
      isHandlingExpiryRef.current = false
      const supabase = createClient()

      if (typeof document !== 'undefined') {
        document.cookie = 'ms_connect_pending=; path=/; max-age=0; SameSite=Lax'
        document.cookie = 'ms_connect_popup=; path=/; max-age=0; SameSite=Lax'
        document.cookie = 'ms_connect_return_to=; path=/; max-age=0; SameSite=Lax'
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'azure',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
          scopes: 'email openid profile User.Read User.ReadBasic.All Mail.Send offline_access',
          queryParams: {
            prompt: 'select_account',
            access_type: 'offline',
          },
        },
      })
      if (error) throw error
    } catch (error) {
      logger.error('Error signing in with Microsoft:', error)
      throw error
    }
  }

  const signInWithPassword = async (email: string, password: string) => {
    try {
      isManualSignOutRef.current = false
      isHandlingExpiryRef.current = false
      const supabase = createClient()
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      })
      if (error) throw error
      setLoginMethodCookie('password')
      wasAuthenticatedRef.current = true
    } catch (error) {
      logger.error('Error signing in with password:', error)
      throw error
    }
  }

  const signOut = async () => {
    isManualSignOutRef.current = true
    wasAuthenticatedRef.current = false
    if (expiryTimerRef.current) {
      clearTimeout(expiryTimerRef.current)
      expiryTimerRef.current = null
    }

    try {
      const supabase = createClient()
      const { error } = await supabase.auth.signOut()
      if (error) {
        const isSessionMissing =
          error.name === 'AuthSessionMissingError' ||
          error.message === 'Auth session missing!'

        if (!isSessionMissing) {
          throw error
        }
      }

      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
      queryClient.clear()
      clearClientAuthStorage()
      setUser(null)
      setSession(null)
    } catch (error: unknown) {
      const err = error as { name?: string; message?: string } | null
      const isSessionMissing =
        err?.name === 'AuthSessionMissingError' ||
        err?.message === 'Auth session missing!'

      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
      queryClient.clear()
      clearClientAuthStorage()

      if (isSessionMissing) {
        logger.info('Auth session missing during sign out, clearing local state')
        setUser(null)
        setSession(null)
        return
      }

      logger.error('Error signing out:', error)
      throw error
    }
  }

  const value = {
    user,
    session,
    loading,
    signInWithMicrosoft,
    signInWithPassword,
    signOut,
    userMode,
    setUserMode,
    isFacultyMode,
    setIsFacultyMode,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
