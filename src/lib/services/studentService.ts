import { createClient } from '@/lib/supabase/client'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logger } from '@/lib/logger'
import { MicrosoftGraphService, MicrosoftConnectRequiredError } from '../auth/microsoftGraph'
import { peertutorservice } from './peerTutorService'
import { buildDepartmentFilter, isValidUUID } from '@/lib/utils/departmentFilter'
import { getEmailVariants } from '@/lib/utils/emailUtils'

import { MicrosoftUser } from '@/lib/types'

export interface Student {
  id: string
  name: string
  email: string | null
  dept: string
  year: string
  section: string
  faculty_id: string
  peer_tutor: boolean
  assigned_peer_tutor_id?: string | null
  is_manual_entry?: boolean
  created_at: string
}

export interface StudentWithpeertutors extends Student {
  assigned_peer_tutor?: {
    id: string
    name: string
    email: string
  } | null
}

export interface StudentAssignment {
  name: string
  email?: string | null
  dept: string
  year: string
  section: string
  faculty_id: string
  peer_tutor?: boolean
  is_manual_entry?: boolean
}

export class StudentService {
  /**
   * Create a student from Microsoft Graph user data
   */
  static async createFromMicrosoftUser(
    microsoftUser: MicrosoftUser,
    facultyId: string,
    dept: string,
    year: string,
    section: string
  ): Promise<Student | null> {
    try {
      const supabase = createClient()
      
      const { data, error } = await supabase
        .from('peer_students')
        .insert({
          name: microsoftUser.displayName,
          email: microsoftUser.mail || microsoftUser.userPrincipalName,
          dept,
          year,
          section,
          faculty_id: facultyId,
          peer_tutor: false
        })
        .select()
        .single()

      if (error) {
        logger.error('Error creating student from Microsoft user:', error)
        return null
      }

      return data as Student
    } catch (error) {
      logger.error('Error in createFromMicrosoftUser:', error)
      return null
    }
  }

  /**
   * Get all students
   */
  static async getAllStudents(): Promise<Student[]> {
    try {
      const supabase = createClient()
      
      const { data, error } = await supabase
        .from('peer_students')
        .select('*')
        .eq('peer_tutor', false)
        .order('name')

      if (error) {
        logger.error('Error getting all students:', error)
        return []
      }

      return data as Student[] || []
    } catch (error) {
      logger.error('Error in getAllStudents:', error)
      return []
    }
  }

