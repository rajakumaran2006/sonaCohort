'use client'

import PeerSidebar from '@/components/layout/PeerSidebar'
import { PeerSidebarProvider, usePeerSidebar } from '@/components/layout/PeerSidebarContext'
import { PeerDepartmentProvider } from '@/lib/contexts/PeerDepartmentContext'

function PeerLayoutContent({ children }: { children: React.ReactNode }) {
  const { isMobileOpen, closeMobileSidebar } = usePeerSidebar()

  return (
    <div className="min-h-screen bg-gray-50">
      <PeerSidebar isOpen={isMobileOpen} onClose={closeMobileSidebar} />
      {children}
    </div>
  )
}

export default function PeerLayout({ children }: { children: React.ReactNode }) {
  return (
    <PeerDepartmentProvider>
      <PeerSidebarProvider>
        <PeerLayoutContent>{children}</PeerLayoutContent>
      </PeerSidebarProvider>
    </PeerDepartmentProvider>
  )
}
