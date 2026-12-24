import { createClient } from '@/lib/supabase/client'
import { logger } from '@/lib/logger'
import { isValidUUID } from '@/lib/utils/departmentFilter'

export interface ExamSubject {
  id: string
  exam_id: string
  subject_name: string
  class_id: string | null
  is_custom: boolean
  created_by: string | null
  created_at: string
  updated_at: string
  classes?: {
    id: string
    year: string
    section: string
    dept: string
    faculty_id?: string | null
  } | null
}

export interface CreateExamSubjectData {
  exam_id: string
  subject_name: string
  class_id?: string | null
  is_custom?: boolean
  created_by?: string | null
}

export class ExamSubjectService {
  /**
   * Get all subjects for an exam (filtered to the exam's own batch)
   */
  static async getExamSubjects(examId: string): Promise<ExamSubject[]> {
    try {
      const supabase = createClient()

      const [{ data: examRow }, { data, error }] = await Promise.all([
        supabase
          .from('exams')
          .select('department_id')
          .eq('id', examId)
          .maybeSingle(),
        supabase
          .from('exam_subjects')
          .select(`
            *,
            classes (
              id,
              year,
              section,
              dept,
              faculty_id
            )
          `)
          .eq('exam_id', examId)
          .order('created_at', { ascending: true })
      ])

      if (error) {
        logger.error('Error getting exam subjects:', error)
        return []
      }

      const examBatchId = examRow?.department_id
      const subjects = (data || []) as ExamSubject[]

      if (isValidUUID(examBatchId)) {
        return subjects.filter(subject => {
          if (subject.class_id && subject.classes?.faculty_id && subject.classes.faculty_id !== examBatchId) {
            return false
          }
          return true
        })
      }

      return subjects
    } catch (error) {
      logger.error('Error in getExamSubjects:', error)
      return []
    }
  }

  /**
   * Get exam subjects filtered for a specific peer tutor
   * Strictly scoped to the exam's batch so previous-semester classes never leak in
   */
  static async getExamSubjectsForPeerTutor(
    examId: string,
    peertutorsId: string,
    facultyId?: string
  ): Promise<ExamSubject[]> {
    try {
      const supabase = createClient()

      // Resolve the authoritative batch ID (exam.department_id -> passed facultyId -> peer_tutors.faculty_id)
      const [{ data: examRow }, { data: tutorRow }, { data: allSubjects, error: subjectsError }] = await Promise.all([
        supabase
          .from('exams')
          .select('department_id')
          .eq('id', examId)
          .maybeSingle(),
        supabase
          .from('peer_tutors')
          .select('faculty_id')
          .eq('id', peertutorsId)
          .maybeSingle(),
        supabase
          .from('exam_subjects')
          .select(`
            *,
            classes (
              id,
              year,
              section,
              dept,
              faculty_id
            )
          `)
          .eq('exam_id', examId)
          .order('created_at', { ascending: true })
      ])

      if (subjectsError) {
        logger.error('Error getting exam subjects:', subjectsError)
        return []
      }

      if (!allSubjects || allSubjects.length === 0) {
        return []
      }

      const resolvedBatchId =
        (isValidUUID(examRow?.department_id) ? examRow.department_id : undefined) ||
        (isValidUUID(facultyId) ? facultyId : undefined) ||
        (isValidUUID(tutorRow?.faculty_id) ? tutorRow.faculty_id : undefined)

      // Get unique class_ids that are scheduled for this specific peer tutor in THIS batch only
      let scheduledQuery = supabase
        .from('scheduled_classes')
        .select('class_id')
        .eq('peer_tutor_id', peertutorsId)

      if (resolvedBatchId) {
        scheduledQuery = scheduledQuery.eq('faculty_id', resolvedBatchId)
      }

      const { data: scheduledClasses, error: scheduledError } = await scheduledQuery

      if (scheduledError) {
        logger.error('Error getting scheduled classes for peer tutor:', scheduledError)
        return []
      }

      const rawClassIds = [...new Set(scheduledClasses?.map(sc => sc.class_id).filter(Boolean) || [])]

      // Verify classes belong to the active batch and collect their subject names
      let validClassIds = new Set<string>()
      let peerTutorSubjectNames = new Set<string>()

      if (rawClassIds.length > 0) {
        let classesQuery = supabase
          .from('classes')
          .select('id, subject_name')
          .in('id', rawClassIds)

        if (resolvedBatchId) {
          classesQuery = classesQuery.eq('faculty_id', resolvedBatchId)
        }

        const { data: peerTutorClasses } = await classesQuery
        validClassIds = new Set(peerTutorClasses?.map(c => c.id) || [])
        peerTutorSubjectNames = new Set(peerTutorClasses?.map(c => c.subject_name) || [])
      }

      // Filter subjects:
      // 0. Never allow a class-linked subject whose class belongs to another batch
      // 1. Subject's class_id is in peer tutor's current-batch scheduled classes
      // 2. Custom / unlinked subject (!class_id) whose name matches one of peer tutor's current-batch subjects
      // 3. Custom subject added by this peer tutor (created_by matches)
      const filteredSubjects = (allSubjects as ExamSubject[]).filter(subject => {
        if (subject.class_id && resolvedBatchId && subject.classes?.faculty_id && subject.classes.faculty_id !== resolvedBatchId) {
          return false
        }
        if (subject.class_id && validClassIds.has(subject.class_id)) return true
        if (!subject.class_id && peerTutorSubjectNames.has(subject.subject_name)) return true
        if (subject.created_by === peertutorsId) return true
        return false
      })

      return filteredSubjects
    } catch (error) {
      logger.error('Error in getExamSubjectsForPeerTutor:', error)
      return []
    }
  }

