'use client'

import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react'
import { useAuth } from '@/lib/auth/AuthContext'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { StudentService, StudentWithpeertutors } from '@/lib/services/studentService'

interface StudentDepartmentContextType {
  activeStudent: StudentWithpeertutors | null
  allocations: StudentWithpeertutors[]
  selectDepartment: (studentId: string) => void
  isLoading: boolean
}

const StudentDepartmentContext = createContext<StudentDepartmentContextType>({
  activeStudent: null,
  allocations: [],
  selectDepartment: () => {},
  isLoading: true,
})

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null
  const value = `; ${document.cookie}`
  const parts = value.split(`; ${name}=`)
  if (parts.length === 2) return parts.pop()?.split(';').shift() || null
  return null
}

function getSavedStudentId(email: string | undefined, allocations: StudentWithpeertutors[]): string | null {
  if (!email || typeof window === 'undefined' || allocations.length === 0) return null
  const storageKey = `active_student_id_${email.toLowerCase()}`
  const candidates = [
    sessionStorage.getItem(storageKey),
    localStorage.getItem(storageKey),
    getCookie('active_student_id'),
    localStorage.getItem('active_student_id'),
  ]
  for (const id of candidates) {
    if (id && allocations.some(a => a.id === id)) {
      return id
    }
  }
  return null
}

export function StudentDepartmentProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null)

  // Fetch all batch allocations for the student email
  const { data: allocations = [], isLoading } = useQuery({
    queryKey: ['student-allocations', user?.email],
    queryFn: async () => {
      if (!user?.email) return []
      return await StudentService.getAllStudentAllocationsByEmail(user.email)
    },
    enabled: !!user?.email,
    staleTime: 10 * 60 * 1000,
  })

  // Persist resolved active batch ID
  useEffect(() => {
    if (!user?.email) return
    if (allocations.length === 0) {
      setSelectedStudentId(null)
      return
    }

    const storageKey = `active_student_id_${user.email.toLowerCase()}`
    const savedId = getSavedStudentId(user.email, allocations)
    const targetId = savedId || allocations[0].id

    setSelectedStudentId(targetId)
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(storageKey, targetId)
      localStorage.setItem(storageKey, targetId)
      localStorage.setItem('active_student_id', targetId)
      document.cookie = `active_student_id=${targetId}; path=/; max-age=2592000; SameSite=Lax`
    }
  }, [user?.email, allocations])

  const selectDepartment = useCallback((studentId: string) => {
    const target = allocations.find(a => a.id === studentId)
    if (!target) return

    setSelectedStudentId(studentId)
    if (user?.email && typeof window !== 'undefined') {
      const storageKey = `active_student_id_${user.email.toLowerCase()}`
      sessionStorage.setItem(storageKey, studentId)
      localStorage.setItem(storageKey, studentId)
      localStorage.setItem('active_student_id', studentId)
      document.cookie = `active_student_id=${studentId}; path=/; max-age=2592000; SameSite=Lax`
    }

    queryClient.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] !== 'student-allocations' &&
        q.queryKey[0] !== 'superadmin-college-name' &&
        q.queryKey[0] !== 'student-verification'
    })
  }, [allocations, user?.email, queryClient])

  const activeStudent = useMemo(() => {
    if (selectedStudentId) {
      const found = allocations.find(a => a.id === selectedStudentId)
      if (found) return found
    }
    const savedId = getSavedStudentId(user?.email, allocations)
    if (savedId) {
      const found = allocations.find(a => a.id === savedId)
      if (found) return found
    }
    return allocations[0] || null
  }, [allocations, selectedStudentId, user?.email])

  const value = useMemo(() => ({
    activeStudent,
    allocations,
    selectDepartment,
    isLoading,
  }), [activeStudent, allocations, selectDepartment, isLoading])

  return (
    <StudentDepartmentContext.Provider value={value}>
      {children}
    </StudentDepartmentContext.Provider>
  )
}

export function useStudentDepartment() {
  const context = useContext(StudentDepartmentContext)
  if (!context) {
    throw new Error('useStudentDepartment must be used within a StudentDepartmentProvider')
  }
  return context
}
