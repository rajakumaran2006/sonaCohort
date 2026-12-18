'use client'

import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react'
import { useAuth } from '@/lib/auth/AuthContext'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FacultyService, FacultyDepartment } from '@/lib/services/facultyService'

interface FacultyDepartmentContextType {
  activeDepartment: FacultyDepartment | null
  departments: FacultyDepartment[]
  selectDepartment: (deptId: string) => void
  refetchDepartments: () => void
  isLoading: boolean
}

const FacultyDepartmentContext = createContext<FacultyDepartmentContextType>({
  activeDepartment: null,
  departments: [],
  selectDepartment: () => {},
  refetchDepartments: () => {},
  isLoading: true,
})

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null
  const value = `; ${document.cookie}`
  const parts = value.split(`; ${name}=`)
  if (parts.length === 2) return parts.pop()?.split(';').shift() || null
  return null
}

function getSavedFacultyDeptId(email: string | undefined, departments: FacultyDepartment[]): string | null {
  if (!email || typeof window === 'undefined' || departments.length === 0) return null
  const storageKey = `active_faculty_dept_id_${email.toLowerCase()}`
  const candidates = [
    sessionStorage.getItem(storageKey),
    localStorage.getItem(storageKey),
    getCookie('active_faculty_dept_id'),
    localStorage.getItem('active_faculty_dept_id'),
  ]
  for (const id of candidates) {
    if (id && departments.some(d => d.id === id)) {
      return id
    }
  }
  return null
}

export function FacultyDepartmentProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(null)

  // Fetch all batches managed by the faculty email
  const { data: departments = [], isLoading, refetch } = useQuery({
    queryKey: ['faculty-all-departments', user?.email],
    queryFn: async () => {
      if (!user?.email) return []
      return await FacultyService.getAllFacultyDepartments(user.email)
    },
    enabled: !!user?.email,
    staleTime: 5 * 60 * 1000,
  })

  const refetchDepartments = useCallback(() => {
    refetch()
  }, [refetch])

  // Sync saved active batch ID to storage & cookie when departments load
  useEffect(() => {
    if (!user?.email) return
    if (departments.length === 0) {
      setSelectedDeptId(null)
      return
    }

    const storageKey = `active_faculty_dept_id_${user.email.toLowerCase()}`
    const savedId = getSavedFacultyDeptId(user.email, departments)
    const targetId = savedId || departments[0]?.id || null

    if (targetId) {
      setSelectedDeptId(targetId)
      if (typeof window !== 'undefined') {
        sessionStorage.setItem(storageKey, targetId)
        localStorage.setItem(storageKey, targetId)
        localStorage.setItem('active_faculty_dept_id', targetId)
        document.cookie = `active_faculty_dept_id=${targetId}; path=/; max-age=2592000; SameSite=Lax`
      }
    }
  }, [user?.email, departments])

  const selectDepartment = useCallback((deptId: string) => {
    const target = departments.find(d => d.id === deptId)
    if (!target) return

    setSelectedDeptId(deptId)

    if (typeof window !== 'undefined') {
      const storageKey = user?.email ? `active_faculty_dept_id_${user.email.toLowerCase()}` : 'active_faculty_dept_id'
      sessionStorage.setItem(storageKey, deptId)
      localStorage.setItem(storageKey, deptId)
      localStorage.setItem('active_faculty_dept_id', deptId)
      document.cookie = `active_faculty_dept_id=${deptId}; path=/; max-age=2592000; SameSite=Lax`

      fetch('/api/set-department', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ departmentId: deptId })
      }).catch(err => console.error('Failed to set batch on server:', err))

      window.dispatchEvent(new CustomEvent('faculty-department-changed', { detail: { department: target } }))
    }

    // Invalidate all batch-scoped React Query caches
    queryClient.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] !== 'faculty-all-departments' &&
        q.queryKey[0] !== 'superadmin-college-name' &&
        q.queryKey[0] !== 'faculty-verification'
    })
  }, [departments, user?.email, queryClient])

  const activeDepartment = useMemo(() => {
    if (selectedDeptId) {
      const found = departments.find(d => d.id === selectedDeptId)
      if (found) return found
    }
    const savedId = getSavedFacultyDeptId(user?.email, departments)
    if (savedId) {
      const found = departments.find(d => d.id === savedId)
      if (found) return found
    }
    return departments[0] || null
  }, [departments, selectedDeptId, user?.email])

  const value = useMemo(() => ({
    activeDepartment,
    departments,
    selectDepartment,
    refetchDepartments,
    isLoading,
  }), [activeDepartment, departments, selectDepartment, refetchDepartments, isLoading])

  return (
    <FacultyDepartmentContext.Provider value={value}>
      {children}
    </FacultyDepartmentContext.Provider>
  )
}

export function useFacultyDepartment() {
  const context = useContext(FacultyDepartmentContext)
  if (!context) {
    throw new Error('useFacultyDepartment must be used within a FacultyDepartmentProvider')
  }
  return context
}