  /**
   * Add a new subject to an exam
   */
  static async addExamSubject(data: CreateExamSubjectData): Promise<ExamSubject | null> {
    try {
      const supabase = createClient()
      
      const { data: subject, error } = await supabase
        .from('exam_subjects')
        .insert({
          exam_id: data.exam_id,
          subject_name: data.subject_name.trim(),
          class_id: data.class_id || null,
          is_custom: data.is_custom ?? true,
          created_by: data.created_by || null,
        })
        .select()
        .single()

      if (error) {
        logger.error('Error adding exam subject:', error)
        return null
      }

      return subject as ExamSubject
    } catch (error) {
      logger.error('Error in addExamSubject:', error)
      return null
    }
  }

  /**
   * Update subject name
   */
  static async updateSubjectName(subjectId: string, newName: string): Promise<boolean> {
    try {
      const supabase = createClient()
      
      const { error } = await supabase
        .from('exam_subjects')
        .update({ subject_name: newName.trim() })
        .eq('id', subjectId)

      if (error) {
        logger.error('Error updating subject name:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in updateSubjectName:', error)
      return false
    }
  }

  /**
   * Delete a subject from an exam
   */
  static async deleteExamSubject(subjectId: string): Promise<boolean> {
    try {
      const supabase = createClient()
      
      const { error } = await supabase
        .from('exam_subjects')
        .delete()
        .eq('id', subjectId)

      if (error) {
        logger.error('Error deleting exam subject:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in deleteExamSubject:', error)
      return false
    }
  }

  /**
   * Initialize exam subjects from classes for a peer tutor
   * Adds subjects from classes that are scheduled for this specific peer tutor
   * Uses class_id for exact matching to avoid duplicate issues
   */
  static async initializeSubjectsFromClasses(
    examId: string,
    peertutorsId: string,
    _dept: string,
    _year: string,
    _section: string,
    facultyId?: string
  ): Promise<boolean> {
    try {
      const supabase = createClient()
      
      // Always resolve the authoritative batch ID from the exam (and guard against cross-batch calls)
      const { data: examRow } = await supabase
        .from('exams')
        .select('department_id')
        .eq('id', examId)
        .maybeSingle()

      if (isValidUUID(facultyId) && isValidUUID(examRow?.department_id) && examRow.department_id !== facultyId) {
        logger.warn('Refusing initializeSubjectsFromClasses across batch boundary', { examId, facultyId, examDeptId: examRow.department_id })
        return false
      }

      let resolvedBatchId =
        (isValidUUID(examRow?.department_id) ? examRow.department_id : undefined) ||
        (isValidUUID(facultyId) ? facultyId : undefined)

      if (!resolvedBatchId) {
        const { data: tutorRow } = await supabase
          .from('peer_tutors')
          .select('faculty_id')
          .eq('id', peertutorsId)
          .maybeSingle()
        if (isValidUUID(tutorRow?.faculty_id)) {
          resolvedBatchId = tutorRow.faculty_id
        }
      }

      // Get unique class_ids scheduled for this peer tutor strictly within this batch
      let scheduledQuery = supabase
        .from('scheduled_classes')
        .select('class_id')
        .eq('peer_tutor_id', peertutorsId)

      if (resolvedBatchId) {
        scheduledQuery = scheduledQuery.eq('faculty_id', resolvedBatchId)
      }

      const { data: scheduledClasses, error: scheduledError } = await scheduledQuery

      if (scheduledError) {
        logger.error('Error getting scheduled classes for peer tutor:', scheduledError)
        return false
      }

      const peerTutorClassIds = [...new Set(scheduledClasses?.map(sc => sc.class_id).filter(Boolean) || [])]

      if (peerTutorClassIds.length === 0) {
        return true // No classes assigned to this peer tutor
      }

      // Get class details only for classes belonging to this batch
      let classesQuery = supabase
        .from('classes')
        .select('id, subject_name')
        .in('id', peerTutorClassIds)

      if (resolvedBatchId) {
        classesQuery = classesQuery.eq('faculty_id', resolvedBatchId)
      }

      const { data: classes, error: classesError } = await classesQuery

      if (classesError) {
        logger.error('Error getting classes:', classesError)
        return false
      }

      if (!classes || classes.length === 0) {
        return true // No classes to add
      }

      // Check existing subjects for this exam by class_id
      const { data: existingSubjects } = await supabase
        .from('exam_subjects')
        .select('class_id, subject_name')
        .eq('exam_id', examId)

      // Create a set of existing class_ids (filter out nulls)
      const existingClassIds = new Set(
        existingSubjects?.filter(s => s.class_id).map(s => s.class_id) || []
      )

      // Add subjects for classes that don't have exam_subjects entries yet
      // Use class_id for exact matching instead of subject name deduplication
      const subjectsToAdd = classes
        .filter(cls => !existingClassIds.has(cls.id))
        .map(cls => ({
          exam_id: examId,
          subject_name: cls.subject_name,
          class_id: cls.id,
          is_custom: false,
          created_by: null, // Don't attribute to specific peer tutor - belongs to exam
        }))

      if (subjectsToAdd.length > 0) {
        const { error: insertError } = await supabase
          .from('exam_subjects')
          .insert(subjectsToAdd)

        if (insertError) {
          logger.error('Error inserting exam subjects:', insertError)
          return false
        }

        logger.info(`Added ${subjectsToAdd.length} new exam subjects for exam ${examId}`)
      }

      return true
    } catch (error) {
      logger.error('Error in initializeSubjectsFromClasses:', error)
      return false
    }
  }
}

