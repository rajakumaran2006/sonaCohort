import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { isMissingSchemaError, isValidUUID } from '@/lib/utils/departmentFilter'
import { LeaderboardConfigService } from '@/lib/services/leaderboardConfigService'
import { AssignmentService } from '@/lib/services/assignmentService'
import { RenumerationService } from '@/lib/services/renumerationService'
import { ScheduledClassService, ScheduledClassWithDetails } from '@/lib/services/scheduledClassService'
import { AdditionalClassService, AdditionalClassWithAttendance } from '@/lib/services/additionalClassService'
import { AttendanceService } from '@/lib/services/attendanceService'
import { FeedbackService } from '@/lib/services/feedbackService'
import { Student } from '@/lib/services/studentService'
// unused imports removed
import { logger } from '@/lib/logger'
import { calculateAscendScore } from '@/lib/utils/ascendScore'
import { ExamMarksService, ExamMark } from '@/lib/services/examMarksService'
import { ExamService } from '@/lib/services/examService'

// 1. Peer Tutor Info Hook (deprecated - prefer usePeerDepartment().activePeerTutor)
export function usePeerTutorInfo(_email: string | null | undefined) {
  return useQuery({
    queryKey: ['peertutors', _email],
    queryFn: async () => null,
    enabled: false,
  })
}

// 2. Assigned Students Hook
export function useAssignedStudents(peertutorsId: string | undefined, facultyId?: string) {
  return useQuery({
    queryKey: ['assignedStudents', peertutorsId, facultyId],
    queryFn: async () => {
      if (!peertutorsId) return []
      return await AssignmentService.getStudentsBypeertutors(peertutorsId, facultyId)
    },
    enabled: !!peertutorsId,
    staleTime: 5 * 60 * 1000,
  })
}

// 3. Renumerations Hook
export function useRenumerations(peertutorsId: string | undefined, facultyId?: string) {
  return useQuery({
    queryKey: ['renumerations', peertutorsId, facultyId],
    queryFn: async () => {
      if (!peertutorsId) return []
      return await RenumerationService.getpeertutorsRenumeration(peertutorsId, facultyId)
    },
    enabled: !!peertutorsId,
    staleTime: 5 * 60 * 1000,
  })
}

// 4. Class Stats Hook
export function useClassStats(peertutorsId: string | undefined, deptName?: string, facultyId?: string) {
  return useQuery({
    queryKey: ['classStats', peertutorsId, facultyId],
    queryFn: async () => {
      if (!peertutorsId) return { completedClasses: 0, totalClasses: 0, additionalClassesCount: 0 }
      
      const [classStats, additionalClasses] = await Promise.all([
        ScheduledClassService.getpeertutorsClassStats(peertutorsId, deptName, facultyId),
        AdditionalClassService.getAdditionalClassesBypeertutors(peertutorsId, deptName, facultyId)
      ])

      return {
        ...classStats,
        additionalClassesCount: additionalClasses?.length || 0
      }
    },
    enabled: !!peertutorsId,
    staleTime: 5 * 60 * 1000,
  })
}

// 5. Student Attendance Stats Hook (Complex)
export function useStudentAttendanceStats(students: Student[] | undefined, peertutorsId: string | undefined, facultyId?: string) {
  return useQuery({
    queryKey: ['studentAttendance', peertutorsId, facultyId, students?.length],
    queryFn: async () => {
      if (!students || !peertutorsId) return []
      
      const studentsWithStats = await Promise.all(
        students.map(async (student) => {
          try {
            const attendanceRecords = await AttendanceService.getStudentAttendanceHistory(
              student.id,
              peertutorsId,
              student.dept,
              facultyId || student.faculty_id
            )
            
            const presentCount = attendanceRecords.filter(record => record.status === 'present').length
            const absentCount = attendanceRecords.filter(record => record.status === 'absent').length
            const totalClasses = presentCount + absentCount
            const attendancePercentage = totalClasses > 0 
              ? Math.round((presentCount / totalClasses) * 100) 
              : 0

            return {
              id: student.id,
              name: student.name,
              email: student.email,
              dept: student.dept,
              year: student.year,
              section: student.section,
              classesPresent: presentCount,
              classesAbsent: absentCount,
              attendancePercentage,
              is_manual_entry: student.is_manual_entry
            }
          } catch (error) {
            logger.error(`Error loading attendance for student ${student.id}:`, error)
            return {
              id: student.id,
              name: student.name,
              email: student.email,
              dept: student.dept,
              year: student.year,
              section: student.section,
              classesPresent: 0,
              classesAbsent: 0,
              attendancePercentage: 0
            }
          }
        })
      )
      return studentsWithStats
    },
    enabled: !!peertutorsId && !!students && students.length > 0,
    staleTime: 5 * 60 * 1000,
  })
}

