import { createClient } from '@/lib/supabase/client'
import { logger } from '@/lib/logger'
import type { SupabaseClient } from '@supabase/supabase-js'
import { MicrosoftGraphService } from '../auth/microsoftGraph'
import { getEmailVariants } from '@/lib/utils/emailUtils'
import { buildDepartmentFilter, isMissingSchemaError, isValidUUID } from '@/lib/utils/departmentFilter'
export interface FacultyDepartment {
  id: string
  name: string
  faculty_name: string
  faculty_email: string
  created_at: string
  admin_email?: string
  is_class_link_mandatory?: boolean
  enable_email_notifications?: boolean
  enable_daily_reminders?: boolean
  enable_pending_reminders?: boolean
  pending_class_threshold?: number
  exclude_additional_classes?: boolean
  morning_reminder_time?: string
  morning_reminder_message?: string
  pending_warning_message?: string
  last_daily_reminder_date?: string
  academic_year?: string
  semester_type?: 'odd' | 'even' | null
}
export interface FacultyAllocation {
  id: string
  faculty_name: string
  faculty_email: string
  faculty_id: string
  department_id?: string
  dept: string
  year: string
  section: string
  subject_name: string
  created_at: string
}

export interface FacultyDashboardStat extends FacultyAllocation {
  peerTutorsCount: number
  completionPercentage: number
}

export interface FacultySummary {
  name: string
  email: string
  subjects: string[]
  totalClasses: number
  assignments: FacultyAllocation[]
}

