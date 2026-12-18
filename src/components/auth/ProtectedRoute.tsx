'use client'

import { useAuth } from '@/lib/auth/AuthContext'
import { useRouter } from 'next/navigation'
import { logger } from '@/lib/logger'
import { useEffect } from 'react'
import { SESSION_EXPIRED_STORAGE_KEY } from '@/lib/auth/sessionCleanup'

interface ProtectedRouteProps {
  children: React.ReactNode
}

export default function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, loading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    logger.info('ProtectedRoute useEffect:', { user: !!user, loading })
    if (!loading && !user) {
      logger.info('No user found, redirecting to login')
      const hasExpired =
        typeof window !== 'undefined' &&
        Boolean(sessionStorage.getItem(SESSION_EXPIRED_STORAGE_KEY))
      router.push(hasExpired ? '/login?session_expired=true' : '/login')
    }
  }, [user, loading, router])

  if (loading) {
    logger.info('ProtectedRoute: Loading state')
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-blue-600"></div>
      </div>
    )
  }

  if (!user) {
    logger.info('ProtectedRoute: No user, returning null')
    return null
  }

  logger.info('ProtectedRoute: User authenticated, rendering children')
  return <>{children}</>
}
