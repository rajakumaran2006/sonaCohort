import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { StudentWithpeertutors } from '@/lib/services/studentService'
import { AttendanceService } from '@/lib/services/attendanceService'
import { ScheduledClassService, ScheduledClassWithDetails } from '@/lib/services/scheduledClassService'
import { logger } from '@/lib/logger'
import { getLeaderboardAction } from '@/app/actions/leaderboard'
import { isValidUUID } from '@/lib/utils/departmentFilter'

// ─── 1. Student Attendance Stats Hook ────────────────────────────────────────
export function useStudentAttendanceData(
  studentId: string | undefined,
  dept?: string,
  facultyId?: string
) {
  return useQuery({
    queryKey: ['studentDashboardAttendance', studentId, facultyId],
    queryFn: async () => {
      if (!studentId) return { present: 0, absent: 0, total: 0, percentage: 0, records: [] }

      try {
        const records = await AttendanceService.getStudentAttendanceHistory(
          studentId,
          undefined,
          dept,
          facultyId
        )

        const presentCount = records.filter(record => record.status === 'present').length
        const absentCount = records.filter(record => record.status === 'absent').length
        const totalClasses = presentCount + absentCount
        const attendancePercentage =
          totalClasses > 0 ? Math.round((presentCount / totalClasses) * 100) : 0

        return {
          present: presentCount,
          absent: absentCount,
          total: totalClasses,
          percentage: attendancePercentage,
          records,
        }
      } catch (error) {
        logger.error(`Error loading attendance for student ${studentId}:`, error)
        return { present: 0, absent: 0, total: 0, percentage: 0, records: [] }
      }
    },
    enabled: !!studentId,
    staleTime: 5 * 60 * 1000,
  })
}

// ─── 2. Student Leaderboard Hook ──────────────────────────────────────────────
export function useStudentLeaderboard(
  studentInfo: StudentWithpeertutors | null | undefined,
  selectedYear?: string
) {
  const studentYear = studentInfo?.year?.toString()
  const studentDept = studentInfo?.dept
  const studentFacultyId = studentInfo?.faculty_id

  return useQuery({
    queryKey: [
      'studentLeaderboard',
      studentInfo?.id,
      studentFacultyId,
      studentInfo?.assigned_peer_tutor_id,
      studentDept,
      studentYear,
      selectedYear,
    ],
    queryFn: async () => {
      if ((!studentDept && !studentFacultyId) || !studentInfo?.id) return null

      try {
        let departmentId = isValidUUID(studentFacultyId) ? studentFacultyId : ''

        if (!departmentId && studentDept) {
          const supabase = createClient()
          const { data: deptRow, error: deptErr } = await supabase
            .from('departments')
            .select('id')
            .ilike('name', studentDept)
            .limit(1)
            .maybeSingle()

          if (deptErr || !deptRow) {
            logger.error('Could not resolve batch ID for leaderboard:', studentDept, deptErr)
            return null
          }
          departmentId = deptRow.id
        }

        if (!departmentId) return null

        const rankedTutors = await getLeaderboardAction(departmentId)
        if (!rankedTutors || rankedTutors.length === 0) return null

        const formattedTutors = rankedTutors.map(tutor => ({
          id: tutor.id,
          name: tutor.name,
          year: tutor.year,
          section: tutor.section,
          totalScore: tutor.totalPoints,
          rank: 0,
        }))

        const targetYear = selectedYear === 'all' ? null : (selectedYear || studentYear)
        let filteredTutors = targetYear
          ? formattedTutors.filter(t => t.year === targetYear)
          : formattedTutors

        filteredTutors = filteredTutors.map((t, index) => ({
          ...t,
          rank: index + 1,
        }))

        const myData =
          filteredTutors.find(s => s.id === studentInfo.assigned_peer_tutor_id) || null

        return {
          allTutors: filteredTutors,
          myRank: myData?.rank || 0,
          myData,
          totalPeers: filteredTutors.length,
        }
      } catch (error) {
        logger.error('Error loading leaderboard for student:', error)
        return null
      }
    },
    enabled: !!(studentDept || studentFacultyId) && !!studentInfo?.id,
    staleTime: 5 * 60 * 1000,
  })
}

// ─── 3. Upcoming / Recent Classes Hook ───────────────────────────────────────
// Strictly scoped by batch (`facultyId`) and assigned peer tutor (`assignedPeerTutorId`)
export function useStudentUpcomingClasses(
  dept: string | undefined,
  year: string | undefined,
  section: string | undefined,
  facultyId?: string,
  assignedPeerTutorId?: string | null
) {
  return useQuery({
    queryKey: ['studentUpcomingClasses', dept, year, section, facultyId, assignedPeerTutorId],
    queryFn: async (): Promise<{ classes: ScheduledClassWithDetails[]; isPast: boolean }> => {
      if ((!dept && !facultyId) || !year || !section) return { classes: [], isPast: false }

      try {
        const todayStr = new Date().toISOString().split('T')[0]

        const allClasses = await ScheduledClassService.getScheduledClassesByYearSection(
          dept || '',
          year,
          section,
          assignedPeerTutorId || undefined,
          facultyId
        )

        const seen = new Set<string>()
        const dedupedClasses = allClasses.filter(c => {
          const key = `${c.class_id}__${c.scheduled_date}`
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })

        const upcoming = dedupedClasses
          .filter(c => c.scheduled_date >= todayStr && c.completion_status !== 'completed')
          .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date))
          .slice(0, 3)

        if (upcoming.length > 0) {
          return { classes: upcoming, isPast: false }
        }

        const recent = dedupedClasses
          .filter(c => c.scheduled_date < todayStr)
          .sort((a, b) => b.scheduled_date.localeCompare(a.scheduled_date))
          .slice(0, 3)
          .reverse()

        return { classes: recent, isPast: true }
      } catch (error) {
        logger.error('Error loading upcoming classes:', error)
        return { classes: [], isPast: false }
      }
    },
    enabled: !!(dept || facultyId) && !!year && !!section,
    staleTime: 5 * 60 * 1000,
  })
}
