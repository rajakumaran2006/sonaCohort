'use client'

import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react'
import { useAuth } from '@/lib/auth/AuthContext'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { peertutorsAuthService } from '@/lib/auth/peerTutorAuthService'
import { peertutors } from '@/lib/services/peerTutorService'

interface PeerDepartmentContextType {
  activePeerTutor: peertutors | null
  allocations: peertutors[]
  selectDepartment: (tutorId: string) => void
  isLoading: boolean
}

const PeerDepartmentContext = createContext<PeerDepartmentContextType>({
  activePeerTutor: null,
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

function getSavedTutorId(email: string | undefined, allocations: peertutors[]): string | null {
  if (!email || typeof window === 'undefined' || allocations.length === 0) return null
  const storageKey = `active_peer_tutor_id_${email.toLowerCase()}`
  const candidates = [
    sessionStorage.getItem(storageKey),
    localStorage.getItem(storageKey),
    getCookie('active_peer_tutor_id'),
    localStorage.getItem('active_peer_tutor_id'),
  ]
  for (const id of candidates) {
    if (id && allocations.some(a => a.id === id)) {
      return id
    }
  }
  return null
}

export function PeerDepartmentProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [selectedTutorId, setSelectedTutorId] = useState<string | null>(null)

  // Fetch all batch allocations for the peer tutor email
  const { data: allocations = [], isLoading } = useQuery({
    queryKey: ['peer-tutor-allocations', user?.email],
    queryFn: async () => {
      if (!user?.email) return []
      return await peertutorsAuthService.getAllpeertutorsByEmail(user.email)
    },
    enabled: !!user?.email,
    staleTime: 10 * 60 * 1000,
  })

  // Persist resolved active batch ID
  useEffect(() => {
    if (!user?.email) return
    if (allocations.length === 0) {
      setSelectedTutorId(null)
      return
    }

    const storageKey = `active_peer_tutor_id_${user.email.toLowerCase()}`
    const savedId = getSavedTutorId(user.email, allocations)
    const targetId = savedId || allocations[0].id

    setSelectedTutorId(targetId)
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(storageKey, targetId)
      localStorage.setItem(storageKey, targetId)
      localStorage.setItem('active_peer_tutor_id', targetId)
      document.cookie = `active_peer_tutor_id=${targetId}; path=/; max-age=2592000; SameSite=Lax`
    }
  }, [user?.email, allocations])

  const selectDepartment = useCallback((tutorId: string) => {
    const target = allocations.find(a => a.id === tutorId)
    if (!target) return

    setSelectedTutorId(tutorId)
    if (user?.email && typeof window !== 'undefined') {
      const storageKey = `active_peer_tutor_id_${user.email.toLowerCase()}`
      sessionStorage.setItem(storageKey, tutorId)
      localStorage.setItem(storageKey, tutorId)
      localStorage.setItem('active_peer_tutor_id', tutorId)
      document.cookie = `active_peer_tutor_id=${tutorId}; path=/; max-age=2592000; SameSite=Lax`
    }

    queryClient.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] !== 'peer-tutor-allocations' &&
        q.queryKey[0] !== 'superadmin-college-name' &&
        q.queryKey[0] !== 'peer-verification'
    })
  }, [allocations, user?.email, queryClient])

  const activePeerTutor = useMemo(() => {
    if (selectedTutorId) {
      const found = allocations.find(a => a.id === selectedTutorId)
      if (found) return found
    }
    const savedId = getSavedTutorId(user?.email, allocations)
    if (savedId) {
      const found = allocations.find(a => a.id === savedId)
      if (found) return found
    }
    return allocations[0] || null
  }, [allocations, selectedTutorId, user?.email])

  const value = useMemo(() => ({
    activePeerTutor,
    allocations,
    selectDepartment,
    isLoading,
  }), [activePeerTutor, allocations, selectDepartment, isLoading])

  return (
    <PeerDepartmentContext.Provider value={value}>
      {children}
    </PeerDepartmentContext.Provider>
  )
}

export function usePeerDepartment() {
  const context = useContext(PeerDepartmentContext)
  if (!context) {
    throw new Error('usePeerDepartment must be used within a PeerDepartmentProvider')
  }
  return context
}
