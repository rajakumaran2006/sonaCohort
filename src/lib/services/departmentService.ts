import { createClient } from '@/lib/supabase/client'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Department, CreateDepartmentData } from '../types'
import { logger } from '@/lib/logger'
import { isMissingSchemaError, isValidUUID } from '@/lib/utils/departmentFilter'

import { ClassService } from './classService'

export class DepartmentService {
  static async getDepartments(): Promise<Department[]> {
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('departments')
        .select('*')
        .order('created_at', { ascending: false })

      if (error) {
        logger.error('Error fetching departments:', error)
        return []
      }

      // Keep active batches first, ordered by newly created first
      return (data || []).sort((a, b) => {
        const activeA = a.is_active !== false ? 1 : 0
        const activeB = b.is_active !== false ? 1 : 0
        if (activeA !== activeB) return activeB - activeA
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      })
    } catch (error) {
      logger.error('Error fetching departments:', error)
      return []
    }
  }

  static async getActiveDepartments(): Promise<Department[]> {
    try {
      const all = await this.getDepartments()
      return all.filter(d => d.is_active !== false)
    } catch (error) {
      logger.error('Error fetching active departments:', error)
      return []
    }
  }

  static async setDepartmentActiveStatus(id: string, isActive: boolean): Promise<Department | null> {
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('departments')
        .update({
          is_active: isActive,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .select()
        .single()

      if (error) {
        logger.error('Error updating batch active status:', error)
        return null
      }

      return data
    } catch (error) {
      logger.error('Error in setDepartmentActiveStatus:', error)
      return null
    }
  }

  static async createDepartment(departmentData: CreateDepartmentData): Promise<Department | null> {
    try {
      const cleanName = (departmentData.name || '').trim()
      const cleanEmail = (departmentData.faculty_email || '').trim().toLowerCase()
      const cleanFacultyName = (departmentData.faculty_name || '').trim()

      if (!cleanName || !cleanEmail) {
        logger.error('Batch name and allocated staff email are required')
        return null
      }

      logger.info('Creating batch with data:', { name: cleanName, faculty_email: cleanEmail })

      const supabase = createClient()

      // Prevent duplicate case-insensitive batch names
      const { data: existing } = await supabase
        .from('departments')
        .select('id, name')
        .ilike('name', cleanName)
        .limit(1)

      if (existing && existing.length > 0) {
        logger.warn('Duplicate batch name rejected:', cleanName)
        return null
      }

      const { data, error } = await supabase
        .from('departments')
        .insert([{
          name: cleanName,
          faculty_name: cleanFacultyName,
          faculty_email: cleanEmail,
          is_active: departmentData.is_active !== false,
        }])
        .select()
        .single()

      if (error) {
        logger.error('Supabase error creating batch:', JSON.stringify(error, null, 2))
        return null
      }

      logger.info('Batch created successfully:', data)
      return data
    } catch (error) {
      logger.error('Exception creating batch:', error)
      return null
    }
  }

  static async updateDepartment(
    id: string,
    updates: Partial<CreateDepartmentData>,
    oldName?: string
  ): Promise<Department | null> {
    try {
      const supabase = createClient()
      const cleanUpdates: Partial<CreateDepartmentData> = { ...updates }
      if (typeof cleanUpdates.name === 'string') {
        cleanUpdates.name = cleanUpdates.name.trim()
        // Reject duplicate rename
        if (cleanUpdates.name && oldName && cleanUpdates.name.toLowerCase() !== oldName.trim().toLowerCase()) {
          const { data: existing } = await supabase
            .from('departments')
            .select('id')
            .ilike('name', cleanUpdates.name)
            .neq('id', id)
            .limit(1)
          if (existing && existing.length > 0) {
            logger.warn('Duplicate batch name on update rejected:', cleanUpdates.name)
            return null
          }
        }
      }
      if (typeof cleanUpdates.faculty_email === 'string') {
        cleanUpdates.faculty_email = cleanUpdates.faculty_email.trim().toLowerCase()
      }
      if (typeof cleanUpdates.faculty_name === 'string') {
        cleanUpdates.faculty_name = cleanUpdates.faculty_name.trim()
      }

      const { data, error } = await supabase
        .from('departments')
        .update(cleanUpdates)
        .eq('id', id)
        .select()
        .single()

      if (error) {
        logger.error('Error updating batch:', error)
        return null
      }

      // Propagate batch name rename to all tables storing dept/department text
      if (cleanUpdates.name && oldName && cleanUpdates.name !== oldName) {
        const newName = cleanUpdates.name
        await Promise.allSettled([
          supabase.from('peer_tutors').update({ dept: newName }).eq('faculty_id', id),
          supabase.from('peer_students').update({ dept: newName }).eq('faculty_id', id),
          supabase.from('classes').update({ dept: newName }).eq('faculty_id', id),
          supabase.from('scheduled_classes').update({ dept: newName }).eq('faculty_id', id),
        ])

        // additional_classes.dept (optional until migration runs)
        const { error: acErr } = await supabase
          .from('additional_classes')
          .update({ dept: newName })
          .eq('faculty_id', id)
        if (acErr && !isMissingSchemaError(acErr)) {
          logger.warn('Warning propagating rename to additional_classes:', acErr)
        }

        // faculty_allocations
        const { error: faErr } = await supabase
          .from('faculty_allocations')
          .update({ dept: newName })
          .eq('department_id', id)
        if (faErr && isMissingSchemaError(faErr)) {
          await supabase.from('faculty_allocations').update({ dept: newName }).eq('dept', oldName)
        }

        // leaderboard_scoring_config
        const { error: lbErr } = await supabase
          .from('leaderboard_scoring_config')
          .update({ department: newName })
          .eq('department_id', id)
        if (lbErr && isMissingSchemaError(lbErr)) {
          await supabase.from('leaderboard_scoring_config').update({ department: newName }).eq('department', oldName)
        }
      }

      return data
    } catch (error) {
      logger.error('Error updating batch:', error)
      return null
    }
  }

  static async deleteDepartment(id: string, supabaseClient?: SupabaseClient): Promise<boolean> {
    try {
      const supabase = supabaseClient || createClient()

      logger.info(`Starting strict cascade delete for batch: ${id}`)

      const { data: deptData } = await supabase
        .from('departments')
        .select('*')
        .eq('id', id)
        .maybeSingle()

      const deptName = deptData?.name

      // 1. Faculty allocations (strictly by department_id; fallback to exact dept only if unmigrated)
      const { error: faErr } = await supabase
        .from('faculty_allocations')
        .delete()
        .eq('department_id', id)
      if (faErr && isMissingSchemaError(faErr) && deptName) {
        await supabase.from('faculty_allocations').delete().eq('dept', deptName)
      }

      // 2. Exams and child tables
      const { data: exams } = await supabase
        .from('exams')
        .select('id')
        .eq('department_id', id)
      if (exams && exams.length > 0) {
        const examIds = exams.map(e => e.id)
        await supabase.from('exam_marks').delete().in('exam_id', examIds)
        await supabase.from('exam_peer_tutor_summary').delete().in('exam_id', examIds)
        await supabase.from('exam_subjects').delete().in('exam_id', examIds)
        await supabase.from('exams').delete().in('id', examIds)
      }

      // 3. Feedback forms and child tables
      const { data: forms } = await supabase
        .from('feedback_forms')
        .select('id')
        .eq('faculty_id', id)
      if (forms && forms.length > 0) {
        const formIds = forms.map(f => f.id)
        const { data: responses } = await supabase
          .from('feedback_responses')
          .select('id')
          .in('feedback_form_id', formIds)
        if (responses && responses.length > 0) {
          const respIds = responses.map(r => r.id)
          await supabase.from('feedback_answers').delete().in('feedback_response_id', respIds)
          await supabase.from('feedback_responses').delete().in('id', respIds)
        }
        const { data: versions } = await supabase
          .from('feedback_form_versions')
          .select('id')
          .in('feedback_form_id', formIds)
        if (versions && versions.length > 0) {
          const verIds = versions.map(v => v.id)
          await supabase.from('feedback_question_versions').delete().in('feedback_form_version_id', verIds)
          await supabase.from('feedback_form_versions').delete().in('id', verIds)
        }
        await supabase.from('feedback_questions').delete().in('feedback_form_id', formIds)
        await supabase.from('feedback_forms').delete().in('id', formIds)
      }

      // 4. Remuneration templates and submissions
      const { data: templates } = await supabase
        .from('renumeration_templates')
        .select('id')
        .eq('faculty_id', id)
      if (templates && templates.length > 0) {
        const tplIds = templates.map(t => t.id)
        await supabase.from('peer_tutor_renumerations').delete().in('template_id', tplIds)
        await supabase.from('renumeration_fields').delete().in('template_id', tplIds)
        await supabase.from('renumeration_templates').delete().in('id', tplIds)
      }

      // 5. Leaderboard scoring config
      const { error: lbErr } = await supabase
        .from('leaderboard_scoring_config')
        .delete()
        .eq('department_id', id)
      if (lbErr && isMissingSchemaError(lbErr) && deptName) {
        await supabase.from('leaderboard_scoring_config').delete().eq('department', deptName)
      }

      // 6. Notifications (optional column until migration runs)
      const { error: notifErr } = await supabase
        .from('notifications')
        .delete()
        .eq('department_id', id)
      if (notifErr && !isMissingSchemaError(notifErr)) {
        logger.warn('Warning deleting batch notifications:', notifErr)
      }

      // 7. Scheduled classes & classes for this batch strictly
      const { data: classes } = await supabase
        .from('classes')
        .select('id')
        .eq('faculty_id', id)
      if (classes && classes.length > 0) {
        const classIds = classes.map(c => c.id)
        const { data: scRows } = await supabase
          .from('scheduled_classes')
          .select('id')
          .in('class_id', classIds)
        const scIds = (scRows || []).map(sc => sc.id)
        await supabase.from('attendance').delete().in('class_id', classIds)
        if (scIds.length > 0) {
          await supabase.from('attendance').delete().in('scheduled_class_id', scIds)
        }
        await supabase.from('class_completion').delete().in('class_id', classIds)
        await supabase.from('class_topics').delete().in('class_id', classIds)
        await supabase.from('scheduled_classes').delete().in('class_id', classIds)
        const { data: exSubj } = await supabase
          .from('exam_subjects')
          .select('id')
          .in('class_id', classIds)
        if (exSubj && exSubj.length > 0) {
          const exSubjIds = exSubj.map(e => e.id)
          await supabase.from('exam_marks').delete().in('exam_subject_id', exSubjIds)
          await supabase.from('exam_subjects').delete().in('id', exSubjIds)
        }
        await supabase.from('classes').delete().in('id', classIds)
      }

      // Delete any remaining scheduled_classes directly tagged with faculty_id = id
      const { data: remSc } = await supabase
        .from('scheduled_classes')
        .select('id')
        .eq('faculty_id', id)
      if (remSc && remSc.length > 0) {
        const remScIds = remSc.map(s => s.id)
        await supabase.from('attendance').delete().in('scheduled_class_id', remScIds)
        await supabase.from('scheduled_classes').delete().in('id', remScIds)
      }

      // 8. Peer tutors for this batch strictly
      const { data: peerTutors } = await supabase
        .from('peer_tutors')
        .select('id')
        .eq('faculty_id', id)
      if (peerTutors && peerTutors.length > 0) {
        const tutorIds = peerTutors.map(pt => pt.id)
        await supabase.from('additional_class_attendance').delete().in('peer_tutor_id', tutorIds)
        await supabase.from('additional_classes').delete().in('peer_tutor_id', tutorIds)
        await supabase.from('peer_tutor_renumerations').delete().in('peer_tutor_id', tutorIds)
        await supabase.from('exam_marks').delete().in('peer_tutor_id', tutorIds)
        await supabase.from('exam_peer_tutor_summary').delete().in('peer_tutor_id', tutorIds)
        await supabase.from('attendance').delete().in('peer_tutor_id', tutorIds)
        await supabase.from('class_completion').delete().in('peer_tutor_id', tutorIds)
        await supabase.from('class_topics').delete().in('peer_tutor_id', tutorIds)
        await supabase
          .from('peer_students')
          .update({ assigned_peer_tutor_id: null })
          .in('assigned_peer_tutor_id', tutorIds)
        await supabase.from('peer_tutors').delete().in('id', tutorIds)
      }

      // 9. Peer students for this batch strictly
      const { data: students } = await supabase
        .from('peer_students')
        .select('id')
        .eq('faculty_id', id)
      if (students && students.length > 0) {
        const studentIds = students.map(st => st.id)
        await supabase.from('attendance').delete().in('student_id', studentIds)
        await supabase.from('additional_class_attendance').delete().in('student_id', studentIds)
        await supabase.from('exam_marks').delete().in('student_id', studentIds)
        const { data: stResponses } = await supabase
          .from('feedback_responses')
          .select('id')
          .in('student_id', studentIds)
        if (stResponses && stResponses.length > 0) {
          const stRespIds = stResponses.map(r => r.id)
          await supabase.from('feedback_answers').delete().in('feedback_response_id', stRespIds)
          await supabase.from('feedback_responses').delete().in('id', stRespIds)
        }
        await supabase.from('peer_students').delete().in('id', studentIds)
      }

      // 10. Finally, delete the batch row itself
      const { error } = await supabase
        .from('departments')
        .delete()
        .eq('id', id)

      if (error) {
        logger.error('Error deleting batch:', error)
        return false
      }

      // Keep ClassService reference clean if unused otherwise
      void ClassService

      logger.info('Batch and all associated data deleted successfully')
      return true
    } catch (error) {
      logger.error('Error deleting batch:', error)
      return false
    }
  }

  /**
   * Get all unique years from peer_students table, optionally scoped to a batch
   */
  static async getYears(facultyId?: string): Promise<{ id: string; name: string }[]> {
    try {
      const supabase = createClient()
      let query = supabase
        .from('peer_students')
        .select('year')
        .eq('peer_tutor', false)

      if (isValidUUID(facultyId)) {
        query = query.eq('faculty_id', facultyId)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error fetching years:', error)
        return []
      }

      const uniqueYears = [...new Set((data || []).map(item => item.year))]
        .filter(Boolean)
        .map(year => ({ id: year, name: year }))
        .sort((a, b) => a.name.localeCompare(b.name))

      return uniqueYears
    } catch (error) {
      logger.error('Error fetching years:', error)
      return []
    }
  }

  /**
   * Get all unique sections from peer_students table, optionally scoped to a batch
   */
  static async getSections(facultyId?: string): Promise<{ id: string; name: string }[]> {
    try {
      const supabase = createClient()
      let query = supabase
        .from('peer_students')
        .select('section')
        .eq('peer_tutor', false)

      if (isValidUUID(facultyId)) {
        query = query.eq('faculty_id', facultyId)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error fetching sections:', error)
        return []
      }

      const uniqueSections = [...new Set((data || []).map(item => item.section))]
        .filter(Boolean)
        .map(section => ({ id: section, name: section }))
        .sort((a, b) => a.name.localeCompare(b.name))

      return uniqueSections
    } catch (error) {
      logger.error('Error fetching sections:', error)
      return []
    }
  }
}
