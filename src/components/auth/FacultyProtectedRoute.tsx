'use client'

import { useAuth } from '@/lib/auth/AuthContext'
import { useRouter, usePathname } from 'next/navigation'
import { logger } from '@/lib/logger'
import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FacultyService } from '@/lib/services/facultyService'
import { MicrosoftGraphService } from '@/lib/auth/microsoftGraph'
import { getLoginMethodCookie, SESSION_EXPIRED_STORAGE_KEY } from '@/lib/auth/sessionCleanup'
import FacultySidebar from '@/components/layout/FacultySidebar'
import { FacultyDepartmentProvider } from '@/lib/contexts/FacultyDepartmentContext'

interface FacultyProtectedRouteProps {
  children: React.ReactNode
}

export default function FacultyProtectedRoute({ children }: FacultyProtectedRouteProps) {
  const { user, session, loading } = useAuth()
  const router = useRouter()
  const pathname = usePathname()
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // Use React Query to cache faculty verification
  const { data: department, isLoading: isVerifying, error } = useQuery({
    queryKey: ['faculty-verification', user?.email],
    queryFn: async () => {
      if (!user?.email) {
        throw new Error('No user email')
      }
      logger.info('Verifying faculty access for:', user.email)
      return await FacultyService.verifyFacultyAccess(user.email)
    },
    enabled: !!user && !loading,
    staleTime: 15 * 60 * 1000, // Cache for 15 minutes
    retry: false,
  })

  // Validate Microsoft OAuth session periodically for Microsoft logins
  useEffect(() => {
    if (!department || !user) return

    const loginMethod = getLoginMethodCookie()
    const isMicrosoftLogin =
      loginMethod === 'azure' ||
      (loginMethod !== 'password' &&
        (!!session?.provider_token || user?.app_metadata?.provider === 'azure'))

    if (!isMicrosoftLogin) return

    const validateSession = async () => {
      try {
        await MicrosoftGraphService.ensureSessionValid()
      } catch (err) {
        logger.error('FacultyProtectedRoute: Session validation error:', err)
      }
    }

    void validateSession()
    const intervalId = setInterval(() => {
      void validateSession()
    }, 14 * 60 * 1000)

    return () => clearInterval(intervalId)
  }, [department, user, session?.provider_token])

  // Handle redirects based on query state
  useEffect(() => {
    if (!loading && !isVerifying) {
      if (!user) {
        const hasExpired =
          typeof window !== 'undefined' &&
          Boolean(sessionStorage.getItem(SESSION_EXPIRED_STORAGE_KEY))
        const expiredParam = hasExpired ? '&session_expired=true' : ''
        router.push(`/login?redirectTo=${encodeURIComponent(pathname)}${expiredParam}`)
      } else if (error || !department) {
        logger.info('No faculty access found for user:', user.email)
        router.push(`/login?error=faculty_access_denied&redirectTo=${encodeURIComponent(pathname)}`)
      }
    }
  }, [loading, isVerifying, user, error, department, router, pathname])

  if (!loading && !isVerifying) {
    if (!user || error || !department) {
      return null
    }
  }

  if (loading || isVerifying) {
    return (
      <div className="flex h-screen bg-gray-100">
        <FacultySidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Top Navigation Bar */}
          <header className="bg-white shadow-sm z-10">
            <div className="flex items-center justify-between px-4 py-3">
              <button
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden text-gray-500 hover:text-gray-700"
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <h1 className="h-8"></h1>
              <div className="w-6"></div>
            </div>
          </header>

        </div>
      </div>
    )
  }

  return <FacultyDepartmentProvider>{children}</FacultyDepartmentProvider>
}
