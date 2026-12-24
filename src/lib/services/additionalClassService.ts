import { createClient } from '@/lib/supabase/client'
import { logger } from '@/lib/logger'
import { AttendanceRecord } from './attendanceService'
import { buildDepartmentFilter, isMissingSchemaError, isValidUUID } from '@/lib/utils/departmentFilter'

export interface AdditionalClass {
  id: string
  peer_tutor_id: string
  subject_name: string
  topic: string
  class_date: string
  year?: string
  created_at: string
  updated_at: string
  start_time?: string | null
  end_time?: string | null
  link?: string | null
}

export interface AdditionalClassAttendanceRecord {
  id: string
  additional_class_id: string
  student_id: string
  peer_tutor_id: string
  status: 'present' | 'absent'
  student_name: string
  student_email?: string
  created_at: string
  updated_at: string
}

export interface AdditionalClassWithAttendance extends AdditionalClass {
  attendance_records: AdditionalClassAttendanceRecord[]
}

export class AdditionalClassService {
  /**
   * Get available subjects for a peer tutor
   */
  static async getAvailableSubjectsForpeertutors(peertutorsId: string): Promise<string[]> {
    try {
      const supabase = createClient()
      
      // Get peer tutor info including batch UUID (faculty_id)
      const { data: peertutors, error: tutorError } = await supabase
        .from('peer_tutors')
        .select('faculty_id, dept, year, section')
        .eq('id', peertutorsId)
        .maybeSingle()

      if (tutorError || !peertutors) {
        logger.error('Error getting peer tutor info:', tutorError)
        return []
      }

      // Get all subjects strictly for this peer tutor's batch, year, and section
      let classesQuery = supabase
        .from('classes')
        .select('subject_name')
        .eq('year', peertutors.year)
        .eq('section', peertutors.section)

      const filter = buildDepartmentFilter(peertutors.dept, peertutors.faculty_id)
      if (filter) {
        classesQuery = classesQuery.or(filter)
      } else {
        classesQuery = classesQuery.eq('dept', peertutors.dept)
      }

      const { data: classes, error: classesError } = await classesQuery

      if (classesError) {
        logger.error('Error getting classes:', classesError)
        return []
      }

      // Extract unique subject names
      const subjects = [...new Set(classes.map(cls => cls.subject_name))]
      return subjects
    } catch (error) {
      logger.error('Error in getAvailableSubjectsForpeertutors:', error)
      return []
    }
  }

  /**
   * Create a new additional class
   */
  static async createAdditionalClass(
    peertutorsId: string,
    subjectName: string,
    topic: string,
    classDate: string,
    attendanceRecords: AttendanceRecord[],
    startTime?: string,
    endTime?: string,
    link?: string
  ): Promise<AdditionalClass | null> {
    try {
      const supabase = createClient()
      
      // Resolve tutor metadata for batch isolation
      const { data: tutorMeta } = await supabase
        .from('peer_tutors')
        .select('faculty_id, dept')
        .eq('id', peertutorsId)
        .maybeSingle()

      const normalizedStartTime = startTime?.trim() || null
      const normalizedEndTime = endTime?.trim() || null
      const normalizedLink = createLink(link?.trim() || '') || null

      const basePayload = {
        peer_tutor_id: peertutorsId,
        subject_name: subjectName.trim(),
        topic: topic.trim(),
        class_date: classDate,
        start_time: normalizedStartTime,
        end_time: normalizedEndTime,
        link: normalizedLink
      }

      const extendedPayload = tutorMeta ? {
        ...basePayload,
        ...(tutorMeta.faculty_id ? { faculty_id: tutorMeta.faculty_id } : {}),
        ...(tutorMeta.dept ? { dept: tutorMeta.dept } : {}),
      } : basePayload

      // First, create the additional class record (gracefully fall back if migration columns aren't added yet)
      let { data: additionalClass, error: classError } = await supabase
        .from('additional_classes')
        .insert([extendedPayload])
        .select()
        .single()

      if (classError && isMissingSchemaError(classError)) {
        const retry = await supabase
          .from('additional_classes')
          .insert([basePayload])
          .select()
          .single()
        additionalClass = retry.data
        classError = retry.error
      }

      if (classError) {
        logger.error('Error creating additional class:', classError)
        return null
      }

      // Then, create attendance records in the separate additional_class_attendance table
      

      if (attendanceRecords.length > 0) {
        const attendanceData = attendanceRecords.map(record => ({
          additional_class_id: additionalClass.id,
          student_id: record.student_id,
          peer_tutor_id: peertutorsId,
          status: record.status
        }))

        // logger.info('Attendance data to insert:', attendanceData)

        const { error: attendanceError } = await supabase
          .from('additional_class_attendance')
          .insert(attendanceData)

        if (attendanceError) {
          logger.error('Error creating attendance records for additional class:', attendanceError)
          // Note: We don't rollback the additional class creation here
          // In a production app, you might want to implement proper transaction handling
        } else {
          // logger.info('Successfully created attendance records for additional class:', additionalClass.id)
        }
      } else {
        // logger.info('No attendance records to create for additional class:', additionalClass.id)
      }

      return additionalClass
    } catch (error) {
      logger.error('Error in createAdditionalClass:', error)
      return null
    }
  }

