'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@/lib/auth/AuthContext'
import { FacultyService } from '@/lib/services/facultyService'
import { peertutorsAuthService } from '@/lib/auth/peerTutorAuthService'
import { StudentService } from '@/lib/services/studentService'
import DepartmentSelectionModal, { SelectableDepartment } from '@/components/auth/DepartmentSelectionModal'
import { CircleNotch } from '@phosphor-icons/react'
import { logger } from '@/lib/logger'

function SelectDepartmentContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user, loading, signOut } = useAuth()
  const [isTransitioning, setIsTransitioning] = useState(false)
  const [departments, setDepartments] = useState<SelectableDepartment[]>([])
  const [isLoadingDepts, setIsLoadingDepts] = useState(true)

  const role = searchParams.get('role') || 'faculty'
  const rawNext = searchParams.get('next') || searchParams.get('redirectTo') || ''
  const next = rawNext && rawNext !== '/' ? rawNext : ''

  const handleDepartmentSelect = async (deptId: string) => {
    setIsTransitioning(true)

    try {
      if (role === 'peer') {
        const storageKey = `active_peer_tutor_id_${user?.email?.toLowerCase()}`
        if (typeof window !== 'undefined') {
          sessionStorage.setItem(storageKey, deptId)
          localStorage.setItem(storageKey, deptId)
          localStorage.setItem('active_peer_tutor_id', deptId)
          document.cookie = `active_peer_tutor_id=${deptId}; path=/; max-age=2592000; SameSite=Lax`
        }
        router.push(next || '/peer/dashboard')
      } else if (role === 'student') {
        const storageKey = `active_student_id_${user?.email?.toLowerCase()}`
        if (typeof window !== 'undefined') {
          sessionStorage.setItem(storageKey, deptId)
          localStorage.setItem(storageKey, deptId)
          localStorage.setItem('active_student_id', deptId)
          document.cookie = `active_student_id=${deptId}; path=/; max-age=2592000; SameSite=Lax`
        }
        router.push(next || '/student/dashboard')
      } else {
        const storageKey = `active_faculty_dept_id_${user?.email?.toLowerCase()}`
        if (typeof window !== 'undefined') {
          sessionStorage.setItem(storageKey, deptId)
          localStorage.setItem('active_faculty_dept_id', deptId)
          localStorage.setItem(storageKey, deptId)
        }

        // Call backend API to set active batch cookie for SSR
        await fetch('/api/set-department', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ departmentId: deptId })
        })

        // Also set client-side cookie directly as backup
        document.cookie = `active_faculty_dept_id=${deptId}; path=/; max-age=2592000; SameSite=Lax`

        router.push(next || '/faculty/dashboard')
      }
    } catch (error) {
      logger.error('Error selecting batch:', error)
      setIsTransitioning(false)
    }
  }

  useEffect(() => {
    let isMounted = true

    const fetchDepts = async () => {
      if (!user?.email) {
        if (!loading) router.push('/login')
        return
      }

      setIsLoadingDepts(true)
      try {
        let mapped: SelectableDepartment[] = []
        if (role === 'peer' || role === 'student') {
          const allBatches = await FacultyService.getAllDepartments(true)
          const batchById = new Map(allBatches.map(b => [b.id, b]))

          if (role === 'peer') {
            const allocs = await peertutorsAuthService.getAllpeertutorsByEmail(user.email)
            mapped = allocs.map(a => {
              const batch = a.faculty_id ? batchById.get(a.faculty_id) : undefined
              return {
                id: a.id,
                name: batch?.name || a.dept,
                year: a.year,
                section: a.section,
                faculty_name: a.name,
                academic_year: batch?.academic_year,
                semester_type: batch?.semester_type
              }
            })
          } else {
            const allocs = await StudentService.getAllStudentAllocationsByEmail(user.email)
            mapped = allocs.map(a => {
              const batch = a.faculty_id ? batchById.get(a.faculty_id) : undefined
              return {
                id: a.id,
                name: batch?.name || a.dept,
                year: a.year,
                section: a.section,
                faculty_name: a.name,
                academic_year: batch?.academic_year,
                semester_type: batch?.semester_type
              }
            })
          }
        } else {
          const depts = await FacultyService.getAllFacultyDepartments(user.email)
          mapped = depts.map(d => ({
            id: d.id,
            name: d.name,
            faculty_name: d.faculty_name,
            academic_year: d.academic_year,
            semester_type: d.semester_type
          }))
        }

        if (!isMounted) return

        if (mapped.length === 0) {
          router.push('/login?error=inactive_batch')
          return
        }

        if (mapped.length === 1) {
          await handleDepartmentSelect(mapped[0].id)
          return
        }

        setDepartments(mapped)
      } catch (err) {
        logger.error('Error fetching batches for selection:', err)
      } finally {
        if (isMounted) setIsLoadingDepts(false)
      }
    }

    if (!loading) {
      fetchDepts()
    }

    return () => {
      isMounted = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, loading, role, router])

  const handleSwitchAccount = async () => {
    setIsTransitioning(true)
    try {
      await signOut()
      router.push('/login')
    } catch (error) {
      logger.error('Error switching account:', error)
      setIsTransitioning(false)
    }
  }

  if (loading || isLoadingDepts || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <div className="relative flex flex-col items-center gap-3">
          <div className="absolute inset-0 bg-green-500/20 blur-xl rounded-full animate-pulse"></div>
          <CircleNotch className="relative z-10 w-10 h-10 animate-spin text-green-600" />
          <p className="text-xs font-bold uppercase tracking-widest text-gray-400">Loading Batches...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-8 bg-[#F8F9FA] relative overflow-hidden">
      {/* Abstract Background Shapes */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 right-0 w-[800px] h-[800px] bg-green-400/10 rounded-full blur-[120px] translate-x-1/2 -translate-y-1/2"></div>
        <div className="absolute bottom-0 left-0 w-[600px] h-[600px] bg-lime-400/10 rounded-full blur-[100px] -translate-x-1/3 translate-y-1/3"></div>
      </div>

      <DepartmentSelectionModal
        departments={departments}
        onSelect={handleDepartmentSelect}
        onSwitchAccount={handleSwitchAccount}
        isTransitioning={isTransitioning}
        title="Choose Batch"
        subtitle={
          role === 'peer' || role === 'student'
            ? 'Select which batch / section you want to access'
            : 'Select your active batch workspace'
        }
      />
    </div>
  )
}

export default function SelectDepartmentPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-white">
        <div className="relative">
          <div className="absolute inset-0 bg-green-500/20 blur-xl rounded-full animate-pulse"></div>
          <CircleNotch className="relative z-10 w-10 h-10 animate-spin text-green-600" />
        </div>
      </div>
    }>
      <SelectDepartmentContent />
    </Suspense>
  )
}
