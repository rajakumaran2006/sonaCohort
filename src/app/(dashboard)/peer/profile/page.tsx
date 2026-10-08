'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/lib/auth/AuthContext'
import { CircleNotch } from '@phosphor-icons/react'
import { useRouter } from 'next/navigation'
import { useSidebarCollapsed } from '@/lib/hooks/useSidebarCollapsed'
import { usePeerDepartment } from '@/lib/contexts/PeerDepartmentContext'
import PeerProtectedRoute from '@/components/auth/PeerProtectedRoute'
import PageHeader from '@/components/layout/PageHeader'
import ProfileHeader from '@/components/profile/ProfileHeader'
import ChangePassword from '@/components/profile/ChangePassword'
import { logger } from '@/lib/logger'

interface PeerTutorProfile {
  id: string
  name: string
  email: string
  dept?: string
  year?: string
  section?: string
}

export default function PeerProfilePage() {
  return (
    <PeerProtectedRoute>
      <PeerProfileContent />
    </PeerProtectedRoute>
  )
}

function PeerProfileContent() {
  const { user, loading: authLoading } = useAuth()
  const router = useRouter()
  const { activePeerTutor } = usePeerDepartment()
  const [profile, setProfile] = useState<PeerTutorProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [isSidebarCollapsed] = useSidebarCollapsed()
  const [collegeName, setCollegeName] = useState<string>('')

  useEffect(() => {
    if (activePeerTutor) {
      setProfile(activePeerTutor as PeerTutorProfile)
    }
  }, [activePeerTutor])

  useEffect(() => {
    const fetchProfile = async () => {
      if (!user?.email) return
      try {
        const supabase = createClient()
        if (activePeerTutor) {
          setProfile(activePeerTutor as PeerTutorProfile)
        } else {
          const { data: tutors } = await supabase
            .from('peer_tutors')
            .select('*')
            .ilike('email', user.email)
            .order('created_at', { ascending: false })
            .limit(1)
          if (tutors && tutors.length > 0) {
            setProfile(tutors[0] as PeerTutorProfile)
          }
        }

        // Fetch college name from superadmin table
        const { data: admins } = await supabase
          .from('superadmin')
          .select('college_name')
          .not('college_name', 'is', null)
          .limit(1)
        if (admins && admins.length > 0 && admins[0].college_name) {
          setCollegeName(admins[0].college_name)
        }
      } catch (error) {
        logger.error('Error fetching profile:', error)
      } finally {
        setLoading(false)
      }
    }
    if (!authLoading) fetchProfile()
  }, [user, authLoading])

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-[#F8F9FA]">
        <div className={`transition-all duration-300 ${isSidebarCollapsed ? 'lg:ml-20' : 'lg:ml-64'} min-h-screen flex items-center justify-center`}>
          <CircleNotch className="w-8 h-8 animate-spin text-gray-400" />
        </div>
      </div>
    )
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-[#F8F9FA]">
        <div className={`transition-all duration-300 ${isSidebarCollapsed ? 'lg:ml-20' : 'lg:ml-64'} min-h-screen flex items-center justify-center`}>
          <p className="text-gray-500">Profile not found.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA]">
      <div className={`transition-all duration-300 ${isSidebarCollapsed ? 'lg:ml-20' : 'lg:ml-64'} min-h-screen flex flex-col w-full lg:w-auto`}>
        <PageHeader
          title="PROFILE"
          tagline="Manage your personal information"
          onBack={() => router.back()}
          showRefresh={false}
        />

        <main className="flex-1 p-6 overflow-y-auto bg-gray-50/50">
          <div className="max-w-[1600px] mx-auto w-full">
            <ProfileHeader
              name={profile.name}
              email={profile.email}
              role="Peer Tutor"
              department={profile.dept}
              year={profile.year}
              section={profile.section}
              collegeName={collegeName || undefined}
            />

            <div className="mt-6">
              <ChangePassword />
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
