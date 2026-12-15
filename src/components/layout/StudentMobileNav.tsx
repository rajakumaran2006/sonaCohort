'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { GridFour, BookOpen, User, Buildings } from '@phosphor-icons/react'
import { useStudentDepartment } from '@/lib/contexts/StudentDepartmentContext'

const navItems = [
  { name: 'Dashboard', href: '/student/dashboard', Icon: GridFour },
  { name: 'Classes', href: '/student/classes', Icon: BookOpen },
  { name: 'Profile', href: '/student/profile', Icon: User },
]

export default function StudentMobileNav() {
  const pathname = usePathname()
  const { activeStudent: student, allocations, selectDepartment } = useStudentDepartment()

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-[#0f291e]/95 backdrop-blur-md border-t border-[#1a3d2e] safe-area-pb">
      {allocations.length > 1 && (
        <div className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-[#1a3d2e] bg-[#0c2219]/80">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#bef264] flex items-center gap-1 shrink-0">
            <Buildings className="w-3 h-3" /> Batch
          </span>
          <select
            value={student?.id || ''}
            onChange={(e) => selectDepartment(e.target.value)}
            aria-label="Select Batch"
            className="flex-1 max-w-[220px] bg-[#163a2b] border border-[#bef264]/30 text-white font-semibold text-xs rounded-lg px-2 py-1 focus:outline-none focus:border-[#bef264]"
          >
            {allocations.map((alloc) => (
              <option key={alloc.id} value={alloc.id} className="bg-[#0f291e] text-white">
                {alloc.dept} (Yr {alloc.year} - Sec {alloc.section})
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex items-center justify-around px-2 py-2">
        {navItems.map(({ name, href, Icon }) => {
          const isActive = pathname === href || pathname?.startsWith(`${href}/`)
          return (
            <Link
              key={name}
              href={href}
              className="flex flex-col items-center gap-1 px-5 py-2 rounded-2xl transition-all duration-200 relative group"
            >
              {isActive && (
                <span className="absolute inset-0 rounded-2xl bg-white/10" />
              )}
              <Icon
                className={`w-5 h-5 relative z-10 transition-colors ${
                  isActive ? 'text-[#bef264]' : 'text-gray-400 group-hover:text-white'
                }`}
              />
              <span
                className={`text-[9px] font-black uppercase tracking-widest relative z-10 transition-colors ${
                  isActive ? 'text-[#bef264]' : 'text-gray-500 group-hover:text-gray-300'
                }`}
              >
                {name}
              </span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