  /**
   * Get all additional classes for a peer tutor
   */
  static async getAdditionalClassesBypeertutors(peertutorsId: string, deptName?: string, facultyId?: string): Promise<AdditionalClassWithAttendance[]> {
    try {
      const supabase = createClient()

      let resolvedFacultyId = isValidUUID(facultyId) ? facultyId.trim() : undefined
      if (!resolvedFacultyId) {
        const { data: tutorRow } = await supabase
          .from('peer_tutors')
          .select('faculty_id')
          .eq('id', peertutorsId)
          .maybeSingle()
        if (isValidUUID(tutorRow?.faculty_id)) {
          resolvedFacultyId = tutorRow.faculty_id
        }
      }

      let additionalClasses: AdditionalClass[] | null = null
      let classesError: { code?: string; message?: string } | null = null

      if (resolvedFacultyId) {
        // Strictly filter additional_classes by its own batch UUID (faculty_id)
        const res = await supabase
          .from('additional_classes')
          .select('*')
          .eq('peer_tutor_id', peertutorsId)
          .eq('faculty_id', resolvedFacultyId)
          .order('class_date', { ascending: false })

        if (!res.error) {
          additionalClasses = res.data as AdditionalClass[]
        } else if (!isMissingSchemaError(res.error)) {
          classesError = res.error
        }
      }

      if (additionalClasses === null && !classesError) {
        let query = supabase
          .from('additional_classes')
          .select(`
            *,
            peer_tutors!inner(dept, faculty_id)
          `)
          .eq('peer_tutor_id', peertutorsId)

        const filter = buildDepartmentFilter(deptName, resolvedFacultyId)
        if (filter) {
          query = query.or(filter, { referencedTable: 'peer_tutors' })
        }

        const fallbackRes = await query.order('class_date', { ascending: false })
        additionalClasses = (fallbackRes.data as AdditionalClass[]) || []
        classesError = fallbackRes.error
      }

      if (classesError) {
        logger.error('Error getting additional classes:', classesError)
        return []
      }

      // Batch-fetch all attendance records in a single query (eliminates N+1)
      const classIds = (additionalClasses || []).map(c => c.id)
      const attendanceByClass = new Map<string, AdditionalClassAttendanceRecord[]>()

      if (classIds.length > 0) {
        const { data: rawAttendance, error: attError } = await supabase
          .from('additional_class_attendance')
          .select(`
            *,
            student:peer_students!fk_additional_class_attendance_student(
              id,
              name,
              email
            )
          `)
          .in('additional_class_id', classIds)

        if (attError) {
          logger.error('Error batch-fetching attendance for additional classes:', attError)
        } else {
          for (const record of (rawAttendance || [])) {
            if (!record.student) continue
            const mapped: AdditionalClassAttendanceRecord = {
              id: record.id,
              additional_class_id: record.additional_class_id,
              student_id: record.student_id,
              peer_tutor_id: record.peer_tutor_id,
              status: record.status,
              student_name: record.student?.name || 'Unknown',
              student_email: record.student?.email || '',
              created_at: record.created_at,
              updated_at: record.updated_at
            }
            const list = attendanceByClass.get(record.additional_class_id) || []
            list.push(mapped)
            attendanceByClass.set(record.additional_class_id, list)
          }
        }
      }

      const classesWithAttendance = (additionalClasses || []).map(classItem => ({
        ...classItem,
        attendance_records: attendanceByClass.get(classItem.id) || []
      }))

      return classesWithAttendance
    } catch (error) {
      logger.error('Error in getAdditionalClassesBypeertutors:', error)
      return []
    }
  }