// 6. Feedback Forms Hook
export function useActiveFeedbackForms(peertutorsId: string | undefined, facultyId?: string) {
    return useQuery({
        queryKey: ['activeFeedbackForms', peertutorsId, facultyId],
        queryFn: async () => {
            if (!peertutorsId) return []
            const feedbackForms = await FeedbackService.getActiveFeedbackForms(facultyId)
            const formsWithStatus = await Promise.all(feedbackForms.map(async (form) => {
                const hasSubmitted = await FeedbackService.hasStudentSubmittedFeedback(form.id, peertutorsId)
                return { ...form, hasSubmitted }
            }))
            return formsWithStatus.filter(f => !f.hasSubmitted)
        },
        enabled: !!peertutorsId,
        staleTime: 5 * 60 * 1000
    })
}

// 7. Pending Class Alert Hook (Logic Extracted)
export function usePendingClassAlert(peertutorsInfo: { id?: string, dept?: string, year?: string, section?: string, faculty_id?: string } | null | undefined) {
    return useQuery({
        queryKey: ['pendingClassAlert', peertutorsInfo?.id, peertutorsInfo?.faculty_id, peertutorsInfo?.dept, peertutorsInfo?.year, peertutorsInfo?.section],
        queryFn: async () => {
             if (!peertutorsInfo?.id || !peertutorsInfo?.dept || !peertutorsInfo?.year || !peertutorsInfo?.section) {
                 return { showPendingAlert: false, consecutivePendingCount: 0 }
             }

             // Fetch scheduled classes strictly for this batch & tutor
             const scheduledPromise = ScheduledClassService.getScheduledClassesByDate(
                peertutorsInfo.dept,
                peertutorsInfo.year,
                peertutorsInfo.section,
                peertutorsInfo.id,
                peertutorsInfo.faculty_id
             )
             
             // Fetch additional classes strictly for this batch & tutor
             const additionalPromise = AdditionalClassService.getAdditionalClassesBypeertutors(
               peertutorsInfo.id,
               peertutorsInfo.dept,
               peertutorsInfo.faculty_id
             )

             const [scheduledClasses, additionalClasses] = await Promise.all([scheduledPromise, additionalPromise])

             if ((!scheduledClasses || scheduledClasses.length === 0) && (!additionalClasses || additionalClasses.length === 0)) {
                 return { showPendingAlert: false, consecutivePendingCount: 0 }
             }

             const today = new Date()
             today.setHours(0, 0, 0, 0)
             
             // Normalize and merge timelines
             interface TimelineItem {
                 date: Date
                 status: 'completed' | 'pending' | 'not_started'
                 type: 'scheduled' | 'additional'
             }

             const timeline: TimelineItem[] = []

             // Process scheduled classes
             scheduledClasses.forEach((c: ScheduledClassWithDetails) => {
                 const d = new Date(c.scheduled_date)
                 // Only consider past classes for "pending" status, or completed classes from anytime
                 // Actually, if a scheduled class is today and completed, it should count as streak breaker.
                 // If it is today and pending, we usually ignore it for "alert" purposes until tomorrow (grace period).
                 
                 // However, for the timeline sorting, we need everything relevant.
                 if (d < today || c.completion_status === 'completed') {
                      timeline.push({
                          date: d,
                          status: c.completion_status || 'not_started',
                          type: 'scheduled'
                      })
                 }
             })

             // Process additional classes (always completed)
             // We include them if they are past or today
             additionalClasses.forEach((c: AdditionalClassWithAttendance) => {
                 const d = new Date(c.class_date)
                 timeline.push({
                     date: d,
                     status: 'completed',
                     type: 'additional'
                 })
             })

             // Sort by date descending (newest first)
             timeline.sort((a, b) => b.date.getTime() - a.date.getTime())

             let streak = 0
             for (const item of timeline) {
                 // Stop streak if we hit a completed class
                 if (item.status === 'completed') {
                     // Since we sorted descending, the first completed class means 
                     // the "consecutive pending streak" (if any) stops here.
                     // e.g. [Pending, Pending, Pending, Completed, Pending] -> Streak 3.
                     // e.g. [Completed, Pending...] -> Streak 0.
                     break
                 }
                 
                 // If it's a scheduled class that is NOT completed (and we already filtered to strictly past for pending ones)
                 // It counts as a miss.
                 streak++
             }

             // Condition: 3 or more consecutive pending classes
             return {
                 showPendingAlert: streak >= 3,
                 consecutivePendingCount: streak
             }
        },
        enabled: !!peertutorsInfo?.id && !!peertutorsInfo?.dept,
        staleTime: 5 * 60 * 1000,
    })
}