  /**
   * Get all students for a specific department
   */
  static async getStudentsByDepartment(dept: string, facultyId?: string): Promise<Student[]> {
    try {
      const supabase = createClient()
      
      let query = supabase
        .from('peer_students')
        .select('*')

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data, error } = await query
        .eq('peer_tutor', false)
        .order('year, section, name')

      if (error) {
        logger.error('Error getting students by department:', error)
        return []
      }

      return data as Student[] || []
    } catch (error) {
      logger.error('Error in getStudentsByDepartment:', error)
      return []
    }
  }

  /**
   * Get student by ID
   */
  static async getStudentById(id: string): Promise<Student | null> {
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('peer_students')
        .select('*')
        .eq('id', id)
        .maybeSingle()

      if (error) {
        logger.error('Error getting student by id:', error)
        return null
      }
      return data as Student | null
    } catch (error) {
      logger.error('Error in getStudentById:', error)
      return null
    }
  }

  /**
   * Get all students for a specific batch/department, year, and section
   */
  static async getStudentsBySection(dept: string, year: string, section: string, facultyId?: string): Promise<Student[]> {
    try {
      const supabase = createClient()
      let cleanDept = (dept || '').trim()
      try {
        cleanDept = decodeURIComponent(cleanDept)
      } catch {
        // ignore
      }

      // Preserve UUID BEFORE resolving cleanDept name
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
      
      const normalizeYear = (y: string): string => {
        const yearMap: { [key: string]: string } = {
          '1st Year': '1', '2nd Year': '2', '3rd Year': '3', '4th Year': '4',
          '1': '1', '2': '2', '3': '3', '4': '4'
        }
        return yearMap[y] || y
      }
      const cleanYear = normalizeYear(year)
      const cleanSection = (section || '').trim()

      let query = supabase
        .from('peer_students')
        .select('*')
        .eq('year', cleanYear)
        .eq('section', cleanSection)
        .eq('peer_tutor', false)
        .order('name')

      const deptFilter = buildDepartmentFilter(isUUID ? undefined : cleanDept, resolvedFacultyId)
      if (deptFilter) {
        query = query.or(deptFilter)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting students by section:', error)
        return []
      }

      return data as Student[] || []
    } catch (error) {
      logger.error('Error in getStudentsBySection:', error)
      return []
    }
  }

  /**
   * Check if a student already exists (optionally scoped to a specific batch)
   */
  static async isStudentExists(email: string, facultyId?: string): Promise<boolean> {
    try {
      const supabase = createClient()
      
      let query = supabase
        .from('peer_students')
        .select('id')
        .ilike('email', email)

      if (isValidUUID(facultyId)) {
        query = query.eq('faculty_id', facultyId)
      }

      const { data, error } = await query
        .limit(1)
        .maybeSingle()

      if (error && error.code !== 'PGRST116') { // PGRST116 = no rows returned
        logger.error('Error checking if student exists:', error)
        return false
      }

      return !!data
    } catch (error) {
      logger.error('Error in isStudentExists:', error)
      return false
    }
  }

  /**
   * Check if an email belongs to an active student (optionally scoped to a specific batch)
   */
  static async isStudent(email: string, facultyId?: string, supabaseClient?: SupabaseClient): Promise<boolean> {
    try {
      const activeAllocations = await this.getAllStudentAllocationsByEmail(email, supabaseClient, false)
      if (isValidUUID(facultyId)) {
        return activeAllocations.some(a => a.faculty_id === facultyId)
      }
      return activeAllocations.length > 0
    } catch (error) {
      logger.error('Error in isStudent:', error)
      return false
    }
  }

  /**
   * Check if an email exists in any student allocation (active or inactive batch)
   */
  static async hasAnyStudentAllocation(email: string, supabaseClient?: SupabaseClient): Promise<boolean> {
    const allAllocations = await this.getAllStudentAllocationsByEmail(email, supabaseClient, true)
    return allAllocations.length > 0
  }

  /**
   * Get student details by email
   */
  static async getStudentByEmail(email: string, deptName?: string, facultyId?: string): Promise<Student | null> {
    try {
      const supabase = createClient()
      
      let query = supabase
        .from('peer_students')
        .select('*')
        .ilike('email', email)
        .eq('peer_tutor', false)

      const filter = buildDepartmentFilter(deptName, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data, error } = await query
        .limit(1)
        .maybeSingle()

      if (error) {
        if (error.code !== 'PGRST116') {
          logger.error('Error getting student by email:', error)
        }
        return null
      }

      return data as Student
    } catch (error) {
      logger.error('Error in getStudentByEmail:', error)
      return null
    }
  }

  /**
   * Get student with peer tutor details by email (optionally scoped by batch)
   */
  static async getStudentWithPeerTutorByEmail(email: string, deptName?: string, facultyId?: string): Promise<StudentWithpeertutors | null> {
    try {
      const activeAllocations = await this.getAllStudentAllocationsByEmail(email, undefined, false)
      if (activeAllocations.length === 0) return null

      if (isValidUUID(facultyId)) {
        return activeAllocations.find(a => a.faculty_id === facultyId) || null
      }
      if (deptName) {
        const cleanDept = deptName.trim().toLowerCase()
        return activeAllocations.find(a => (a.dept || '').trim().toLowerCase() === cleanDept) || null
      }

      return activeAllocations[0] || null
    } catch (error) {
      logger.error('Error in getStudentWithPeerTutorByEmail:', error)
      return null
    }
  }

  /**
   * Get student allocations for a user by email.
   * By default returns ONLY active batches, ordered with the newly created active batch first.
   */
  static async getAllStudentAllocationsByEmail(
    email: string,
    supabaseClient?: SupabaseClient,
    includeInactive: boolean = false
  ): Promise<StudentWithpeertutors[]> {
    try {
      const supabase = supabaseClient || createClient()
      const cleanEmail = (email || '').trim().toLowerCase()
      if (!cleanEmail) return []

      const variants = getEmailVariants(cleanEmail)
      const orFilter = variants.map(v => `email.ilike.${v}`).join(',')

      const [{ data, error }, { data: deptRows }] = await Promise.all([
        supabase
          .from('peer_students')
          .select(`
            *,
            assigned_peer_tutor:assigned_peer_tutor_id (
              id,
              name,
              email
            )
          `)
          .or(orFilter)
          .eq('peer_tutor', false)
          .order('created_at', { ascending: false }),
        supabase
          .from('departments')
          .select('id, name, is_active, created_at')
      ])

      if (error) {
        logger.error('Error getting all student allocations by email:', error)
        return []
      }

      const deptById = new Map<string, { id: string; name: string; is_active?: boolean; created_at?: string }>()
      const deptByName = new Map<string, { id: string; name: string; is_active?: boolean; created_at?: string }>()
      for (const d of deptRows || []) {
        deptById.set(d.id, d)
        if (d.name) deptByName.set(d.name.trim().toLowerCase(), d)
      }

      const resolveDept = (s: StudentWithpeertutors) =>
        (s.faculty_id ? deptById.get(s.faculty_id) : undefined) ||
        (s.dept ? deptByName.get(s.dept.trim().toLowerCase()) : undefined)

      const filtered = includeInactive
        ? ((data || []) as StudentWithpeertutors[])
        : ((data || []) as StudentWithpeertutors[]).filter((s) => {
            const dept = resolveDept(s)
            return dept ? dept.is_active !== false : true
          })

      // Always keep newly created active batch first
      return filtered.sort((a, b) => {
        const deptA = resolveDept(a)
        const deptB = resolveDept(b)
        const batchTimeA = deptA?.created_at ? new Date(deptA.created_at).getTime() : 0
        const batchTimeB = deptB?.created_at ? new Date(deptB.created_at).getTime() : 0
        if (batchTimeB !== batchTimeA) return batchTimeB - batchTimeA

        const timeA = a.created_at ? new Date(a.created_at).getTime() : 0
        const timeB = b.created_at ? new Date(b.created_at).getTime() : 0
        return timeB - timeA
      })
    } catch (error) {
      logger.error('Error in getAllStudentAllocationsByEmail:', error)
      return []
    }
  }

  /**
   * Add a new student
   */
  static async addStudent(student: StudentAssignment): Promise<{ success: boolean; error?: string }> {
    try {
      const supabase = createClient()
      
      // Only check for existing email within the same department if email is provided
      if (student.email) {
        // First, check if this email is already a student in THIS department and section
        const existingStudent = await this.getStudentByEmail(student.email, student.dept, student.faculty_id)
        
        if (existingStudent) {
          // Check if it's in the SAME section trying to add to
          if (existingStudent.year === student.year && 
              existingStudent.section === student.section) {
            return { 
              success: false, 
              error: `${student.name} is already a student in ${student.dept} Year ${student.year} Section ${student.section}` 
            }
          } else {
            // Exists in a DIFFERENT section of the same department
            return { 
              success: false, 
              error: `${student.name} already exists as student in ${existingStudent.dept} Year ${existingStudent.year} Section ${existingStudent.section}` 
            }
          }
        }

        // Also check if this email is already a peer tutor in THIS department
        const existingPeerTutor = await peertutorservice.getPeerTutorByEmail(student.email, student.dept, student.faculty_id)
        
        if (existingPeerTutor) {
          return { 
            success: false, 
            error: `${student.name} already exists as peer tutor in ${existingPeerTutor.dept} Year ${existingPeerTutor.year} Section ${existingPeerTutor.section}` 
          }
        }
      }

      // Set is_manual_entry flag if email is null
      const studentData = {
        ...student,
        is_manual_entry: student.email ? false : true
      }

      // Insert the new student
      const { error } = await supabase
        .from('peer_students')
        .insert([studentData])

      if (error) {
        logger.error('Error adding student:', error)
        
        // Check for specific error codes
        if (error.code === '23505') {
          return { success: false, error: 'This user is already a student in this section' }
        }
        
        return { success: false, error: `Failed to add student: ${error.message}` }
      }

      return { success: true }
    } catch (error) {
      logger.error('Error in addStudent:', error)
      return { success: false, error: 'An unexpected error occurred while adding student' }
    }
  }

  /**
   * Remove a student
   */
  /**
   * Remove a student and all associated data
   */
  static async removeStudent(id: string): Promise<boolean> {
    try {
      const supabase = createClient()
      
      logger.info(`Starting student removal for: ${id}`)
      
      // 1. Delete exam-related records (these don't need to be preserved)

      // Delete exam marks from both active and legacy tables
      const { error: activeExamMarksError } = await supabase
        .from('exam_marks')
        .delete()
        .eq('student_id', id)

      if (activeExamMarksError) {
        logger.warn('Error deleting active exam marks (or records not found):', activeExamMarksError)
      }

      const { error: examMarksError } = await supabase
        .from('peer_tutor_exam_marks')
        .delete()
        .eq('student_id', id)

      if (examMarksError) {
        logger.warn('Error deleting exam marks (or records not found):', examMarksError)
      }

      // Delete feedback responses & answers for this student
      const { data: fbResps } = await supabase
        .from('feedback_responses')
        .select('id')
        .eq('student_id', id)
      if (fbResps && fbResps.length > 0) {
        const respIds = fbResps.map(r => r.id)
        await supabase.from('feedback_answers').delete().in('feedback_response_id', respIds)
        await supabase.from('feedback_responses').delete().in('id', respIds)
      }

      // Delete exam allocations
      const { error: examAllocError } = await supabase
        .from('peer_tutor_exam_allocations')
        .delete()
        .eq('student_id', id)

      if (examAllocError) {
        logger.warn('Error deleting exam allocations (or records not found):', examAllocError)
      }

      // 2. Snapshot student name into attendance records before deletion
      // The DB FK is SET NULL, so student_id will become null — but we preserve the name
      const { data: studentData } = await supabase
        .from('peer_students')
        .select('name')
        .eq('id', id)
        .single()

      if (studentData) {
        // Snapshot name into attendance records that don't already have student_name
        await supabase
          .from('attendance')
          .update({ student_name: studentData.name })
          .eq('student_id', id)
          .is('student_name', null)

        await supabase
          .from('additional_class_attendance')
          .update({ student_name: studentData.name })
          .eq('student_id', id)
          .is('student_name', null)
      }

      // 3. Delete the student record (FK SET NULL will auto-nullify student_id in attendance)
      const { error } = await supabase
        .from('peer_students')
        .delete()
        .eq('id', id)

      if (error) {
        logger.error('Error removing student:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in removeStudent:', error)
      return false
    }
  }

  /**
   * Search for available students using Microsoft Graph (returns all results, validation happens during addition)
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  static async searchAvailableStudents(query: string, dept: string, year: string, section: string, facultyId?: string): Promise<MicrosoftUser[]> {
    try {
      // Search Microsoft Graph for students - return all results
      // Validation for existing users will happen during the addition process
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
   * Get all students with their assigned peer tutor information
   */
  static async getAllStudentsWithpeerTutor(facultyId?: string): Promise<StudentWithpeertutors[]> {
    try {
      const supabase = createClient()
      
      let query = supabase
        .from('peer_students')
        .select(`
          *,
          assigned_peer_tutor:assigned_peer_tutor_id (
            id,
            name,
            email
          )
        `)
        .eq('peer_tutor', false)
        .order('name')

      if (facultyId) {
        query = query.eq('faculty_id', facultyId)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting students with peer tutors:', error)
        return []
      }

      return data || []
    } catch (error) {
      logger.error('Error in getAllStudentsWithpeerTutor:', error)
      return []
    }
  }

  /**
   * Get students assigned to a specific peer tutor strictly within the tutor's active batch
   */
  static async getStudentsBypeertutors(peertutorsId: string, facultyId?: string): Promise<Student[]> {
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

      let query = supabase
        .from('peer_students')
        .select('*')
        .eq('assigned_peer_tutor_id', peertutorsId)
        .eq('peer_tutor', false)

      if (resolvedFacultyId) {
        query = query.eq('faculty_id', resolvedFacultyId)
      }

      const { data, error } = await query.order('name')

      if (error) {
        logger.error('Error getting students by peer tutor:', error)
        return []
      }

      return data as Student[] || []
    } catch (error) {
      logger.error('Error in getStudentsBypeertutors:', error)
      return []
    }
  }

  // Transfer students to a new section
  static async transferStudents(ids: string[], newSection: string): Promise<boolean> {
    const supabase = createClient()

    try {
      const { error } = await supabase
        .from('peer_students')
        .update({ section: newSection })
        .in('id', ids)

      if (error) {
        logger.error('Error transferring students:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in transferStudents:', error)
      return false
    }
  }


  /**
   * Get all students for a specific department with their assigned peer tutor information
   */
  static async getStudentsWithpeerTutorByDepartment(dept: string, facultyId?: string): Promise<StudentWithpeertutors[]> {
    try {
      const supabase = createClient()
      
      let query = supabase
        .from('peer_students')
        .select(`
          *,
          assigned_peer_tutor:assigned_peer_tutor_id (
            id,
            name,
            email
          )
        `)

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data, error } = await query
        .eq('peer_tutor', false)
        .order('name')

      if (error) {
        logger.error('Error getting students with peer tutors by department:', error)
        return []
      }

      return data || []
    } catch (error) {
      logger.error('Error in getStudentsWithpeerTutorByDepartment:', error)
      return []
    }
  }

  /**
   * Get all manually added students (students with no email)
   */
  static async getManualStudents(dept: string, year: string, section: string, facultyId?: string): Promise<Student[]> {
    try {
      const supabase = createClient()
      
      let query = supabase
        .from('peer_students')
        .select('*')
        .eq('year', year)
        .eq('section', section)
        .eq('is_manual_entry', true)
        .eq('peer_tutor', false)
        .order('name')

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.eq('dept', dept)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting manual students:', error)
        return []
      }

      return data as Student[] || []
    } catch (error) {
      logger.error('Error in getManualStudents:', error)
      return []
    }
  }

  /**
   * Update student email from Microsoft Graph user (uniqueness checked within same batch only)
   */
  static async updateStudentEmail(
    studentId: string,
    microsoftUser: MicrosoftUser
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const supabase = createClient()
      
      // First, verify the student exists and is a manual entry
      const { data: student, error: fetchError } = await supabase
        .from('peer_students')
        .select('*')
        .eq('id', studentId)
        .single()
      
      if (fetchError || !student) {
        logger.error('Student not found:', fetchError)
        return { success: false, error: 'Student not found' }
      }

      // Check if email already exists WITHIN THIS BATCH ONLY
      const email = microsoftUser.mail || microsoftUser.userPrincipalName
      if (email) {
        let dupQuery = supabase
          .from('peer_students')
          .select('id')
          .ilike('email', email.trim())

        if (isValidUUID(student.faculty_id)) {
          dupQuery = dupQuery.eq('faculty_id', student.faculty_id)
        } else if (student.dept) {
          dupQuery = dupQuery.eq('dept', student.dept)
        }

        const { data: existingStudent } = await dupQuery.limit(1).maybeSingle()
        
        if (existingStudent && existingStudent.id !== studentId) {
          return { success: false, error: 'Email already exists in this batch' }
        }
      }

      // Update the student with Microsoft Graph data
      const { error: updateError } = await supabase
        .from('peer_students')
        .update({
          name: microsoftUser.displayName,
          email: email,
          is_manual_entry: false
        })
        .eq('id', studentId)

      if (updateError) {
        logger.error('Error updating student email:', updateError)
        return { success: false, error: 'Failed to update student' }
      }

      return { success: true }
    } catch (error) {
      logger.error('Error in updateStudentEmail:', error)
      return { success: false, error: 'An unexpected error occurred' }
    }
  }
}