  /**
   * Get attendance records for a specific additional class
   */
  static async getAttendanceForAdditionalClass(additionalClassId: string): Promise<AdditionalClassAttendanceRecord[]> {
    try {
      const supabase = createClient()
      
      // logger.info('Fetching attendance for additional class:', additionalClassId)
      
      const { data: attendanceRecords, error } = await supabase
        .from('additional_class_attendance')
        .select(`
          *,
          student:peer_students!fk_additional_class_attendance_student(
            id,
            name,
            email
          )
        `)
        .eq('additional_class_id', additionalClassId)

      if (error) {
        logger.error('Error getting attendance for additional class:', error)
        return []
      }

      // logger.info('Raw attendance records from DB:', attendanceRecords)

      const mappedRecords = (attendanceRecords || [])
        .filter(record => record.student) // Filter out records where student join failed
        .map(record => ({
          id: record.id,
          additional_class_id: record.additional_class_id,
          student_id: record.student_id,
          peer_tutor_id: record.peer_tutor_id,
          status: record.status,
          student_name: record.student?.name || 'Unknown',
          student_email: record.student?.email || '',
          created_at: record.created_at,
          updated_at: record.updated_at
        }))

      // logger.info('Mapped attendance records:', mappedRecords)
      return mappedRecords
    } catch (error) {
      logger.error('Error in getAttendanceForAdditionalClass:', error)
      return []
    }
  }

  /**
   * Update attendance for an additional class
   */
  static async updateAttendanceForAdditionalClass(
    additionalClassId: string,
    peertutorsId: string,
    attendanceRecords: AttendanceRecord[]
  ): Promise<boolean> {
    try {
      const supabase = createClient()
      
      // Delete existing attendance records for this additional class
      const { error: deleteError } = await supabase
        .from('additional_class_attendance')
        .delete()
        .eq('additional_class_id', additionalClassId)

      if (deleteError) {
        logger.error('Error deleting existing attendance records:', deleteError)
        return false
      }

      // Insert new attendance records
      if (attendanceRecords.length > 0) {
        const attendanceData = attendanceRecords.map(record => ({
          additional_class_id: additionalClassId,
          student_id: record.student_id,
          peer_tutor_id: peertutorsId,
          status: record.status
        }))

        const { error: insertError } = await supabase
          .from('additional_class_attendance')
          .insert(attendanceData)

        if (insertError) {
          logger.error('Error inserting new attendance records:', insertError)
          return false
        }
      }

      return true
    } catch (error) {
      logger.error('Error in updateAttendanceForAdditionalClass:', error)
      return false
    }
  }