// 8. Leaderboard Config Hook
export function useLeaderboardConfig(department: string | undefined, departmentId?: string) {
  return useQuery({
    queryKey: ['leaderboardConfig', departmentId, department],
    queryFn: async () => {
      if (!department && !departmentId) return null
      return await LeaderboardConfigService.getConfig(department || '', departmentId)
    },
    enabled: !!(department || departmentId),
    staleTime: 5 * 60 * 1000,
  })
}

// 9. Leaderboard Hook (RPC Version with configurable scoring & strict batch isolation)
export function usePeerLeaderboard(peertutorsInfo: { id?: string, dept?: string, year?: string, faculty_id?: string } | null | undefined, selectedYear?: string) {
  // Fetch leaderboard config for the batch
  const { data: scoringConfig } = useLeaderboardConfig(peertutorsInfo?.dept, peertutorsInfo?.faculty_id)

  return useQuery({
    queryKey: ['peerLeaderboard', peertutorsInfo?.id, peertutorsInfo?.faculty_id, peertutorsInfo?.dept, peertutorsInfo?.year, selectedYear, scoringConfig],
    queryFn: async () => {
      if (!peertutorsInfo?.dept || !peertutorsInfo?.year || !peertutorsInfo?.id) return null

      const targetYear = selectedYear === 'all' ? null : (selectedYear || peertutorsInfo.year)
      const targetDept = peertutorsInfo.dept
      const targetFacultyId = isValidUUID(peertutorsInfo.faculty_id) ? peertutorsInfo.faculty_id : null

      interface RPCTutor {
        id: string
        name: string
        year: string
        dept: string
        score: number
        rank: number
      }

      const supabase = createClient()

      let rankedTutors: unknown = null
      let error: { code?: string; message?: string; details?: string; hint?: string } | null = null

      if (targetFacultyId) {
        const res = await supabase.rpc('get_peer_leaderboard', {
          target_dept: targetDept,
          target_year: targetYear,
          target_faculty_id: targetFacultyId,
        })
        rankedTutors = res.data
        error = res.error
      }

      if (!targetFacultyId || (error && isMissingSchemaError(error))) {
        const res = await supabase.rpc('get_peer_leaderboard', {
          target_dept: targetDept,
          target_year: targetYear,
        })
        rankedTutors = res.data
        error = res.error
      }

      if (error) {
        logger.error('Error fetching peer leaderboard:', error.message, error.details, error.hint)
        return null
      }

      let rpcTutors = (rankedTutors as unknown as RPCTutor[] || [])

      // Enforce batch isolation in memory even if RPC is unmigrated
      if (targetFacultyId && rpcTutors.length > 0) {
        const { data: batchTutors } = await supabase
          .from('peer_tutors')
          .select('id')
          .eq('faculty_id', targetFacultyId)
        if (batchTutors) {
          const allowedIds = new Set(batchTutors.map(t => t.id))
          rpcTutors = rpcTutors.filter(t => allowedIds.has(t.id))
        }
      }

      // Check if we need custom scoring (non-default config)
      const isDefaultConfig = !scoringConfig || 
        (scoringConfig.scheduled_classes_weight === 100 && 
         scoringConfig.additional_classes_weight === 0 && 
         scoringConfig.exam_weight === 0)

      let formattedTutors

      if (isDefaultConfig) {
        // Use RPC results directly (backward compatible — RPC returns completed class count)
        formattedTutors = rpcTutors.map((tutor) => ({
          id: tutor.id,
          name: tutor.name,
          year: tutor.year,
          totalScore: Number(tutor.score),
          rank: Number(tutor.rank)
        }))
      } else {
        // Custom scoring: fetch stats and calculate using the same formula as faculty page

        // If exam weight > 0, fetch exam summaries for included exams
        const includedExams = (scoringConfig.exam_config || []).filter((e: { included: boolean }) => e.included)
        const examSummariesMap: Record<string, Array<{ exam_id: string; peer_tutor_id: string; ascend_score: number }>> = {}

        if (scoringConfig.exam_weight > 0 && includedExams.length > 0) {
          await Promise.all(
            includedExams.map(async (examCfg: { exam_id: string }) => {
              const { data: summaries } = await supabase
                .from('exam_peer_tutor_summary')
                .select('exam_id, peer_tutor_id, ascend_score')
                .eq('exam_id', examCfg.exam_id)
              examSummariesMap[examCfg.exam_id] = summaries || []
            })
          )
        }

        const tutorsWithScores = await Promise.all(
          rpcTutors.map(async (tutor) => {
            try {
              // Fetch class stats strictly scoped to tutor's batch
              let scQuery = supabase
                .from('scheduled_classes')
                .select('id, completion_status')
                .eq('peer_tutor_id', tutor.id)

              let acQuery = supabase
                .from('additional_classes')
                .select('id')
                .eq('peer_tutor_id', tutor.id)

              if (targetFacultyId) {
                scQuery = scQuery.eq('faculty_id', targetFacultyId)
                acQuery = acQuery.eq('faculty_id', targetFacultyId)
              }

              const [{ data: classData }, { data: additionalData }] = await Promise.all([scQuery, acQuery])

              const totalClasses = classData?.length || 0
              const completedClasses = classData?.filter(c => c.completion_status === 'completed').length || 0
              const additionalClassesCount = additionalData?.length || 0

              // Gather exam summaries for this tutor
              const tutorExamSummaries = Object.entries(examSummariesMap).flatMap(
                ([examId, summaries]) => summaries
                  .filter(s => s.peer_tutor_id === tutor.id)
                  .map(s => ({ exam_id: examId, peer_tutor_id: s.peer_tutor_id, ascend_score: s.ascend_score }))
              )

              // Calculate scheduled score (0-100)
              const scheduledScore = totalClasses > 0 ? (completedClasses / totalClasses) * 100 : 0
              // Calculate additional score (0-100, capped)
              const additionalScore = Math.min(additionalClassesCount * 10, 100)
              // Calculate exam score
              let examScore = 0
              if (scoringConfig.exam_weight > 0 && includedExams.length > 0) {
                for (const examCfg of includedExams) {
                  const summary = tutorExamSummaries.find((s: { exam_id: string }) => s.exam_id === examCfg.exam_id)
                  const normalizedScore = summary ? (summary.ascend_score / 10) * 100 : 0
                  examScore += normalizedScore * (examCfg.weight / 100)
                }
              }

              const score =
                (scheduledScore * scoringConfig.scheduled_classes_weight / 100) +
                (additionalScore * scoringConfig.additional_classes_weight / 100) +
                (examScore * scoringConfig.exam_weight / 100)

              return {
                id: tutor.id,
                name: tutor.name,
                year: tutor.year,
                totalScore: Math.round(score * 10) / 10,
                rank: 0
              }
            } catch {
              return {
                id: tutor.id,
                name: tutor.name,
                year: tutor.year,
                totalScore: Number(tutor.score),
                rank: 0
              }
            }
          })
        )

        // Sort by score DESC and assign ranks
        tutorsWithScores.sort((a, b) => b.totalScore - a.totalScore)
        tutorsWithScores.forEach((t, idx) => { t.rank = idx + 1 })

        formattedTutors = tutorsWithScores
      }

      // Find current user's data
      const myData = formattedTutors.find((t) => t.id === peertutorsInfo.id) || null
      
      return {
        allTutors: formattedTutors,
        myRank: myData?.rank || 0,
        myData,
        totalPeers: formattedTutors.length
      }
    },
    enabled: !!peertutorsInfo?.dept && !!peertutorsInfo?.year && !!peertutorsInfo?.id,
    staleTime: 5 * 60 * 1000
  })
}

