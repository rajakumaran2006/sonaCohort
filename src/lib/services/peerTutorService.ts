import { createClient } from '@/lib/supabase/client'
import { logger } from '@/lib/logger'
import { MicrosoftGraphService, MicrosoftConnectRequiredError } from '../auth/microsoftGraph'
import { MicrosoftUser } from '@/lib/types'
import { getEmailVariants } from '@/lib/utils/emailUtils'
import { buildDepartmentFilter, isValidUUID, normalizeYearValue, normalizeSectionValue } from '@/lib/utils/departmentFilter'
import { buildEmailIlikeOrFilter } from '@/lib/utils/emailUtils'

export interface peertutors {
  id: string
  name: string
  email: string
  faculty_id: string
  dept: string
  year: string
  section: string
  created_at: string
  assigned_by: string
}

export interface peertutorsAssignment {
  name: string
  email: string | null
  faculty_id: string
  dept: string
  year: string
  section: string
  assigned_by: string
  is_manual_entry?: boolean
}

export class peertutorservice {
  /**
   * Create a peer tutor from Microsoft Graph user data
   */
  static async createFromMicrosoftUser(
    microsoftUser: MicrosoftUser,
    facultyId: string,
    dept: string,
    year: string,
    section: string
  ): Promise<peertutors | null> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('peer_tutors')
        .insert({
          name: microsoftUser.displayName,
          email: microsoftUser.mail || microsoftUser.userPrincipalName,
          faculty_id: facultyId,
          dept,
          year,
          section,
          assigned_by: facultyId
        })
        .select()
        .single()

      if (error) {
        logger.error('Error creating peer tutor from Microsoft user:', {
          message: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint,
          fullError: JSON.stringify(error, null, 2)
        })
        return null
      }

      // After successfully creating the peer tutor, assign them to future scheduled classes
      // Pass the peer tutor ID and creation date to correctly filter classes
      const assignmentResult = await this.assignNewTutorToFutureClasses(
        dept,
        year,
        section,
        data.id,
        data.created_at,
        facultyId
      )

      if (!assignmentResult) {
        logger.warn('Failed to assign new peer tutor to future classes, but peer tutor was created successfully. The peer tutor will not be automatically assigned to future scheduled classes and will need to be manually assigned.')
      }