export class FacultyService {
  /**
   * Update faculty department settings
   * @param facultyId Faculty Department ID
   * @param settings Settings to update
   */
  static async updateFacultySettings(facultyId: string, settings: Partial<FacultyDepartment>): Promise<boolean> {
    try {
      const supabase = createClient()

      const { error } = await supabase
        .from('departments')
        .update(settings)
        .eq('id', facultyId)

      if (error) {
        logger.error('Error updating faculty settings:', JSON.stringify(error, null, 2))
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in updateFacultySettings:', error)
      return false
    }
  }
  /**
   * Get all departments managed by an Incharge / Faculty email
   * @param email Faculty member's email
   * @param supabaseClient Optional Supabase client instance
   * @returns Array of FacultyDepartment objects
   */
  static async getAllFacultyDepartments(email: string, supabaseClient?: SupabaseClient): Promise<FacultyDepartment[]> {
    try {
      if (!email || email.trim() === '') return []
      const supabase = supabaseClient || createClient()
      const normalizedEmail = email.trim().toLowerCase()
      const variants = getEmailVariants(normalizedEmail)

      const { data, error } = await supabase
        .from('departments')
        .select('*')
        .in('faculty_email', variants)
        .order('name', { ascending: true })

      if (!error && data && data.length > 0) {
        return data as FacultyDepartment[]
      }

      // Fallback: search substring matches if exact in didn't match (e.g. whitespace variations)
      const { data: candidates, error: fallbackError } = await supabase
        .from('departments')
        .select('*')
        .ilike('faculty_email', `%${normalizedEmail}%`)

      if (fallbackError || !candidates) return []

      const matches = (candidates as FacultyDepartment[]).filter(c => {
        const stored = (c.faculty_email || '').toLowerCase().replace(/\s+/g, '').trim()
        const incoming = normalizedEmail.replace(/\s+/g, '').trim()
        return stored === incoming || variants.some(v => v.replace(/\s+/g, '') === stored)
      })

      return matches
    } catch (error) {
      logger.error('Error in getAllFacultyDepartments:', error)
      return []
    }
  }

  /**
   * Verify if a faculty member's email matches a department record
   * @param email Faculty member's email from Microsoft authentication
   * @param supabaseClient Optional Supabase client instance (for server-side usage)
   * @param preferredDeptId Optional preferred department ID to select if user has multiple
   * @returns Department information if verified, null otherwise
   */
  static async verifyFacultyAccess(email: string, supabaseClient?: SupabaseClient, preferredDeptId?: string): Promise<FacultyDepartment | null> {
    try {
      if (!email || email.trim() === '') {
        logger.info('No email provided for faculty verification')
        return null
      }

      const supabase = supabaseClient || createClient()
      const normalizedEmail = email.trim().toLowerCase()
      const variants = getEmailVariants(normalizedEmail)

      // First, check if the departments table exists and is accessible
      try {
        const { error } = await supabase
          .from('departments')
          .select('id')
          .limit(1)

        if (error) {
          logger.info('Departments table not accessible:', error.message)
          return null
        }
      } catch (tableError) {
        logger.info('Departments table check failed:', tableError)
        return null
      }

      // Query matching departments ordered by created_at.
      // Notice: Do NOT use maybeSingle() because faculty can be assigned to multiple departments!
      const { data, error } = await supabase
        .from('departments')
        .select('*')
        .in('faculty_email', variants)
        .order('created_at', { ascending: true })

      if (error) {
        logger.error('Error verifying faculty access:', error)
        return null
      }

      if (data && data.length > 0) {
        if (preferredDeptId) {
          const matched = (data as FacultyDepartment[]).find(d => d.id === preferredDeptId)
          if (matched) return matched
        }
        logger.info('Faculty access verified for department:', data[0].name, 'for email:', normalizedEmail)
        return data[0] as FacultyDepartment
      }

      // Fallback: fetch potential matches and compare after trimming/lowercasing
      const { data: candidates, error: fallbackError } = await supabase
        .from('departments')
        .select('*')
        .ilike('faculty_email', `%${normalizedEmail}%`)

      if (fallbackError || !candidates || candidates.length === 0) {
        return null
      }

      const matches = (candidates as FacultyDepartment[]).filter(c => {
        const stored = (c.faculty_email || '').toLowerCase().replace(/\s+/g, '').trim()
        const incoming = normalizedEmail.replace(/\s+/g, '').trim()
        return stored === incoming || variants.some(v => v.replace(/\s+/g, '') === stored)
      })

      if (matches && matches.length > 0) {
        if (preferredDeptId) {
          const matched = matches.find(d => d.id === preferredDeptId)
          if (matched) return matched
        }
        logger.info('Faculty access verified via fallback for department:', matches[0].name)
        return matches[0]
      }

      return null
    } catch (error) {
      logger.error('Error in verifyFacultyAccess:', error)
      return null
    }
  }

  /**
   * Get faculty member's department information
   * @param facultyId Faculty member's ID
   * @returns Department information
   */
  static async getFacultyDepartment(facultyId: string): Promise<FacultyDepartment | null> {
    try {
      if (!facultyId) return null;

      const supabase = createClient()

      const { data, error } = await supabase
        .from('departments')
        .select('*')
        .eq('id', facultyId)
        .maybeSingle()

      if (error) {
        logger.error('Error getting faculty department:', JSON.stringify(error, null, 2))
        logger.error('Error details:', {
            message: error.message,
            code: error.code,
            details: error.details,
            hint: error.hint
        })
        return null
      }

      return data as FacultyDepartment
    } catch (error) {
      logger.error('Error in getFacultyDepartment:', error)
      return null
    }
  }

  /**
   * Get faculty department by name (case-insensitive)
   * @param deptName Department Name
   * @returns Department information
   */
  static async getFacultyDepartmentByName(deptName: string): Promise<FacultyDepartment | null> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('departments')
        .select('*')
        .ilike('name', deptName.trim())
        .limit(1)
        .maybeSingle()

      if (error) {
        logger.error('Error getting faculty department by name:', error)
        return null
      }

      return data as FacultyDepartment
    } catch (error) {
      logger.error('Error in getFacultyDepartmentByName:', error)
      return null
    }
  }

  /**
   * Get all departments for overview purposes
   * @returns List of all departments
   */
  static async getAllDepartments(): Promise<FacultyDepartment[]> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('departments')
        .select('*')
        .order('name')

      if (error) {
        logger.error('Error getting all departments:', error)
        return []
      }

      return data as FacultyDepartment[] || []
    } catch (error) {
      logger.error('Error in getAllDepartments:', error)
      return []
    }
  }

  /**
   * Check if user has faculty access based on email
   * @param email User's email
   * @returns True if user has faculty access, false otherwise
   */
  static async hasFacultyAccess(email: string): Promise<boolean> {
    try {
      const department = await this.verifyFacultyAccess(email)
      if (department) return true

      // Also check individual faculty allocations
      return await this.isFacultyMember(email)
    } catch (error) {
      logger.error('Error checking faculty access:', error)
      return false
    }
  }

  /**
   * Check if user is an individual faculty member (in faculty_allocations)
   * @param email User's email
   */
  static async isFacultyMember(email: string, supabaseClient?: SupabaseClient): Promise<boolean> {
    try {
      const supabase = supabaseClient || createClient()

      const { data, error } = await supabase
        .from('faculty_allocations')
        .select('id')
        .ilike('faculty_email', email.trim())
        .limit(1)
        .single()

      if (error && error.code !== 'PGRST116') {
        logger.error('Error checking individual faculty status:', error)
        return false
      }

      return !!data
    } catch (error) {
      logger.error('Error in isFacultyMember:', error)
      return false
    }
  }

  /**
   * Get assignments for an individual faculty member (optionally scoped to a batch)
   * @param email User's email
   */
  static async getIndividualAssignments(email: string, deptName?: string, departmentId?: string): Promise<FacultyAllocation[]> {
    try {
      const supabase = createClient()

      const query = supabase
        .from('faculty_allocations')
        .select('*')
        .ilike('faculty_email', email.trim())

      if (isValidUUID(departmentId)) {
        const { data, error } = await query.eq('department_id', departmentId)
        if (!error) {
          return (data as FacultyAllocation[]) || []
        }
        if (!isMissingSchemaError(error)) {
          logger.error('Error fetching faculty assignments by department_id:', error)
          return []
        }
      }

      let fallbackQuery = supabase
        .from('faculty_allocations')
        .select('*')
        .ilike('faculty_email', email.trim())

      if (deptName) {
        fallbackQuery = fallbackQuery.eq('dept', deptName)
      }

      const { data, error } = await fallbackQuery

      if (error) {
        logger.error('Error fetching faculty assignments:', error)
        return []
      }

      return (data as FacultyAllocation[]) || []
    } catch (error) {
      logger.error('Error in getIndividualAssignments:', error)
      return []
    }
  }

  /**
   * Get dashboard statistics for a faculty member
   * Returns assignments with peer tutor count and completion percentage
   */
  static async getDashboardStats(email: string): Promise<FacultyDashboardStat[]> {
    try {
      const supabase = createClient()
      const assignments = await this.getIndividualAssignments(email)

      if (!assignments.length) return []

      // For each assignment, fetch stats from scheduled_classes strictly scoped by batch when department_id is available
      const statsPromises = assignments.map(async (assignment) => {
        let query = supabase
          .from('scheduled_classes')
          .select(`
            peer_tutor_id, 
            completion_status, 
            attendance_completed, 
            topics_completed,
            class:classes!inner(subject_name)
          `)
          .eq('year', assignment.year)
          .eq('section', assignment.section)

        if (isValidUUID(assignment.department_id)) {
          query = query.eq('faculty_id', assignment.department_id)
        } else {
          query = query.eq('dept', assignment.dept)
        }

        const { data: rawClasses, error } = await query

        if (error) {
          logger.error(`Error fetching stats for ${assignment.subject_name}:`, error)
          return {
            ...assignment,
            peerTutorsCount: 0,
            completionPercentage: 0
          }
        }

        const targetSubject = (assignment.subject_name || '').trim().toLowerCase()
        const classes = (rawClasses || []).filter((c) => {
          const clsObj = Array.isArray(c.class) ? c.class[0] : c.class
          return (clsObj?.subject_name || '').trim().toLowerCase() === targetSubject
        })

        const uniqueTutors = new Set(classes.map(c => c.peer_tutor_id).filter(Boolean))
        const totalClasses = classes.length
        const completedClasses = classes.filter(c =>
          c.completion_status === 'completed' ||
          (c.attendance_completed && c.topics_completed)
        ).length

        const completionPercentage = totalClasses > 0
          ? Math.round((completedClasses / totalClasses) * 100)
          : 0

        return {
          ...assignment,
          peerTutorsCount: uniqueTutors.size,
          completionPercentage
        }
      })

      return await Promise.all(statsPromises)
    } catch (error) {
      logger.error('Error in getDashboardStats:', error)
      return []
    }
  }

  /**
   * Search available users for faculty assignment (Microsoft Graph)
   */
  static async searchAvailableUsers(query: string): Promise<import('@/lib/types').MicrosoftUser[]> {
    try {
      return await MicrosoftGraphService.searchUsers(query)
    } catch (error) {
      logger.error('Error searching users:', error)
      return []
    }
  }

  /**
   * Get all faculty members (Incharge view)
   */
  /**
  * Get all faculty members (Incharge view)
  */
  /**
   * Get a specific faculty allocation by ID
   * @param allocationId Allocation ID
   */
  static async getFacultyAllocationById(allocationId: string): Promise<FacultyAllocation | null> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('faculty_allocations')
        .select('*')
        .eq('id', allocationId)
        .single()

      if (error) {
        logger.error('Error fetching faculty allocation:', error)
        return null
      }

      return data as FacultyAllocation
    } catch (error) {
      logger.error('Error in getFacultyAllocationById:', error)
      return null
    }
  }



  static async getAllFaculty(deptName?: string, departmentId?: string): Promise<FacultySummary[]> {
    try {
      const supabase = createClient()

      let data: FacultyAllocation[] | null = null
      let error: { code?: string; message?: string } | null = null

      if (isValidUUID(departmentId)) {
        const res = await supabase
          .from('faculty_allocations')
          .select('*')
          .eq('department_id', departmentId)

        if (!res.error) {
          data = res.data as FacultyAllocation[]
        } else if (!isMissingSchemaError(res.error)) {
          error = res.error
        } else {
          // Migration not yet applied: fall back to dept string
          let fallback = supabase.from('faculty_allocations').select('*')
          if (deptName) fallback = fallback.eq('dept', deptName)
          const fbRes = await fallback
          data = fbRes.data as FacultyAllocation[]
          error = fbRes.error
        }
      } else {
        let query = supabase
          .from('faculty_allocations')
          .select('*')

        if (deptName) {
          query = query.eq('dept', deptName)
        }

        const res = await query
        data = res.data as FacultyAllocation[]
        error = res.error
      }

      if (error) {
        logger.error('Error getting all faculty:', error)
        return []
      }

      if (!data) return []

      // Aggregate data by faculty_email
      const facultyMap = new Map<string, {
        name: string
        email: string
        subjects: Set<string>
        totalClasses: number
        assignments: FacultyAllocation[]
      }>()

      data.forEach((allocation: FacultyAllocation) => {
        const email = allocation.faculty_email
        if (!facultyMap.has(email)) {
          facultyMap.set(email, {
            name: allocation.faculty_name,
            email: allocation.faculty_email,
            subjects: new Set(),
            totalClasses: 0,
            assignments: []
          })
        }

        const faculty = facultyMap.get(email)!
        faculty.subjects.add(allocation.subject_name)
        faculty.totalClasses++
        faculty.assignments.push(allocation)
      })

      // Convert map to array and format for UI
      return Array.from(facultyMap.values()).map(f => ({
        name: f.name,
        email: f.email,
        subjects: Array.from(f.subjects),
        totalClasses: f.totalClasses,
        assignments: f.assignments
      }))
    } catch (error) {
      logger.error('Error in getAllFaculty:', error)
      return []
    }
  }

  /**
    * Assign faculty to classes/sections strictly scoped to the batch
    */

  static async assignFaculty(data: {
    user: import('@/lib/types').MicrosoftUser
    dept: string
    departmentId?: string
    assignments: {
      year: string
      section: string
      subjects: string[]
    }[]
  }): Promise<boolean> {
    try {
      const supabase = createClient()
      logger.info('Assigning faculty:', data)

      const recordsToInsert = []

      for (const assignment of data.assignments) {
        for (const subject of assignment.subjects) {
          recordsToInsert.push({
            faculty_name: data.user.displayName || data.user.givenName || 'Unknown Faculty',
            faculty_email: data.user.mail || data.user.userPrincipalName,
            faculty_id: data.user.id,
            ...(isValidUUID(data.departmentId) ? { department_id: data.departmentId } : {}),
            dept: data.dept,
            year: assignment.year,
            section: assignment.section,
            subject_name: subject,
            created_at: new Date().toISOString()
          })
        }
      }

      if (recordsToInsert.length === 0) {
        logger.warn('No assignments to insert')
        return true
      }

      let { error } = await supabase
        .from('faculty_allocations')
        .insert(recordsToInsert)

      if (error && isMissingSchemaError(error) && isValidUUID(data.departmentId)) {
        const withoutDeptId = recordsToInsert.map(({ department_id: _omit, ...rest }) => rest)
        const retry = await supabase
          .from('faculty_allocations')
          .insert(withoutDeptId)
        error = retry.error
      }

      if (error) {
        logger.error('Error inserting faculty allocations:', error)
        return false
      }

      logger.info(`Successfully assigned ${recordsToInsert.length} allocations for ${data.user.displayName}`)
      return true
    } catch (e) {
      logger.error('Error assigning faculty:', e)
      return false
    }
  }

  /**
   * Delete faculty members strictly within the specified batch (never globally across batches)
   * @param emails List of faculty emails to delete
   * @param deptName Batch/department name
   * @param departmentId Batch UUID
   */
  static async deleteFaculty(emails: string[], deptName?: string, departmentId?: string): Promise<boolean> {
    try {
      if (!emails || emails.length === 0) return true
      if (!isValidUUID(departmentId) && !deptName) {
        logger.error('Refusing unscoped deleteFaculty call without departmentId or deptName')
        return false
      }

      const supabase = createClient()

      logger.info('Attempting to delete batch faculty allocations for emails:', { emails, deptName, departmentId })

      if (isValidUUID(departmentId)) {
        const { error, count } = await supabase
          .from('faculty_allocations')
          .delete({ count: 'exact' })
          .in('faculty_email', emails)
          .eq('department_id', departmentId)

        if (!error) {
          logger.info(`Successfully deleted ${count} faculty allocation records for batch ${departmentId}`)
          return true
        }
        if (!isMissingSchemaError(error)) {
          logger.error('Error deleting faculty by department_id:', error)
          return false
        }
      }

      if (!deptName) {
        logger.error('Cannot delete faculty without deptName fallback when department_id column is missing')
        return false
      }

      const { error, count } = await supabase
        .from('faculty_allocations')
        .delete({ count: 'exact' })
        .in('faculty_email', emails)
        .eq('dept', deptName)

      if (error) {
        logger.error('Error deleting faculty:', error)
        return false
      }

      logger.info(`Successfully deleted ${count} faculty allocation records`)
      return true
    } catch (error) {
      logger.error('Error in deleteFaculty:', error)
      return false
    }
  }

  /**
   * Delete a specific faculty allocation
   * @param id Allocation ID
   */
  static async deleteFacultyAllocation(id: string): Promise<boolean> {
    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('faculty_allocations')
        .delete()
        .eq('id', id)

      if (error) {
        logger.error('Error deleting faculty allocation:', error)
        return false
      }
      return true
    } catch (error) {
      logger.error('Error in deleteFacultyAllocation:', error)
      return false
    }
  }

  /**
   * Update a specific faculty allocation
   * @param id Allocation ID
   * @param updates Partial updates
   */
  static async updateFacultyAllocation(id: string, updates: Partial<FacultyAllocation>): Promise<boolean> {
    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('faculty_allocations')
        .update(updates)
        .eq('id', id)

      if (error) {
        logger.error('Error updating faculty allocation:', error)
        return false
      }
      return true
    } catch (error) {
      logger.error('Error in updateFacultyAllocation:', error)
      return false
    }
  }

  /**
   * Create a new faculty allocation
   * @param allocation Allocation data
   */
  static async createFacultyAllocation(allocation: Omit<FacultyAllocation, 'id' | 'created_at'>): Promise<FacultyAllocation | null> {
    try {
      const supabase = createClient()
      let { data, error } = await supabase
        .from('faculty_allocations')
        .insert({
          ...allocation,
          created_at: new Date().toISOString()
        })
        .select()
        .single()

      if (error && isMissingSchemaError(error) && 'department_id' in allocation) {
        const { department_id: _omit, ...rest } = allocation
        void _omit
        const retry = await supabase
          .from('faculty_allocations')
          .insert({
            ...rest,
            created_at: new Date().toISOString()
          })
          .select()
          .single()
        data = retry.data
        error = retry.error
      }

      if (error) {
        logger.error('Error creating faculty allocation:', error)
        return null
      }
      return data as FacultyAllocation
    } catch (error) {
      logger.error('Error in createFacultyAllocation:', error)
      return null
    }
  }


  /**
   * Get all valid emails for a department (Peer Tutors and Students)
   * @param deptName Department ID
   * @param supabaseClient Optional Supabase client (for server-side usage)
   * @returns List of valid emails
   */
  static async getAllDepartmentEmails(deptName: string, supabaseClient?: SupabaseClient, facultyId?: string): Promise<string[]> {
    try {
      const supabase = supabaseClient || createClient()
      const emails = new Set<string>()
      const filter = buildDepartmentFilter(deptName, facultyId)

      // 1. Get all peer tutors strictly for this batch
      let ptQuery = supabase.from('peer_tutors').select('email')
      if (filter) ptQuery = ptQuery.or(filter)
      else ptQuery = ptQuery.eq('dept', deptName)

      const { data: peerTutors, error: ptError } = await ptQuery

      if (ptError) {
        logger.error('Error fetching peer tutor emails:', ptError)
      } else if (peerTutors) {
        peerTutors.forEach(pt => {
          if (pt.email) emails.add(pt.email.toLowerCase().trim())
        })
      }

      // 2. Get all students strictly for this batch
      let stQuery = supabase.from('peer_students').select('email')
      if (filter) stQuery = stQuery.or(filter)
      else stQuery = stQuery.eq('dept', deptName)

      const { data: students, error: sError } = await stQuery

      if (sError) {
        logger.error('Error fetching student emails:', sError)
      } else if (students) {
        students.forEach(s => {
          if (s.email) emails.add(s.email.toLowerCase().trim())
        })
      }

      return Array.from(emails)
    } catch (error) {
      logger.error('Error in getAllDepartmentEmails:', error)
      return []
    }
  }
}