  /**
   * Delete an additional class
   */
  static async deleteAdditionalClass(additionalClassId: string): Promise<boolean> {
    try {
      const supabase = createClient()
      
      // Delete attendance records first (due to foreign key constraints)
      const { error: attendanceError } = await supabase
        .from('additional_class_attendance')
        .delete()
        .eq('additional_class_id', additionalClassId)

      if (attendanceError) {
        logger.error('Error deleting attendance records:', attendanceError)
        return false
      }

      // Delete the additional class
      const { error: classError } = await supabase
        .from('additional_classes')
        .delete()
        .eq('id', additionalClassId)

      if (classError) {
        logger.error('Error deleting additional class:', classError)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in deleteAdditionalClass:', error)
      return false
    }
  }

  /**
   * Get all additional classes for a department
   */
  static async getAllAdditionalClassesForDepartment(dept: string, facultyId?: string): Promise<AdditionalClass[]> {
    try {
      const supabase = createClient()
      
      if (isValidUUID(facultyId)) {
        const directRes = await supabase
          .from('additional_classes')
          .select('*')
          .eq('faculty_id', facultyId.trim())
          .order('class_date', { ascending: false })

        if (!directRes.error) {
          return (directRes.data as AdditionalClass[]) || []
        }
        if (!isMissingSchemaError(directRes.error)) {
          logger.error('Error getting all additional classes for department:', directRes.error)
          return []
        }
      }

      // Fallback join when faculty_id UUID is absent or column missing
      let query = supabase
        .from('additional_classes')
        .select(`
          *,
          peer_tutors!inner(dept, year, section, faculty_id)
        `)

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter, { referencedTable: 'peer_tutors' })
      }

      const { data, error } = await query.order('class_date', { ascending: false })

      if (error) {
        logger.error('Error getting all additional classes for department:', error)
        return []
      }

      return data as AdditionalClass[] || []
    } catch (error) {
      logger.error('Error in getAllAdditionalClassesForDepartment:', error)
      return []
    }
  }
  /**
   * Update details for an additional class
   */
  static async updateAdditionalClassDetails(
    additionalClassId: string,
    data: {
      subject_name?: string,
      topic?: string,
      class_date?: string,
      start_time?: string,
      end_time?: string,
      link?: string
    }
  ): Promise<boolean> {
    try {
      const supabase = createClient()
      
      const updateData: Record<string, unknown> = {
        updated_at: new Date().toISOString()
      }

      if (data.subject_name !== undefined) updateData.subject_name = data.subject_name.trim()
      if (data.topic !== undefined) updateData.topic = data.topic.trim()
      if (data.class_date !== undefined) updateData.class_date = data.class_date
      
      // Handle optional fields: convert empty strings to null for PostgreSQL time columns
      if (data.start_time !== undefined) updateData.start_time = data.start_time.trim() || null
      if (data.end_time !== undefined) updateData.end_time = data.end_time.trim() || null
      if (data.link !== undefined) updateData.link = createLink(data.link.trim()) || null


      const { error } = await supabase
        .from('additional_classes')
        .update(updateData)
        .eq('id', additionalClassId)

      if (error) {
        logger.error('Error updating additional class details:', JSON.stringify(error, null, 2))
        return false
      }
      

      return true
    } catch (error) {
      logger.error('Error in updateAdditionalClassDetails:', error)
      return false
    }
  }

  /**
   * Get count of additional classes attended by a specific student
   */
  static async getStudentAdditionalClassesCount(studentId: string, deptName?: string, facultyId?: string): Promise<number> {
    try {
      const supabase = createClient()
      
      if (isValidUUID(facultyId)) {
        const directRes = await supabase
          .from('additional_class_attendance')
          .select(`
            id,
            additional_classes!inner ( faculty_id )
          `)
          .eq('student_id', studentId)
          .eq('status', 'present')
          .eq('additional_classes.faculty_id', facultyId.trim())

        if (!directRes.error) {
          return directRes.data?.length || 0
        }
        if (!isMissingSchemaError(directRes.error)) {
          logger.error('Error getting student additional classes count:', directRes.error)
          return 0
        }
      }

      let query = supabase
        .from('additional_class_attendance')
        .select(`
          id,
          additional_classes!inner (
            peer_tutors!inner ( dept, faculty_id )
          )
        `)
        .eq('student_id', studentId)
        .eq('status', 'present')

      const filter = buildDepartmentFilter(deptName, facultyId)
      if (filter) {
        query = query.or(filter, { referencedTable: 'additional_classes.peer_tutors' })
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting student additional classes count:', error)
        return 0
      }

      return data?.length || 0
    } catch (error) {
      logger.error('Error in getStudentAdditionalClassesCount:', error)
      return 0
    }
  }
}

function createLink(link: string): string {
  if (!link) return ''
  if (!link.startsWith('http')) {
    return `https://${link}`
  }
  return link
}