// 10. Assigned Students Performance & Leaderboard Hook
export function useAssignedStudentsPerformance(students: Student[] | undefined, peertutorsInfo: { id: string, dept: string, faculty_id?: string } | null | undefined) {
  const { data: scoringConfig } = useLeaderboardConfig(peertutorsInfo?.dept, peertutorsInfo?.faculty_id)

  return useQuery({
    queryKey: ['assignedStudentsPerformance', peertutorsInfo?.id, peertutorsInfo?.faculty_id, students?.length, scoringConfig],
    queryFn: async () => {
      if (!students || !peertutorsInfo?.id || !scoringConfig) return []

      const includedExams = (scoringConfig.exam_config || []).filter((e: { included: boolean }) => (e as { included: boolean }).included)
      
      // Fetch data for all exams and all students in parallel
      const examDataMap: Record<string, { max_marks: number; subjects: string[]; marks: ExamMark[] }> = {}
      
      if (scoringConfig.exam_weight > 0 && includedExams.length > 0) {
        await Promise.all(
          includedExams.map(async (examCfg: { exam_id: string }) => {
            const [exam, marks] = await Promise.all([
              ExamService.getExamById(examCfg.exam_id),
              ExamMarksService.getExamMarksBypeertutorsAndExam(peertutorsInfo.id, examCfg.exam_id)
            ])
                       if (exam) {
              examDataMap[examCfg.exam_id] = {
                max_marks: exam.max_marks || 100,
                subjects: [], // We'll populate this from marks if needed, or fetch separately
                marks: marks || []
              }
            }
          })
        )
      }

      const studentsWithPerformance = await Promise.all(
        students.map(async (student) => {
          try {
            // 1. Attendance Stats
            const attendanceRecords = await AttendanceService.getStudentAttendanceHistory(
              student.id,
              peertutorsInfo.id,
              peertutorsInfo.dept,
              peertutorsInfo.faculty_id
            )
            const presentCount = attendanceRecords.filter(record => record.status === 'present').length
            const absentCount = attendanceRecords.filter(record => record.status === 'absent').length
            const totalClasses = presentCount + absentCount
            const attendancePercentage = totalClasses > 0 ? Math.round((presentCount / totalClasses) * 100) : 0
            let totalExamScore = 0

            if (scoringConfig.exam_weight > 0 && includedExams.length > 0) {
              for (const examCfg of includedExams) {
                const examData = examDataMap[examCfg.exam_id]
                if (!examData) continue

                // Filter marks for this student
                const studentMarks = examData.marks.filter(m => m.student_id === student.id)
                
                if (studentMarks.length > 0) {
                  // Format for calculateAscendScore: { [examSubjectId]: { marks: string } }
                  const marksData: Record<string, Record<string, number | string>> = {}
                  studentMarks.forEach(m => {
                    if (m.exam_subject_id) {
                      marksData[m.exam_subject_id] = m.marks || { marks: '0' }
                    }
                  })

                  const studentAscend = calculateAscendScore(marksData, examData.max_marks)
                  // Normalize to 0-100 (ascend is 1-10)
                  const normalizedScore = (studentAscend / 10) * 100
                  totalExamScore += normalizedScore * (examCfg.weight / 100)
                }
              }
            }

            // 3. Final Weighted Score
            // For students, we'll use:
            // - Attendance Rate (as replacement for scheduled_classes_weight)
            // - Exam Score
            const scheduledScore = attendancePercentage
            const finalScore = 
              (scheduledScore * scoringConfig.scheduled_classes_weight / 100) +
              (totalExamScore * scoringConfig.exam_weight / 100)

            return {
              ...student,
              classesPresent: presentCount,
              classesAbsent: absentCount,
              attendancePercentage,
              score: Math.round(finalScore * 10) / 10,
              rank: 0 // Will be assigned after sorting
            }
          } catch (error) {
            logger.error(`Error calculating performance for student ${student.id}:`, error)
            return {
              ...student,
              classesPresent: 0,
              classesAbsent: 0,
              attendancePercentage: 0,
              score: 0,
              rank: 0
            }
          }
        })
      )

      // Sort by score DESC and assign ranks
      studentsWithPerformance.sort((a, b) => b.score - a.score)
      studentsWithPerformance.forEach((s, idx) => { s.rank = idx + 1 })

      return studentsWithPerformance
    },
    enabled: !!peertutorsInfo?.id && !!peertutorsInfo?.dept && !!students && students.length > 0,
    staleTime: 5 * 60 * 1000,
  })
}

export function usePeerTutorSubjects(peertutorsInfo: { id?: string; dept?: string; year?: string; section?: string; faculty_id?: string } | null | undefined) {
  return useQuery({
    queryKey: ['peerSubjects', peertutorsInfo?.id, peertutorsInfo?.faculty_id],
    queryFn: async () => {
      if (!peertutorsInfo?.id || !peertutorsInfo?.dept || !peertutorsInfo?.year || !peertutorsInfo?.section) return []
      const schedules = await ScheduledClassService.getScheduledClassesByDate(
        peertutorsInfo.dept,
        peertutorsInfo.year,
        peertutorsInfo.section,
        peertutorsInfo.id,
        peertutorsInfo.faculty_id
      )
      
      const uniqueSubjects = (schedules || []).reduce((acc, curr) => {
        if (curr.class && !acc.some(item => item.subject_name === curr.class.subject_name)) {
          acc.push({ id: curr.class.id || '', subject_name: curr.class.subject_name })
        }
        return acc
      }, [] as { id: string, subject_name: string }[])

      return uniqueSubjects
    },
    enabled: !!peertutorsInfo?.id,
    staleTime: 5 * 60 * 1000,
  })
}