      return data as peertutors
    } catch (error) {
      logger.error('Error in createFromMicrosoftUser:', error)
      return null
    }
  }

  /**
   * Get all peer tutors for a specific department, year, and section
   */
  static async getpeerTutorBySection(dept: string, year: string, section: string, facultyId?: string): Promise<peertutors[]> {
    try {
      const supabase = createClient()

      let cleanDept = (dept || '').trim()
      try {
        cleanDept = decodeURIComponent(cleanDept)
      } catch {
        // ignore
      }

      // Preserve UUID BEFORE overwriting cleanDept with the resolved name!
      const isUUID = isValidUUID(cleanDept)
      const resolvedFacultyId = isValidUUID(facultyId) ? facultyId.trim() : (isUUID ? cleanDept : undefined)

      if (isUUID) {
        const { data: deptRow } = await supabase
          .from('departments')
          .select('name')
          .eq('id', cleanDept)
          .maybeSingle()
        if (deptRow?.name) {
          cleanDept = deptRow.name
        }
      }

      // Sanitize inputs to canonical DB format ("2nd Year" -> "2", "Section A" -> "A")
      const cleanYear = normalizeYearValue(year)
      const cleanSection = normalizeSectionValue(section)

      let query = supabase
        .from('peer_tutors')
        .select('*')

      const deptFilter = buildDepartmentFilter(isUUID ? undefined : cleanDept, resolvedFacultyId)
      if (deptFilter) {
        query = query.or(deptFilter)
      }
      if (cleanYear) {
        query = query.eq('year', cleanYear)
      }
      if (cleanSection) {
        query = query.eq('section', cleanSection)
      }

      const { data, error } = await query.order('name')

      if (error) {
        logger.error('Error getting peer tutors by section:', error)
        return []
      }

      return data as peertutors[] || []
    } catch (error) {
      logger.error('Error in getpeerTutorBySection:', error)
      return []
    }
  }

  /**
   * Get all peer tutors across all departments
   */
  static async getAllpeerTutor(facultyId?: string): Promise<peertutors[]> {
    try {
      const supabase = createClient()

      let query = supabase
        .from('peer_tutors')
        .select('*')
        .order('dept, year, section, name')

      if (facultyId) {
        query = query.eq('faculty_id', facultyId)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting all peer tutors:', error)
        return []
      }

      return data as peertutors[] || []
    } catch (error) {
      logger.error('Error in getAllpeerTutor:', error)
      return []
    }
  }

  /**
   * Get all peer tutors for a specific department
   */
  static async getpeerTutorByDepartment(dept: string, facultyId?: string): Promise<peertutors[]> {
    try {
      const supabase = createClient()

      let query = supabase.from('peer_tutors').select('*')
      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data, error } = await query.order('year, section, name')

      if (error) {
        logger.error('Error getting peer tutors by department:', error)
        return []
      }

      return data as peertutors[] || []
    } catch (error) {
      logger.error('Error in getpeerTutorByDepartment:', error)
      return []
    }
  }

  /**
   * Get peer tutors by years (array of years)
   */
  static async getpeerTutorByYears(years: string[], dept?: string, facultyId?: string): Promise<peertutors[]> {
    try {
      const supabase = createClient()

      let query = supabase
        .from('peer_tutors')
        .select('*')
        .in('year', years)

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data, error } = await query.order('year, section, name')

      if (error) {
        logger.error('Error getting peer tutors by years:', error)
        return []
      }

      return data as peertutors[] || []
    } catch (error) {
      logger.error('Error in getpeerTutorByYears:', error)
      return []
    }
  }

  /**
   * Check if a student is already a peer tutor (optionally scoped to a specific batch)
   */
  static async isAlreadypeertutors(email: string, facultyId?: string): Promise<boolean> {
    try {
      const supabase = createClient()
      const cleanEmail = (email || '').trim().toLowerCase()
      if (!cleanEmail) return false
      const orFilter = buildEmailIlikeOrFilter('email', cleanEmail)

      let query = supabase
        .from('peer_tutors')
        .select('id')
        .or(orFilter)

      if (isValidUUID(facultyId)) {
        query = query.eq('faculty_id', facultyId)
      }

      const { data, error } = await query.limit(1)

      if (error) {
        logger.error('Error checking if student is peer tutor:', error)
        return false
      }

      return !!(data && data.length > 0)
    } catch (error) {
      logger.error('Error in isAlreadypeertutors:', error)
      return false
    }
  }

  /**
   * Get peer tutor by email with full details
   */
  static async getPeerTutorByEmail(email: string, deptName?: string, facultyId?: string): Promise<peertutors | null> {
    try {
      const supabase = createClient()
      const variants = getEmailVariants(email)

      let query = supabase
        .from('peer_tutors')
        .select('*')
        .in('email', variants)

      const filter = buildDepartmentFilter(deptName, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data, error } = await query.limit(1)

      if (error) {
        logger.error('Error getting peer tutor by email:', error)
        return null
      }

      return (data && data.length > 0) ? (data[0] as peertutors) : null
    } catch (error) {
      logger.error('Error in getPeerTutorByEmail:', error)
      return null
    }
  }

  /**
   * Assign a new peer tutor
   */
  static async assignpeertutors(assignment: peertutorsAssignment): Promise<{ success: boolean; error?: string; data?: { id: string } }> {
    try {
      const supabase = createClient()

      // Only perform email checks within the same department if email is provided
      if (assignment.email) {
        const existingPeerTutor = await this.getPeerTutorByEmail(assignment.email, assignment.dept, assignment.faculty_id)
        
        if (existingPeerTutor) {
          // Check if it's in the SAME section trying to add to
          if (existingPeerTutor.year === assignment.year && 
              existingPeerTutor.section === assignment.section) {
            return { 
              success: false, 
              error: `${assignment.name} is already a peer tutor in ${assignment.dept} Year ${assignment.year} Section ${assignment.section}` 
            }
          } else {
            // Exists in a DIFFERENT section of the same department
            return { 
              success: false, 
              error: `${assignment.name} already exists as peer tutor in ${existingPeerTutor.dept} Year ${existingPeerTutor.year} Section ${existingPeerTutor.section}` 
            }
          }
        }

        // Also check if this email is already a student in THIS batch
        let studentQuery = supabase
          .from('peer_students')
          .select('id, name, dept, year, section, faculty_id')
          .eq('email', assignment.email)

        const stFilter = buildDepartmentFilter(assignment.dept, assignment.faculty_id)
        if (stFilter) {
          studentQuery = studentQuery.or(stFilter)
        }

        const { data: existingStudent, error: studentCheckError } = await studentQuery.limit(1).maybeSingle()

        if (studentCheckError) {
          logger.error('Error checking for existing student:', studentCheckError)
        }

        if (existingStudent) {
          return { 
            success: false, 
            error: `${assignment.name} already exists as student in ${existingStudent.dept} Year ${existingStudent.year} Section ${existingStudent.section}` 
          }
        }
      }

      // Insert the new peer tutor
      const { data: insertedData, error: insertError } = await supabase
        .from('peer_tutors')
        .insert([{
          name: assignment.name,
          email: assignment.email,
          faculty_id: assignment.faculty_id,
          dept: assignment.dept,
          year: assignment.year,
          section: assignment.section,
          assigned_by: assignment.assigned_by,
          is_manual_entry: assignment.is_manual_entry
        }])
        .select('id, created_at')
        .single()

      if (insertError) {
        logger.error('Error inserting peer tutor:', {
          error: insertError,
          message: insertError.message,
          code: insertError.code,
          details: insertError.details,
          hint: insertError.hint,
          assignment
        })
        
        // Check for specific error codes
        if (insertError.code === '23505') {
          return { success: false, error: 'This user is already a peer tutor in this section' }
        }
        
        return { success: false, error: `Failed to add peer tutor: ${insertError.message}` }
      }

      if (!insertedData) {
        logger.error('No data returned after insert:', { assignment })
        return { success: false, error: 'Failed to create peer tutor record' }
      }

      logger.info('Successfully created peer tutor:', {
        id: insertedData.id,
        name: assignment.name,
        email: assignment.email,
        dept: assignment.dept,
        year: assignment.year,
        section: assignment.section
      })

      // After successfully creating the peer tutor, assign them to future scheduled classes
      // Pass the peer tutor ID, creation date, and faculty_id to correctly filter classes
      const assignmentResult = await this.assignNewTutorToFutureClasses(
        assignment.dept,
        assignment.year,
        assignment.section,
        insertedData.id,
        insertedData.created_at,
        assignment.faculty_id
      )

      if (!assignmentResult) {
        logger.warn('Failed to assign new peer tutor to future classes, but peer tutor was created successfully. The peer tutor will not be automatically assigned to future scheduled classes and will need to be manually assigned.')
      }

      return { success: true, data: { id: insertedData.id } }
    } catch (error) {
      logger.error('Unexpected error in assignpeertutors:', {
        error,
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
        assignment
      })
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'An unexpected error occurred' 
      }
    }
  }

  /**
   * Remove a peer tutor and unassign related students (students and their attendance remain intact)
   */
  static async removepeertutors(id: string,
    _forceDelete: boolean = false): Promise<{ success: boolean; message: string }> {
    try {
      const supabase = createClient()

      const deletedRecords: string[] = []

      // 1. Unassign students (set assigned_peer_tutor_id to null) - keep student data intact
      const { data: assignedStudents, error: checkError } = await supabase
        .from('peer_students')
        .select('id, name')
        .eq('assigned_peer_tutor_id', id)

      if (checkError) {
        logger.error('Error checking assigned students:', checkError)
        return { success: false, message: 'Failed to check assigned students' }
      }

      if (assignedStudents && assignedStudents.length > 0) {
        const { error: unassignError } = await supabase
          .from('peer_students')
          .update({ assigned_peer_tutor_id: null })
          .eq('assigned_peer_tutor_id', id)

        if (unassignError) {
          logger.error('Error unassigning students:', unassignError)
          return {
            success: false,
            message: `Failed to unassign students: ${unassignError.message || 'Unknown error'}`
          }
        }
        deletedRecords.push(`${assignedStudents.length} students unassigned`)
      }

      // 2. Delete attendance records (must be before scheduled_classes due to FK)
      const { data: attendanceData, error: attendanceError } = await supabase
        .from('attendance')
        .delete()
        .eq('peer_tutor_id', id)
        .select()

      if (attendanceError) {
        logger.error('Error deleting attendance records:', attendanceError)
        return { success: false, message: `Failed to delete attendance records: ${attendanceError.message}` }
      } else if (attendanceData && attendanceData.length > 0) {
        deletedRecords.push(`${attendanceData.length} attendance records`)
      }

      // 3. Delete additional class attendance records (must be before additional_classes due to FK)
      const { data: addlAttendanceData, error: addlAttendanceError } = await supabase
        .from('additional_class_attendance')
        .delete()
        .eq('peer_tutor_id', id)
        .select()

      if (addlAttendanceError) {
        logger.error('Error deleting additional class attendance:', addlAttendanceError)
        return { success: false, message: `Failed to delete additional class attendance: ${addlAttendanceError.message}` }
      } else if (addlAttendanceData && addlAttendanceData.length > 0) {
        deletedRecords.push(`${addlAttendanceData.length} additional class attendance records`)
      }

      // 4. Delete scheduled classes
      const { data: scheduledClassesData, error: scheduledClassesError } = await supabase
        .from('scheduled_classes')
        .delete()
        .eq('peer_tutor_id', id)
        .select()

      if (scheduledClassesError) {
        logger.error('Error deleting scheduled classes:', scheduledClassesError)
        return { success: false, message: `Failed to delete scheduled classes: ${scheduledClassesError.message}` }
      } else if (scheduledClassesData && scheduledClassesData.length > 0) {
        deletedRecords.push(`${scheduledClassesData.length} scheduled classes`)
      }

      // 5. Delete additional classes
      const { data: additionalClassesData, error: additionalClassesError } = await supabase
        .from('additional_classes')
        .delete()
        .eq('peer_tutor_id', id)
        .select()

      if (additionalClassesError) {
        logger.error('Error deleting additional classes:', additionalClassesError)
        return { success: false, message: `Failed to delete additional classes: ${additionalClassesError.message}` }
      } else if (additionalClassesData && additionalClassesData.length > 0) {
        deletedRecords.push(`${additionalClassesData.length} additional classes`)
      }

      // 6. Delete exam marks
      const { data: examMarksData, error: examMarksError } = await supabase
        .from('exam_marks')
        .delete()
        .eq('peer_tutor_id', id)
        .select()

      if (examMarksError) {
        logger.error('Error deleting exam marks:', examMarksError)
        return { success: false, message: `Failed to delete exam marks: ${examMarksError.message}` }
      } else if (examMarksData && examMarksData.length > 0) {
        deletedRecords.push(`${examMarksData.length} exam marks`)
      }

      // 7. Delete exam peer tutor summary records
      const { data: examSummaryData, error: examSummaryError } = await supabase
        .from('exam_peer_tutor_summary')
        .delete()
        .eq('peer_tutor_id', id)
        .select()

      if (examSummaryError) {
        logger.error('Error deleting exam peer tutor summary:', examSummaryError)
        return { success: false, message: `Failed to delete exam summary: ${examSummaryError.message}` }
      } else if (examSummaryData && examSummaryData.length > 0) {
        deletedRecords.push(`${examSummaryData.length} exam summary records`)
      }

      // 8. Nullify exam_subjects.created_by (preserve exam structure, just unlink tutor)
      const { error: examSubjectsError } = await supabase
        .from('exam_subjects')
        .update({ created_by: null })
        .eq('created_by', id)

      if (examSubjectsError) {
        logger.error('Error unlinking exam subjects:', examSubjectsError)
        return { success: false, message: `Failed to unlink exam subjects: ${examSubjectsError.message}` }
      }

      // 9. Delete class completion records
      const { data: classCompletionData, error: classCompletionError } = await supabase
        .from('class_completion')
        .delete()
        .eq('peer_tutor_id', id)
        .select()

      if (classCompletionError) {
        logger.error('Error deleting class completion records:', classCompletionError)
        return { success: false, message: `Failed to delete class completion records: ${classCompletionError.message}` }
      } else if (classCompletionData && classCompletionData.length > 0) {
        deletedRecords.push(`${classCompletionData.length} class completion records`)
      }

      // 10. Delete renumeration records
      const { data: renumerationData, error: renumerationError } = await supabase
        .from('peer_tutor_renumerations')
        .delete()
        .eq('peer_tutor_id', id)
        .select()

      if (renumerationError) {
        logger.error('Error deleting renumeration records:', renumerationError)
        return { success: false, message: `Failed to delete renumeration records: ${renumerationError.message}` }
      } else if (renumerationData && renumerationData.length > 0) {
        deletedRecords.push(`${renumerationData.length} renumeration records`)
      }

      // 11. Finally, delete the peer tutor record
      const { error: deleteError } = await supabase
        .from('peer_tutors')
        .delete()
        .eq('id', id)

      if (deleteError) {
        logger.error('Error removing peer tutor:', deleteError)
        return {
          success: false,
          message: `Failed to delete peer tutor: ${deleteError.message || 'Unknown error'}`
        }
      }

      // Build success message
      let message = 'Peer tutor deleted successfully'
      if (deletedRecords.length > 0) {
        message += `. ${deletedRecords.join(', ')}`
      }

      return { success: true, message }
    } catch (error) {
      logger.error('Error in removepeertutors:', error)
      return {
        success: false,
        message: `An unexpected error occurred: ${error instanceof Error ? error.message : 'Unknown error'}`
      }
    }
  }

  /**
   * Search for students using Microsoft Graph (returns all results, validation happens during assignment)
   */
  static async searchAvailableStudents(query: string): Promise<MicrosoftUser[]> {
    try {
      // Search Microsoft Graph for students - return all results
      // Validation for existing users will happen during the assignment process
      const searchResults = await MicrosoftGraphService.searchUsers(query)
      return searchResults
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        throw error
      }
      logger.error('Error searching available students:', error)
      return []
    }
  }

  /**
   * Get peer tutor statistics
   */
  static async getpeerTutortats(): Promise<{
    total: number
    active: number
    byDepartment: Record<string, number>
    byYear: Record<string, number>
  }> {
    try {
      const allpeerTutor = await this.getAllpeerTutor()

      const stats = {
        total: allpeerTutor.length,
        active: allpeerTutor.length, // Assuming all are active for now
        byDepartment: {} as Record<string, number>,
        byYear: {} as Record<string, number>
      }

      // Count by department
      allpeerTutor.forEach(pt => {
        stats.byDepartment[pt.dept] = (stats.byDepartment[pt.dept] || 0) + 1
        stats.byYear[pt.year] = (stats.byYear[pt.year] || 0) + 1
      })

      return stats
    } catch (error) {
      logger.error('Error getting peer tutor stats:', error)
      return { total: 0, active: 0, byDepartment: {}, byYear: {} }
    }
  }

  /**
   * Get peer tutor by ID
   */
  static async getpeertutorsById(id: string): Promise<peertutors | null> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('peer_tutors')
        .select('*')
        .eq('id', id)
        .maybeSingle()

      if (error) {
        logger.error('Error getting peer tutor by ID:', error)
        return null
      }

      return data as peertutors
    } catch (error) {
      logger.error('Error in getpeertutorsById:', error)
      return null
    }
  }

  /**
   * Assign a new peer tutor to future scheduled classes (from tomorrow onwards based on when they were created)
   */
  static async assignNewTutorToFutureClasses(
    dept: string,
    year: string,
    section: string,
    peertutorsId?: string,
    peertutorsCreatedAt?: string,
    facultyId?: string
  ): Promise<boolean> {
    try {
      const supabase = createClient()

      let newpeertutors: { id: string; created_at?: string } | null = null

      // If peer tutor ID and created_at are provided, use them; otherwise fetch the newest one
      if (peertutorsId && peertutorsCreatedAt) {
        newpeertutors = { id: peertutorsId }
      } else {
        // Get the newly created peer tutor
        let tutorQuery = supabase
          .from('peer_tutors')
          .select('id, created_at')
          .eq('year', year)
          .eq('section', section)

        const filter = buildDepartmentFilter(dept, facultyId)
        if (filter) {
          tutorQuery = tutorQuery.or(filter)
        }

        const { data: fetchedpeertutors, error: tutorError } = await tutorQuery
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        if (tutorError || !fetchedpeertutors) {
          logger.error('Error getting new peer tutor:', tutorError)
          return false
        }

        newpeertutors = fetchedpeertutors
      }

      // Calculate allocateFromDate (today)
      // When a new peer tutor is added, allocate classes starting from TODAY
      const today = new Date()
      today.setHours(0, 0, 0, 0)

      const allocateFromDate = new Date(today)
      // allocateFromDate.setDate(tomorrow.getDate() + 1) // REMOVED: Start from today
      const allocateFromDateString = allocateFromDate.toISOString().split('T')[0]

      // Get all unique class_id and scheduled_date combinations for future classes
      // from any peer tutor in this section (we want to allocate the new tutor to all future classes)
      let futureQuery = supabase
        .from('scheduled_classes')
        .select(`
          class_id,
          scheduled_date,
          dept,
          year,
          section,
          faculty_id,
          topics
        `)

      const futureFilter = buildDepartmentFilter(dept, facultyId)
      if (futureFilter) {
        futureQuery = futureQuery.or(futureFilter)
      }

      futureQuery = futureQuery
        .eq('year', year)
        .eq('section', section)
        .gte('scheduled_date', allocateFromDateString)

      const { data: futureClasses, error: classesError } = await futureQuery

      if (classesError) {
        logger.error('Error getting future scheduled classes:', classesError)
        return false
      }

      if (!futureClasses || futureClasses.length === 0) {
        // logger.info('No future scheduled classes found for new peer tutor')
        return true // No future classes to assign
      }

      // Get unique class_id and scheduled_date combinations
      // Using Map to ensure uniqueness
      const uniqueClassesMap = new Map<string, {
        class_id: string
        scheduled_date: string
        dept: string
        year: string
        section: string
        faculty_id: string
        topics?: string | null
      }>()

      futureClasses.forEach(classData => {
        const key = `${classData.class_id}-${classData.scheduled_date}`
        if (!uniqueClassesMap.has(key)) {
          uniqueClassesMap.set(key, {
            class_id: classData.class_id,
            scheduled_date: classData.scheduled_date,
            dept: classData.dept,
            year: classData.year,
            section: classData.section,
            faculty_id: classData.faculty_id,
            topics: classData.topics
          })
        }
      })

      const uniqueClasses = Array.from(uniqueClassesMap.values())

      // Check which classes this specific peer tutor doesn't already have (scoped strictly to batch)
      let existingQuery = supabase
        .from('scheduled_classes')
        .select('class_id, scheduled_date')
        .eq('peer_tutor_id', newpeertutors.id)
        .eq('year', year)
        .eq('section', section)
        .gte('scheduled_date', allocateFromDateString)

      const existingFilter = buildDepartmentFilter(dept, facultyId)
      if (existingFilter) {
        existingQuery = existingQuery.or(existingFilter)
      } else {
        existingQuery = existingQuery.eq('dept', dept)
      }

      const { data: existingClasses, error: existingError } = await existingQuery

      if (existingError) {
        logger.error('Error checking existing classes for peer tutor:', existingError)
        return false
      }

      // Create a set of existing class keys for quick lookup
      const existingKeys = new Set(
        (existingClasses || []).map(c => `${c.class_id}-${c.scheduled_date}`)
      )

      // Filter out classes that this peer tutor already has
      const classesToInsert = uniqueClasses.filter(classData => {
        const key = `${classData.class_id}-${classData.scheduled_date}`
        return !existingKeys.has(key)
      })

      if (classesToInsert.length === 0) {
        // logger.info('New peer tutor already has all future scheduled classes')
        return true
      }

      // Multiple peer tutors can now be assigned to the same class-date.
      // Create new scheduled_class records for the new peer tutor.
      // Each peer tutor gets their own record for each class-date combination.

      const recordsToInsert = classesToInsert.map(classData => ({
        class_id: classData.class_id,
        scheduled_date: classData.scheduled_date,
        dept: classData.dept,
        year: classData.year,
        section: classData.section,
        faculty_id: classData.faculty_id,
        peer_tutor_id: newpeertutors.id,
        topics: classData.topics || null
      }))

      // Insert all records in a batch (Supabase allows batch inserts)
      const { error: insertError } = await supabase
        .from('scheduled_classes')
        .insert(recordsToInsert)
        .select()

      if (insertError) {
        // If batch insert fails, try inserting one by one to identify which ones fail
        logger.warn('Batch insert failed, trying individual inserts:', insertError)

        let successCount = 0
        for (const classData of classesToInsert) {
          try {
            const { error: individualError } = await supabase
              .from('scheduled_classes')
              .insert([{
                class_id: classData.class_id,
                scheduled_date: classData.scheduled_date,
                dept: classData.dept,
                year: classData.year,
                section: classData.section,
                faculty_id: classData.faculty_id,
                peer_tutor_id: newpeertutors.id,
                topics: classData.topics || null
              }])

            if (individualError) {
              if (individualError.code === '23505') {
                // Unique constraint violation - this peer tutor already has this class-date
                // This shouldn't happen due to our check above, but handle it gracefully
                // logger.info(`Class ${classData.class_id} on ${classData.scheduled_date} already exists for this peer tutor`)
                successCount++
              } else {
                logger.error(`Failed to insert class ${classData.class_id} on ${classData.scheduled_date}:`, individualError)
              }
            } else {
              successCount++
            }
          } catch (individualException) {
            logger.error(`Exception inserting class ${classData.class_id} on ${classData.scheduled_date}:`, individualException)
          }
        }

        // logger.info(`Successfully allocated ${successCount} out of ${classesToInsert.length} classes to new peer tutor starting from ${allocateFromDateString}`)
        return successCount > 0
      }



      // CLEANUP: Remove "placeholder" scheduled classes (where peer_tutor_id is null)
      // for the class_id/date combinations we just filled.
      // This prevents duplicates where we have one row with tutor and one row with null.
      if (classesToInsert.length > 0) {
        const classIds = classesToInsert.map(c => c.class_id)
        const scheduledDates = classesToInsert.map(c => c.scheduled_date)

        let cleanupQuery = supabase
          .from('scheduled_classes')
          .delete()
          .is('peer_tutor_id', null)
          .eq('year', year)
          .eq('section', section)
          .in('class_id', classIds)
          .in('scheduled_date', scheduledDates)

        const cleanupFilter = buildDepartmentFilter(dept, facultyId)
        if (cleanupFilter) {
          cleanupQuery = cleanupQuery.or(cleanupFilter)
        } else {
          cleanupQuery = cleanupQuery.eq('dept', dept)
        }

        const { error: cleanupError } = await cleanupQuery

        if (cleanupError) {
          logger.error('Error cleaning up placeholder scheduled classes:', cleanupError)
          // Don't return false, because the assignment itself succeeded.
        } else {
          // logger.info('Successfully cleaned up placeholder scheduled classes')
        }
      }

      return true
    } catch (error) {
      logger.error('Error in assignNewTutorToFutureClasses:', {
        error,
        dept,
        year,
        section,
        message: 'Failed to assign new peer tutor to future classes'
      })
      return false
    }
  }

  static async transferpeerTutor(ids: string[], newSection: string): Promise<boolean> {
    const supabase = createClient()
    const cleanNewSection = normalizeSectionValue(newSection) || newSection.trim()

    try {
      // Fetch tutors before updating so we can clean up old future scheduled classes and reassign
      const { data: tutorsBefore, error: fetchError } = await supabase
        .from('peer_tutors')
        .select('id, dept, year, section, faculty_id')
        .in('id', ids)

      if (fetchError || !tutorsBefore) {
        logger.error('Error fetching peer tutors before transfer:', fetchError)
        return false
      }

      const { error } = await supabase
        .from('peer_tutors')
        .update({ section: cleanNewSection })
        .in('id', ids)

      if (error) {
        logger.error('Error transferring peer tutors:', error)
        return false
      }

      // Clean up future uncompleted scheduled classes in old section and assign new section's future classes
      const todayStr = new Date().toISOString().split('T')[0]
      for (const tutor of tutorsBefore) {
        if (tutor.section === cleanNewSection) continue

        await supabase
          .from('scheduled_classes')
          .delete()
          .eq('peer_tutor_id', tutor.id)
          .eq('section', tutor.section)
          .eq('faculty_id', tutor.faculty_id)
          .gte('scheduled_date', todayStr)
          .neq('completion_status', 'completed')

        await this.assignNewTutorToFutureClasses(
          tutor.dept,
          tutor.year,
          cleanNewSection,
          tutor.id,
          undefined,
          tutor.faculty_id
        )
      }

      return true
    } catch (error) {
      logger.error('Error in transferpeerTutor:', error)
      return false
    }
  }

}
