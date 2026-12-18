import { createClient } from '@/lib/supabase/client'
import { logger } from '@/lib/logger'
import { buildDepartmentFilter, isValidUUID } from '@/lib/utils/departmentFilter'

export interface ScheduledClass {
  id: string
  class_id: string
  scheduled_date: string
  dept: string
  year: string
  section: string
  faculty_id: string
  peer_tutor_id: string
  created_at: string
  updated_at: string
  topics?: string
  image_link?: string
  completion_status?: 'not_started' | 'pending' | 'completed'
  attendance_completed?: boolean
  topics_completed?: boolean
  completed_at?: string
  start_time?: string | null
  end_time?: string | null
  link?: string | null
}

export interface CreateScheduledClassData {
  class_id: string
  scheduled_date: string
  dept: string
  year: string
  section: string
  faculty_id: string
  peer_tutor_id?: string
  allowPastDate?: boolean
  topics?: string
  image_link?: string
  start_time?: string
  end_time?: string
  link?: string
}

export interface ScheduledClassWithDetails extends ScheduledClass {
  class: {
    id: string
    subject_name: string
    created_at: string
    dept: string
    year: string
    section: string
  }
  peer_tutor: {
    id: string
    name: string
    email: string
  } | null
}

export class ScheduledClassService {
  static normalizeYear(year: string): string {
    const yearMap: { [key: string]: string } = {
      '1st Year': '1', '2nd Year': '2', '3rd Year': '3', '4th Year': '4',
      '1': '1', '2': '2', '3': '3', '4': '4'
    }
    return yearMap[year] || year
  }

  /**
   * Create a new scheduled class
   * Creates a scheduled class for the specific section
   */
  static async createScheduledClass(data: CreateScheduledClassData): Promise<boolean> {
    try {
      const supabase = createClient()

      // Validate required fields with detailed logging
      logger.info('createScheduledClass called with data:', data)

      if (!data.class_id) {
        logger.error('class_id is required')
        return false
      }
      if (!data.faculty_id) {
        logger.error('faculty_id is required')
        return false
      }
      if (!data.scheduled_date) {
        logger.error('scheduled_date is required')
        return false
      }
      if (!data.dept || !data.year || !data.section) {
        logger.error('dept, year, and section are required', { dept: data.dept, year: data.year, section: data.section })
        return false
      }

      // Handle case where faculty_id is a department/batch name instead of UUID
      let finalFacultyId = data.faculty_id
      let resolvedDeptName = data.dept.trim()

      if (!isValidUUID(data.faculty_id)) {
        logger.info(`faculty_id "${data.faculty_id}" is not a UUID, attempting to lookup batch`)
        const { data: deptData, error: deptError } = await supabase
          .from('departments')
          .select('id, name')
          .ilike('name', data.faculty_id)
          .limit(1)
          .maybeSingle()

        if (deptError || !deptData) {
          logger.error('Error resolving batch name to ID:', deptError)
          return false
        }
        finalFacultyId = deptData.id
        resolvedDeptName = deptData.name || resolvedDeptName
      } else {
        const { data: deptData } = await supabase
          .from('departments')
          .select('id, name')
          .eq('id', data.faculty_id)
          .maybeSingle()
        if (deptData?.name) {
          resolvedDeptName = deptData.name
        }
      }

      // Get the class to verify it exists and get section information
      const { data: classData, error: classError } = await supabase
        .from('classes')
        .select('subject_name, year, dept, section, faculty_id')
        .eq('id', data.class_id)
        .single()

      if (classError || !classData) {
        logger.error('Error getting class data:', classError)
        return false
      }

      if (isValidUUID(classData.faculty_id) && classData.faculty_id !== finalFacultyId) {
        logger.error('Class faculty_id mismatch with target batch:', { classFacultyId: classData.faculty_id, finalFacultyId })
        return false
      }

      const normalizedYear = this.normalizeYear(data.year)
      const normalizedDept = resolvedDeptName
      const normalizedSection = data.section.trim()

      // Verify the class section matches the provided section
      if (classData.section !== normalizedSection) {
        logger.warn(`Class section (${classData.section}) does not match provided section (${normalizedSection}). Using class section.`)
      }

      // Check if the scheduled date is valid (today or future, not past)
      let scheduledDate: Date
      try {
        // Safe parsing to avoid timezone shifts (especially for YYYY-MM-DD strings)
        const dateParts = data.scheduled_date.split(/[-/]/)
        if (dateParts.length === 3) {
          const year = parseInt(dateParts[0])
          const month = parseInt(dateParts[1]) - 1
          const day = parseInt(dateParts[2])
          scheduledDate = new Date(year, month, day)
        } else {
          scheduledDate = new Date(data.scheduled_date)
        }

        if (isNaN(scheduledDate.getTime())) {
          logger.error('Invalid scheduled_date format:', data.scheduled_date)
          return false
        }
        scheduledDate.setHours(0, 0, 0, 0)
      } catch (error) {
        logger.error('Error parsing scheduled_date:', data.scheduled_date, error)
        return false
      }

      const today = new Date()
      today.setHours(0, 0, 0, 0)

      // Allow scheduling for today and future dates (unless allowPastDate is set for direct session logging)
      if (!data.allowPastDate && scheduledDate < today) {
        logger.info('Scheduled date is in the past. Not creating scheduled classes.')
        return false
      }

      const normalizedTopics = data.topics?.trim() || null
      const normalizedStartTime = data.start_time?.trim() || null
      const normalizedEndTime = data.end_time?.trim() || null
      const normalizedLink = data.link?.trim() || null

      // Always create scheduled classes strictly for peer tutors in THIS batch & section
      let peerTutor: { id: string }[] | null = null
      if (data.peer_tutor_id) {
        peerTutor = [{ id: data.peer_tutor_id }]
      } else {
        logger.info('Fetching peer tutors for:', { faculty_id: finalFacultyId, dept: normalizedDept, year: normalizedYear, section: normalizedSection })

        const { data: fetchedTutors, error: tutorsError } = await supabase
          .from('peer_tutors')
          .select('id')
          .eq('faculty_id', finalFacultyId)
          .eq('year', normalizedYear)
          .eq('section', normalizedSection)

        if (tutorsError) {
          logger.error('Error fetching peer tutors:', tutorsError)
          return false
        }
        peerTutor = fetchedTutors
      }

      logger.info('Found peer tutors:', peerTutor?.length || 0)

      if (!peerTutor || peerTutor.length === 0) {
        logger.warn('No peer tutors found for this section. Creating a placeholder scheduled class.')

        // Check if a placeholder already exists in this batch
        const { data: existingPlaceholder } = await supabase
          .from('scheduled_classes')
          .select('id')
          .eq('class_id', data.class_id)
          .eq('scheduled_date', data.scheduled_date)
          .eq('faculty_id', finalFacultyId)
          .eq('year', normalizedYear)
          .eq('section', normalizedSection)
          .is('peer_tutor_id', null)
          .maybeSingle()

        if (existingPlaceholder) {
          logger.info('Placeholder scheduled class already exists')
          return true
        }

        // Create placeholder
        const { error: placeholderError } = await supabase
          .from('scheduled_classes')
          .insert({
            class_id: data.class_id,
            scheduled_date: data.scheduled_date,
            dept: normalizedDept,
            year: normalizedYear,
            section: normalizedSection,
            faculty_id: finalFacultyId,
            peer_tutor_id: null,
            topics: normalizedTopics,
            start_time: normalizedStartTime,
            end_time: normalizedEndTime,
            link: normalizedLink
          })

        if (placeholderError) {
          logger.error('Error creating placeholder scheduled class:', placeholderError)
          return false
        }

        return true
      }

      // Check which peer tutors already have this scheduled class
      const peertutorsIds = peerTutor.map(t => t.id).filter(id => id) // Remove any undefined/null IDs
      logger.info('Checking existing scheduled classes for peer tutor IDs:', peertutorsIds.length)

      if (peertutorsIds.length === 0) {
        logger.error('No valid peer tutor IDs found')
        return false
      }

      const { data: existing, error: existErr } = await supabase
        .from('scheduled_classes')
        .select('peer_tutor_id')
        .eq('class_id', data.class_id)
        .eq('scheduled_date', data.scheduled_date)
        .eq('faculty_id', finalFacultyId)
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)
        .in('peer_tutor_id', peertutorsIds)

      let existingTutorIds = new Set<string>()

      if (existErr) {
        logger.error('Error checking existing scheduled classes:', existErr)
        // Don't return false here - continue to create if the check fails
        // This handles cases where the query might fail but we can still create
        logger.warn('Continuing despite error checking existing classes - will create for all peer tutors')
      } else {
        // Only use existing data if there was no error
        existingTutorIds = new Set((existing || []).map(e => e.peer_tutor_id))
      }

      const tutorsToCreate = peerTutor.filter(t => !existingTutorIds.has(t.id))

      if (tutorsToCreate.length === 0) {
        logger.info('All peer tutors already have this scheduled class')
        return true
      }

      logger.info(`Creating scheduled classes for ${tutorsToCreate.length} peer tutor(s)`)

      // Create scheduled classes for all peer tutors that don't have it
      const recordsToInsert = tutorsToCreate.map(tutor => ({
        class_id: data.class_id,
        scheduled_date: data.scheduled_date,
        dept: normalizedDept,
        year: normalizedYear,
        section: normalizedSection,
        faculty_id: finalFacultyId,
        peer_tutor_id: tutor.id,
        topics: normalizedTopics,
        start_time: normalizedStartTime,
        end_time: normalizedEndTime,
        link: normalizedLink
      }))

      const { error: insertError } = await supabase
        .from('scheduled_classes')
        .insert(recordsToInsert)

      if (insertError) {
        logger.error('Error creating scheduled classes for peer tutors:', insertError)
        return false
      }

      logger.info(`✓ Created scheduled classes for ${tutorsToCreate.length} peer tutor(s) in section:`, normalizedSection)
      return true
    } catch (error) {
      logger.error('Error in createScheduledClass:', error)
      return false
    }
  }


  /**
   * Get scheduled classes for a specific dept/year/section
   */
  static async getScheduledClassesByYearSection(
    dept: string,
    year: string,
    section: string,
    peertutorsId?: string,
    facultyId?: string
  ): Promise<ScheduledClassWithDetails[]> {
    try {
      const supabase = createClient()

      const normalizedYear = this.normalizeYear(year)
      const normalizedDept = dept.trim()
      const normalizedSection = section.trim()

      let query = supabase
        .from('scheduled_classes')
        .select(`
          *,
          class:classes!inner(
            id,
            subject_name,
            created_at
          ),
          peer_tutor:peer_tutors(
            id,
            name,
            email
          )
        `)

      const filter = buildDepartmentFilter(normalizedDept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.ilike('dept', normalizedDept)
      }

      query = query
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)
        .order('scheduled_date', { ascending: true })

      // Filter by peer tutor if provided
      if (peertutorsId) {
        query = query.eq('peer_tutor_id', peertutorsId)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting scheduled classes:', error)
        return []
      }

      return data || []
    } catch (error) {
      logger.error('Error in getScheduledClassesByYearSection:', error)
      return []
    }
  }

  /**
   * Get all scheduled classes for a specific peer tutor
   */
  static async getScheduledClassesBypeertutors(
    peertutorsId: string,
    deptName?: string,
    facultyId?: string
  ): Promise<ScheduledClassWithDetails[]> {
    try {
      const supabase = createClient()

      let query = supabase
        .from('scheduled_classes')
        .select(`
          *,
          class:classes!inner(
            id,
            subject_name,
            created_at
          ),
          peer_tutor:peer_tutors(
            id,
            name,
            email
          )
        `)
        .eq('peer_tutor_id', peertutorsId)
        .order('scheduled_date', { ascending: true })

      const filter = buildDepartmentFilter(deptName, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting scheduled classes for peer tutor:', error)
        return []
      }

      return data || []
    } catch (error) {
      logger.error('Error in getScheduledClassesBypeertutors:', error)
      return []
    }
  }

  /**
   * Get all scheduled classes for a specific batch/department
   */
  static async getScheduledClassesByDepartment(dept: string, facultyId?: string): Promise<ScheduledClassWithDetails[]> {
    try {
      const supabase = createClient()
      
      let query = supabase
        .from('scheduled_classes')
        .select(`
          *,
          class:classes!inner(
            id,
            subject_name,
            created_at
          ),
          peer_tutor:peer_tutors(
            id,
            name,
            email
          )
        `)
        .order('scheduled_date', { ascending: true })

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.ilike('dept', dept.trim())
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting scheduled classes by department:', error)
        return []
      }

      return data || []
    } catch (error) {
      logger.error('Error in getScheduledClassesByDepartment:', error)
      return []
    }
  }

  /**
   * Get scheduled classes ordered by date for a specific dept/year/section
   */
  static async getScheduledClassesByDate(dept: string, year: string, section: string, peertutorsId?: string, facultyId?: string): Promise<ScheduledClassWithDetails[]> {
    try {
      const supabase = createClient()

      const normalizedYear = this.normalizeYear(year)
      const normalizedDept = dept.trim()
      const normalizedSection = section.trim()

      let query = supabase
        .from('scheduled_classes')
        .select(`
          *,
          class:classes!inner(
            id,
            subject_name,
            created_at
          )
        `)
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)
        .order('scheduled_date', { ascending: true })

      const filter = buildDepartmentFilter(normalizedDept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.ilike('dept', normalizedDept)
      }

      if (peertutorsId) {
        query = query.eq('peer_tutor_id', peertutorsId)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting scheduled classes by date:', error)
        return []
      }

      return data || []
    } catch (error) {
      logger.error('Error in getScheduledClassesByDate:', error)
      return []
    }
  }

  /**
   * Get occupied dates for a specific dept/year/section
   */
  static async getOccupiedDates(dept: string, year: string, section: string, facultyId?: string): Promise<string[]> {
    try {
      const supabase = createClient()

      const normalizedYear = this.normalizeYear(year)
      const normalizedDept = dept.trim()
      const normalizedSection = section.trim()

      let query = supabase
        .from('scheduled_classes')
        .select('scheduled_date')
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)

      const filter = buildDepartmentFilter(normalizedDept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.ilike('dept', normalizedDept)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting occupied dates:', error)
        return []
      }

      return (data || []).map(item => item.scheduled_date).filter(Boolean)
    } catch (error) {
      logger.error('Error in getOccupiedDates:', error)
      return []
    }
  }

  /**
   * Check if a date is available for a specific dept/year/section
   */
  static async isDateAvailable(scheduledDate: string, dept: string, year: string, section: string, excludeScheduledClassId?: string, facultyId?: string): Promise<boolean> {
    try {
      const supabase = createClient()

      const normalizedYear = this.normalizeYear(year)
      const normalizedDept = dept.trim()
      const normalizedSection = section.trim()

      let query = supabase
        .from('scheduled_classes')
        .select('id')
        .eq('scheduled_date', scheduledDate)
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)

      const filter = buildDepartmentFilter(normalizedDept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.ilike('dept', normalizedDept)
      }

      if (excludeScheduledClassId) {
        query = query.neq('id', excludeScheduledClassId)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error checking date availability:', error)
        return false
      }

      return (data || []).length === 0
    } catch (error) {
      logger.error('Error in isDateAvailable:', error)
      return false
    }
  }

  /**
   * Get unique subjects that have scheduled classes for a specific dept/year/section
   */
  static async getUniqueSubjectsWithSchedules(dept: string, year: string, section: string, facultyId?: string): Promise<string[]> {
    try {
      const supabase = createClient()

      const normalizedYear = this.normalizeYear(year)
      const normalizedDept = dept.trim()
      const normalizedSection = section.trim()

      let query = supabase
        .from('scheduled_classes')
        .select(`
          class:classes!inner(
            subject_name
          )
        `)
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)

      const filter = buildDepartmentFilter(normalizedDept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.ilike('dept', normalizedDept)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting unique subjects with schedules:', error)
        return []
      }

      // Get unique subject names
      const uniqueSubjects = [...new Set((data || []).map((item: { class: { subject_name: string } | { subject_name: string }[] }) => {
        const classData = Array.isArray(item.class) ? item.class[0] : item.class
        return classData?.subject_name
      }))].filter(Boolean)
      return uniqueSubjects
    } catch (error) {
      logger.error('Error in getUniqueSubjectsWithSchedules:', error)
      return []
    }
  }

  /**
   * Get all subjects (both scheduled and unscheduled) for a specific dept/year/section
   */
  static async getAllSubjects(dept: string, year: string, section: string, facultyId?: string): Promise<string[]> {
    try {
      const supabase = createClient()

      let query = supabase
        .from('classes')
        .select('subject_name')
        .eq('year', this.normalizeYear(year))
        .eq('section', section.trim())

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.eq('dept', dept)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting all subjects:', error)
        return []
      }

      // Get unique subject names
      const uniqueSubjects = [...new Set((data || []).map(item => item.subject_name))].filter(Boolean)
      return uniqueSubjects
    } catch (error) {
      logger.error('Error in getAllSubjects:', error)
      return []
    }
  }

  /**
   * Delete a scheduled class
   */
  static async deleteScheduledClass(scheduledClassId: string): Promise<boolean> {
    try {
      const supabase = createClient()

      const { error } = await supabase
        .from('scheduled_classes')
        .delete()
        .eq('id', scheduledClassId)

      if (error) {
        logger.error('Error deleting scheduled class:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in deleteScheduledClass:', error)
      return false
    }
  }

  /**
   * Update a scheduled class date
   */
  static async updateScheduledClassDate(scheduledClassId: string, newDate: string): Promise<boolean> {
    try {
      const supabase = createClient()

      const { error } = await supabase
        .from('scheduled_classes')
        .update({ scheduled_date: newDate })
        .eq('id', scheduledClassId)

      if (error) {
        logger.error('Error updating scheduled class date:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in updateScheduledClassDate:', error)
      return false
    }
  }

  /**
   * Get a single scheduled class by ID
   */
  static async getScheduledClassById(scheduledClassId: string): Promise<ScheduledClass | null> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('scheduled_classes')
        .select('*')
        .eq('id', scheduledClassId)
        .single()

      if (error) {
        logger.error('Error getting scheduled class by ID:', error)
        return null
      }

      return data
    } catch (error) {
      logger.error('Error in getScheduledClassById:', error)
      return null
    }
  }

  /**
   * Get scheduled class by class_id (fallback method)
   */
  static async getScheduledClassByClassId(classId: string): Promise<ScheduledClass | null> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('scheduled_classes')
        .select('*')
        .eq('class_id', classId)
        .order('created_at', { ascending: false })
        .limit(1)
        .single()

      if (error) {
        logger.error('Error getting scheduled class by class_id:', error)
        return null
      }

      return data
    } catch (error) {
      logger.error('Error in getScheduledClassByClassId:', error)
      return null
    }
  }

  /**
   * Get all scheduled classes for a specific class_id
   */
  static async getAllScheduledClassesByClassId(classId: string): Promise<ScheduledClass[]> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('scheduled_classes')
        .select('*')
        .eq('class_id', classId)
        .order('scheduled_date', { ascending: true })

      if (error) {
        logger.error('Error getting all scheduled classes by class_id:', error)
        return []
      }

      return data || []
    } catch (error) {
      logger.error('Error in getAllScheduledClassesByClassId:', error)
      return []
    }
  }

  /**
   * Update details for a scheduled class (topics, timing, link)
   */
  static async updateScheduledClassDetails(
    scheduledClassId: string,
    data: {
      topics?: string,
      start_time?: string,
      end_time?: string,
      link?: string,
      class_id?: string
    }
  ): Promise<boolean> {
    try {
      const supabase = createClient()

      logger.info('updateScheduledClassDetails called with:', { scheduledClassId, data })

      // First, verify the scheduled class exists
      const { data: existingClass, error: checkError } = await supabase
        .from('scheduled_classes')
        .select('id, topics, start_time, end_time, link, peer_tutor_id')
        .eq('id', scheduledClassId)
        .maybeSingle()

      if (checkError) {
        logger.error('Error checking existing scheduled class:', checkError)
        return false
      }

      if (!existingClass) {
        logger.error('Scheduled class not found with ID:', scheduledClassId)
        return false
      }

      logger.info('Found existing scheduled class:', existingClass)

      const updateData: Record<string, unknown> = {
        updated_at: new Date().toISOString()
      }

      if (data.topics !== undefined) {
        updateData.topics = data.topics.trim()
        updateData.topics_completed = data.topics.trim().length > 0
      }
      if (data.start_time !== undefined) updateData.start_time = data.start_time.trim() || null
      if (data.end_time !== undefined) updateData.end_time = data.end_time.trim() || null
      if (data.link !== undefined) updateData.link = data.link.trim() || null
      if (data.class_id !== undefined) updateData.class_id = data.class_id

      logger.info('Updating with data:', updateData)

      const { data: result, error, count } = await supabase
        .from('scheduled_classes')
        .update(updateData)
        .eq('id', scheduledClassId)
        .select()

      if (error) {
        logger.error('Error updating scheduled class details:', error)
        return false
      }

      logger.info('Update result:', { result, count, rowsAffected: result?.length || 0 })

      if (!result || result.length === 0) {
        logger.error('Update succeeded but no rows were affected. Scheduled class ID may not exist or RLS policy blocking update.')
        return false
      }

      logger.info('Successfully updated scheduled class:', result[0])
      return true
    } catch (error) {
      logger.error('Error in updateScheduledClassDetails:', error)
      return false
    }
  }

  /**
   * Update topics for a scheduled class
   */
  static async updateScheduledClassTopics(scheduledClassId: string, topics: string): Promise<boolean> {
    try {
      const supabase = createClient()

      const { error } = await supabase
        .from('scheduled_classes')
        .update({
          topics: topics,
          topics_completed: topics.trim().length > 0,
          updated_at: new Date().toISOString()
        })
        .eq('id', scheduledClassId)

      if (error) {
        logger.error('Error updating scheduled class topics:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in updateScheduledClassTopics:', error)
      return false
    }
  }

  /**
   * Update image link for a scheduled class
   */
  static async updateScheduledClassImageLink(scheduledClassId: string, imageLink: string): Promise<boolean> {
    try {
      const supabase = createClient()

      const { error } = await supabase
        .from('scheduled_classes')
        .update({
          image_link: imageLink,
          updated_at: new Date().toISOString()
        })
        .eq('id', scheduledClassId)

      if (error) {
        logger.error('Error updating scheduled class image link:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in updateScheduledClassImageLink:', error)
      return false
    }
  }

  /**
   * Update completion status for a scheduled class
   */
  static async updateScheduledClassCompletion(
    scheduledClassId: string,
    attendanceCompleted: boolean,
    topicsCompleted: boolean
  ): Promise<boolean> {
    try {
      const supabase = createClient()

      const completionStatus = attendanceCompleted && topicsCompleted ? 'completed' :
        (attendanceCompleted || topicsCompleted) ? 'pending' : 'not_started'

      const completedAt = completionStatus === 'completed' ? new Date().toISOString() : null

      const { error } = await supabase
        .from('scheduled_classes')
        .update({
          attendance_completed: attendanceCompleted,
          topics_completed: topicsCompleted,
          completion_status: completionStatus,
          completed_at: completedAt,
          updated_at: new Date().toISOString()
        })
        .eq('id', scheduledClassId)

      if (error) {
        logger.error('Error updating scheduled class completion:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in updateScheduledClassCompletion:', error)
      return false
    }
  }

  /**
   * Get completion status for a scheduled class
   */
  static async getScheduledClassCompletion(scheduledClassId: string): Promise<{
    attendance_completed: boolean
    topics_completed: boolean
    completion_status: 'not_started' | 'pending' | 'completed'
    completed_at: string | null
  } | null> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('scheduled_classes')
        .select('attendance_completed, topics_completed, completion_status, completed_at')
        .eq('id', scheduledClassId)
        .single()

      if (error) {
        logger.error('Error getting scheduled class completion:', error)
        return null
      }

      return data
    } catch (error) {
      logger.error('Error in getScheduledClassCompletion:', error)
      return null
    }
  }

  /**
   * Get peer tutor class status for faculty attendance monitoring
   */
  static async getpeertutorsClassStatus(dept: string, year: string, section: string, subject?: string, facultyId?: string): Promise<{
    completed: ScheduledClassWithDetails[]
    pending: ScheduledClassWithDetails[]
    upcoming: ScheduledClassWithDetails[]
  }> {
    try {
      const supabase = createClient()

      const normalizedYear = this.normalizeYear(year)
      const normalizedDept = dept.trim()
      const normalizedSection = section.trim()

      // Get all scheduled classes for the specified filters
      let query = supabase
        .from('scheduled_classes')
        .select(`
          *,
          class:classes!inner(
            id,
            subject_name,
            created_at,
            dept,
            year,
            section
          ),
          peer_tutor:peer_tutors!inner(
            id,
            name,
            email
          )
        `)

      const filter = buildDepartmentFilter(normalizedDept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      query = query
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)
        .order('scheduled_date', { ascending: true })

      // Add subject filter if provided
      if (subject) {
        query = query.eq('class.subject_name', subject)
      }

      const { data, error } = await query

      logger.info('Query result for peer tutor class status:', { dept, year, section, subject }, 'Data count:', data?.length || 0)

      if (error) {
        logger.error('Error getting peer tutor class status:', error)
        logger.error('Error details:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code
        })
        logger.error('Query filters:', { dept, year, section, subject })
        return { completed: [], pending: [], upcoming: [] }
      }

      const relevantClasses = data || []

      // Separate completed and pending classes
      const completed = relevantClasses.filter(cls => {
        // A class is considered completed if:
        // 1. completion_status is explicitly 'completed'
        // 2. Both attendance and topics are marked as completed
        // 3. completion_status is 'pending' but both attendance and topics are done
        return cls.completion_status === 'completed' ||
          (cls.attendance_completed && cls.topics_completed) ||
          (cls.completion_status === 'pending' && cls.attendance_completed && cls.topics_completed)
      })

      const pending = relevantClasses.filter(cls => {
        // A class is considered pending if:
        // 1. Not completed
        // 2. Scheduled date is today or in the past
        const isNotCompleted = (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))

        if (!isNotCompleted) return false

        // Check date - only include today or past dates
        if (!cls.scheduled_date) return true // Treat as pending if no date (safe fallback)

        try {
          const dateParts = cls.scheduled_date.split(/[-/]/)
          let classDate: Date
          if (dateParts.length === 3) {
            const year = parseInt(dateParts[0])
            const month = parseInt(dateParts[1]) - 1
            const day = parseInt(dateParts[2])
            classDate = new Date(year, month, day)
          } else {
            classDate = new Date(cls.scheduled_date)
          }
          classDate.setHours(0, 0, 0, 0)

          const today = new Date()
          today.setHours(0, 0, 0, 0)

          return classDate <= today
        } catch {
          return true // Fallback to include if date comparison fails
        }
      })

      const upcoming = relevantClasses.filter(cls => {
        const isNotCompleted = (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))

        if (!isNotCompleted) return false

        if (!cls.scheduled_date) return false

        try {
          const dateParts = cls.scheduled_date.split(/[-/]/)
          let classDate: Date
          if (dateParts.length === 3) {
            const year = parseInt(dateParts[0])
            const month = parseInt(dateParts[1]) - 1
            const day = parseInt(dateParts[2])
            classDate = new Date(year, month, day)
          } else {
            classDate = new Date(cls.scheduled_date)
          }
          classDate.setHours(0, 0, 0, 0)

          const today = new Date()
          today.setHours(0, 0, 0, 0)

          return classDate > today
        } catch {
          return false
        }
      })

      return { completed, pending, upcoming }
    } catch (error) {
      logger.error('Error in getpeertutorsClassStatus:', error)
      return { completed: [], pending: [], upcoming: [] }
    }
  }

  /**
   * Get peer tutor class status with date filtering
   */
  static async getpeertutorsClassStatusWithDate(dept: string, year: string, section: string, dateFilter: string, facultyId?: string): Promise<{
    completed: ScheduledClassWithDetails[]
    pending: ScheduledClassWithDetails[]
    upcoming: ScheduledClassWithDetails[]
  }> {
    try {
      const supabase = createClient()

      // Determine the target date
      let targetDate: Date
      let dateString: string

      if (dateFilter === 'today') {
        targetDate = new Date()
        targetDate.setHours(0, 0, 0, 0)
        dateString = targetDate.toISOString().split('T')[0]
      } else {
        // Handle custom date - ensure it's in YYYY-MM-DD format
        targetDate = new Date(dateFilter)
        targetDate.setHours(0, 0, 0, 0)
        dateString = targetDate.toISOString().split('T')[0]
      }

      logger.info('Date filter processing:', {
        originalDateFilter: dateFilter,
        targetDate: targetDate.toISOString(),
        dateString: dateString
      })

      const normalizedYear = this.normalizeYear(year)
      const normalizedDept = dept.trim()
      const normalizedSection = section.trim()

      // Get all scheduled classes for the specified filters
      let query = supabase
        .from('scheduled_classes')
        .select(`
          *,
          class:classes!inner(
            id,
            subject_name,
            created_at,
            dept,
            year,
            section
          ),
          peer_tutor:peer_tutors!inner(
            id,
            name,
            email
          )
        `)

      const filter = buildDepartmentFilter(normalizedDept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      query = query
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)
        .eq('scheduled_date', dateString)
        .order('scheduled_date', { ascending: true })

      const { data, error } = await query

      logger.info('Query result for peer tutor class status with date:', { dept, year, section, dateFilter }, 'Data count:', data?.length || 0)

      if (error) {
        logger.error('Error getting peer tutor class status with date:', error)
        return { completed: [], pending: [], upcoming: [] }
      }

      const relevantClasses = data || []

      // Separate completed and pending classes
      const completed = relevantClasses.filter(cls => {
        // A class is considered completed if:
        // 1. completion_status is explicitly 'completed'
        // 2. Both attendance and topics are marked as completed
        // 3. completion_status is 'pending' but both attendance and topics are done
        return cls.completion_status === 'completed' ||
          (cls.attendance_completed && cls.topics_completed) ||
          (cls.completion_status === 'pending' && cls.attendance_completed && cls.topics_completed)
      })

      const pending = relevantClasses.filter(cls => {
        // A class is considered pending if:
        // 1. completion_status is 'pending' and not both attendance and topics are done
        // 2. completion_status is 'not_started'
        // 3. completion_status is null/undefined but not both attendance and topics are done
        return (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))
      })

      return { completed, pending, upcoming: [] }
    } catch (error) {
      logger.error('Error in getpeertutorsClassStatusWithDate:', error)
      return { completed: [], pending: [], upcoming: [] }
    }
  }

  /**
   * Get peer tutor class status by year only (all sections, all dates)
   */
  static async getpeertutorsClassStatusByYear(dept: string, year: string, facultyId?: string): Promise<{
    completed: ScheduledClassWithDetails[]
    pending: ScheduledClassWithDetails[]
    upcoming: ScheduledClassWithDetails[]
  }> {
    try {
      const supabase = createClient()

      // Get all scheduled classes for the specified year
      let query = supabase
        .from('scheduled_classes')
        .select(`
          *,
          class:classes!inner(
            id,
            subject_name,
            created_at,
            dept,
            year,
            section
          ),
          peer_tutor:peer_tutors!inner(
            id,
            name,
            email
          )
        `)

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      query = query
        .eq('year', year)
        .order('scheduled_date', { ascending: true })

      const { data, error } = await query

      logger.info('Query result for peer tutor class status by year:', { dept, year }, 'Data count:', data?.length || 0)

      if (error) {
        logger.error('Error getting peer tutor class status by year:', error)
        return { completed: [], pending: [], upcoming: [] }
      }

      const relevantClasses = data || []

      // Separate completed and pending classes
      const completed = relevantClasses.filter(cls => {
        return cls.completion_status === 'completed' ||
          (cls.attendance_completed && cls.topics_completed) ||
          (cls.completion_status === 'pending' && cls.attendance_completed && cls.topics_completed)
      })

      const pending = relevantClasses.filter(cls => {
        const isNotCompleted = (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))

        if (!isNotCompleted) return false

        // Check date - only include today or past dates
        if (!cls.scheduled_date) return true

        try {
          const dateParts = cls.scheduled_date.split(/[-/]/)
          let classDate: Date
          if (dateParts.length === 3) {
            const year = parseInt(dateParts[0])
            const month = parseInt(dateParts[1]) - 1
            const day = parseInt(dateParts[2])
            classDate = new Date(year, month, day)
          } else {
            classDate = new Date(cls.scheduled_date)
          }
          classDate.setHours(0, 0, 0, 0)

          const today = new Date()
          today.setHours(0, 0, 0, 0)

          return classDate <= today
        } catch {
          return true
        }
      })
      
      const upcoming = relevantClasses.filter(cls => {
        const isNotCompleted = (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))

        if (!isNotCompleted) return false

        if (!cls.scheduled_date) return false

        try {
          const dateParts = cls.scheduled_date.split(/[-/]/)
          let classDate: Date
          if (dateParts.length === 3) {
            const year = parseInt(dateParts[0])
            const month = parseInt(dateParts[1]) - 1
            const day = parseInt(dateParts[2])
            classDate = new Date(year, month, day)
          } else {
            classDate = new Date(cls.scheduled_date)
          }
          classDate.setHours(0, 0, 0, 0)

          const today = new Date()
          today.setHours(0, 0, 0, 0)

          return classDate > today
        } catch {
          return false
        }
      })

      return { completed, pending, upcoming }
    } catch (error) {
      logger.error('Error in getpeertutorsClassStatusByYear:', error)
      return { completed: [], pending: [], upcoming: [] }
    }
  }

  /**
   * Get peer tutor class status by year and date (all sections)
   */
  static async getpeertutorsClassStatusByYearAndDate(dept: string, year: string, dateFilter: string, facultyId?: string): Promise<{
    completed: ScheduledClassWithDetails[]
    pending: ScheduledClassWithDetails[]
    upcoming: ScheduledClassWithDetails[]
  }> {
    try {
      const supabase = createClient()

      // Determine the target date
      let targetDate: Date
      let dateString: string

      if (dateFilter === 'today') {
        targetDate = new Date()
        targetDate.setHours(0, 0, 0, 0)
        dateString = targetDate.toISOString().split('T')[0]
      } else {
        // Handle custom date - ensure it's in YYYY-MM-DD format
        targetDate = new Date(dateFilter)
        targetDate.setHours(0, 0, 0, 0)
        dateString = targetDate.toISOString().split('T')[0]
      }

      logger.info('Date filter processing (year+date):', {
        originalDateFilter: dateFilter,
        targetDate: targetDate.toISOString(),
        dateString: dateString
      })

      // Get all scheduled classes for the specified year and date
      let query = supabase
        .from('scheduled_classes')
        .select(`
          *,
          class:classes!inner(
            id,
            subject_name,
            created_at,
            dept,
            year,
            section
          ),
          peer_tutor:peer_tutors!inner(
            id,
            name,
            email
          )
        `)

      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      query = query
        .eq('year', year)
        .eq('scheduled_date', dateString)
        .order('scheduled_date', { ascending: true })

      const { data, error } = await query

      logger.info('Query result for peer tutor class status by year and date:', { dept, year, dateFilter }, 'Data count:', data?.length || 0)

      if (error) {
        logger.error('Error getting peer tutor class status by year and date:', error)
        return { completed: [], pending: [], upcoming: [] }
      }

      const relevantClasses = data || []

      // Separate completed and pending classes
      const completed = relevantClasses.filter(cls => {
        return cls.completion_status === 'completed' ||
          (cls.attendance_completed && cls.topics_completed) ||
          (cls.completion_status === 'pending' && cls.attendance_completed && cls.topics_completed)
      })

      const pending = relevantClasses.filter(cls => {
        return (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))
      })

      return { completed, pending, upcoming: [] }
    } catch (error) {
      logger.error('Error in getpeertutorsClassStatusByYearAndDate:', error)
      return { completed: [], pending: [], upcoming: [] }
    }
  }

  /**
   * Get all classes for a department (when no filters are selected)
   */
  static async getAllClassesForDepartment(dept: string, facultyId?: string): Promise<{ 
    completed: ScheduledClassWithDetails[], 
    pending: ScheduledClassWithDetails[],
    upcoming: ScheduledClassWithDetails[] 
  }> {
    try {
      const supabase = createClient()

      logger.info('Getting all classes for department:', dept, 'facultyId:', facultyId)

      // Validate department parameter
      if ((!dept || typeof dept !== 'string' || dept.trim() === '') && !facultyId) {
        logger.error('Invalid department parameter:', dept)
        return { completed: [], pending: [], upcoming: [] }
      }

      // Query scheduled classes matching dept name or faculty department UUID
      let query = supabase.from('scheduled_classes').select('*')
      const filter = buildDepartmentFilter(dept, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data: scheduledClasses, error: scheduledError } = await query
        .order('scheduled_date', { ascending: false })

      if (scheduledError) {
        logger.error('Error getting scheduled classes for department:', scheduledError)
        logger.error('Error details:', {
          message: scheduledError.message || 'Unknown error',
          details: scheduledError.details || 'No details available',
          hint: scheduledError.hint || 'No hint available',
          code: scheduledError.code || 'No code available'
        })

        // Check if it's a table not found error
        if (scheduledError.code === '42P01' || scheduledError.message?.includes('relation') || scheduledError.message?.includes('does not exist')) {
          logger.error('Table "scheduled_classes" may not exist or be accessible')
        }

        return { completed: [], pending: [], upcoming: [] }
      }

      if (!scheduledClasses || scheduledClasses.length === 0) {
        logger.info('No scheduled classes found for department:', dept)
        return { completed: [], pending: [], upcoming: [] }
      }

      logger.info('Found scheduled classes:', scheduledClasses.length)

      // Get unique class IDs and peer tutor IDs
      const classIds = [...new Set(scheduledClasses.map(sc => sc.class_id))]
      const peertutorsIds = [...new Set(scheduledClasses.map(sc => sc.peer_tutor_id))]

      // Get class details
      const { data: classes, error: classesError } = await supabase
        .from('classes')
        .select('id, subject_name, dept, year, section, created_at')
        .in('id', classIds)

      if (classesError) {
        logger.error('Error getting class details:', classesError)
        return { completed: [], pending: [], upcoming: [] }
      }

      // Get peer tutor details
      const { data: peerTutor, error: tutorsError } = await supabase
        .from('peer_tutors')
        .select('id, name, email')
        .in('id', peertutorsIds)

      if (tutorsError) {
        logger.error('Error getting peer tutor details:', tutorsError)
        return { completed: [], pending: [], upcoming: [] }
      }

      // Create lookup maps
      const classMap = new Map(classes?.map(c => [c.id, c]) || [])
      const tutorMap = new Map(peerTutor?.map(t => [t.id, t]) || [])

      // Combine the data
      const enrichedClasses: ScheduledClassWithDetails[] = scheduledClasses.map(sc => ({
        ...sc,
        class: classMap.get(sc.class_id) || {
          id: sc.class_id,
          subject_name: 'Unknown Subject',
          dept: sc.dept,
          year: sc.year,
          section: sc.section,
          created_at: new Date().toISOString()
        },
        peer_tutor: tutorMap.get(sc.peer_tutor_id) || {
          id: sc.peer_tutor_id,
          name: 'Unknown Tutor',
          email: 'unknown@email.com'
        }
      }))

      const relevantClasses = enrichedClasses

      // Separate completed and pending classes
      const completed = relevantClasses.filter(cls => {
        // A class is considered completed if:
        // 1. completion_status is explicitly 'completed'
        // 2. Both attendance and topics are marked as completed
        // 3. completion_status is 'pending' but both attendance and topics are done
        return cls.completion_status === 'completed' ||
          (cls.attendance_completed && cls.topics_completed) ||
          (cls.completion_status === 'pending' && cls.attendance_completed && cls.topics_completed)
      })

      const pending = relevantClasses.filter(cls => {
        // A class is considered pending if:
        // 1. Not completed
        // 2. Scheduled date is today or in the past
        const isNotCompleted = (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))

        if (!isNotCompleted) return false

        // Check date - only include today or past dates
        if (!cls.scheduled_date) return true // Treat as pending if no date (safe fallback)

        try {
          const dateParts = cls.scheduled_date.split(/[-/]/)
          let classDate: Date
          if (dateParts.length === 3) {
            const year = parseInt(dateParts[0])
            const month = parseInt(dateParts[1]) - 1
            const day = parseInt(dateParts[2])
            classDate = new Date(year, month, day)
          } else {
            classDate = new Date(cls.scheduled_date)
          }
          classDate.setHours(0, 0, 0, 0)

          const today = new Date()
          today.setHours(0, 0, 0, 0)

          return classDate <= today
        } catch {
          return true // Fallback to include if date comparison fails
        }
      })



      const upcoming = relevantClasses.filter(cls => {
        const isNotCompleted = (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))

        if (!isNotCompleted) return false

        if (!cls.scheduled_date) return false

        try {
          const dateParts = cls.scheduled_date.split(/[-/]/)
          let classDate: Date
          if (dateParts.length === 3) {
            const year = parseInt(dateParts[0])
            const month = parseInt(dateParts[1]) - 1
            const day = parseInt(dateParts[2])
            classDate = new Date(year, month, day)
          } else {
            classDate = new Date(cls.scheduled_date)
          }
          classDate.setHours(0, 0, 0, 0)

          const today = new Date()
          today.setHours(0, 0, 0, 0)

          return classDate > today
        } catch {
          return false
        }
      })

      logger.info('Processed classes - Completed:', completed.length, 'Pending:', pending.length, 'Upcoming:', upcoming.length)
      return { completed, pending, upcoming }
    } catch (error) {
      logger.error('Error in getAllClassesForDepartment:', error)
      logger.error('Error type:', typeof error)
      logger.error('Error message:', error instanceof Error ? error.message : 'Unknown error')
      logger.error('Department parameter:', dept)
      return { completed: [], pending: [], upcoming: [] }
    }
  }

  /**
   * Get class statistics for a specific peer tutor
   * Only counts classes from the day after the peer tutor was created
   */
  static async getpeertutorsClassStats(peertutorsId: string, deptName?: string, facultyId?: string): Promise<{
    totalClasses: number
    completedClasses: number
    pendingClasses: number
    upcomingClasses: number
    overdueClasses: number
  }> {
    try {
      const supabase = createClient()

      // Get all scheduled classes for this peer tutor within the active department if provided
      let query = supabase
        .from('scheduled_classes')
        .select('*')
        .eq('peer_tutor_id', peertutorsId)

      const filter = buildDepartmentFilter(deptName, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data: scheduledClasses, error } = await query

      if (error) {
        logger.error('Error getting peer tutor class stats:', error)
        return { totalClasses: 0, completedClasses: 0, pendingClasses: 0, upcomingClasses: 0, overdueClasses: 0 }
      }

      if (!scheduledClasses || scheduledClasses.length === 0) {
        return { totalClasses: 0, completedClasses: 0, pendingClasses: 0, upcomingClasses: 0, overdueClasses: 0 }
      }

      // Total classes allocated should include ALL scheduled classes (past, present, and future)
      // from the day after the peer tutor was created
      const totalClasses = scheduledClasses.length

      // For completed/pending counts, we consider all classes assigned to the tutor (past, present, and future)
      const relevantClasses = scheduledClasses

      // Count completed and pending classes
      const scheduledCompletedClasses = relevantClasses.filter(cls => {
        return cls.completion_status === 'completed' ||
          (cls.attendance_completed && cls.topics_completed) ||
          (cls.completion_status === 'pending' && cls.attendance_completed && cls.topics_completed)
      }).length

      // Total completed classes = scheduled completed only (excluding additional classes for dashboard cards)
      const completedClasses = scheduledCompletedClasses

      const pendingClassesList = relevantClasses.filter(cls => {
        return (cls.completion_status === 'pending' && !(cls.attendance_completed && cls.topics_completed)) ||
          cls.completion_status === 'not_started' ||
          (!cls.completion_status && !(cls.attendance_completed && cls.topics_completed))
      })

      const pendingClasses = pendingClassesList.length

      // Calculate Upcoming and Overdue (User's definition of "Pending")
      const today = new Date()
      today.setHours(0, 0, 0, 0)

      let upcomingClasses = 0
      let overdueClasses = 0

      pendingClassesList.forEach(cls => {
        if (!cls.scheduled_date) {
          overdueClasses++ // Default to overdue if no date? or ignore? treating as overdue/pending seems safer
          return
        }

        const classDate = new Date(cls.scheduled_date)
        classDate.setHours(0, 0, 0, 0)

        // User rule: 
        // Upcoming = scheduled_date > today (Tomorrow onwards)
        // Pending (Overdue) = scheduled_date <= today (Today or Past)

        if (classDate.getTime() >= today.getTime()) {
          upcomingClasses++
        } else {
          overdueClasses++
        }
      })

      return {
        totalClasses, // Include all classes (past, present, future)
        completedClasses,
        pendingClasses, // Existing Total Pending
        upcomingClasses, // New Split: Upcoming
        overdueClasses   // New Split: Pending/Overdue
      }
    } catch (error) {
      logger.error('Error in getpeertutorsClassStats:', error)
      return { totalClasses: 0, completedClasses: 0, pendingClasses: 0, upcomingClasses: 0, overdueClasses: 0 }
    }
  }

  /**
   * Get scheduled class count for a specific class
   */
  static async getScheduledClassCount(classId: string): Promise<number> {
    try {
      const supabase = createClient()

      const { data, error } = await supabase
        .from('scheduled_classes')
        .select('id')
        .eq('class_id', classId)

      if (error) {
        logger.error('Error getting scheduled class count:', error)
        return 0
      }

      return data?.length || 0
    } catch (error) {
      logger.error('Error in getScheduledClassCount:', error)
      return 0
    }
  }

  /**
   * Get scheduled class counts for all classes in a single query
   * Returns a map of class_id -> count
   */
  static async getAllScheduledClassCounts(facultyId?: string, deptName?: string): Promise<Record<string, number>> {
    try {
      const supabase = createClient()

      let query = supabase
        .from('scheduled_classes')
        .select('class_id')

      const filter = buildDepartmentFilter(deptName, facultyId)
      if (filter) {
        query = query.or(filter)
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error getting all scheduled class counts:', error)
        return {}
      }

      if (!data) return {}

      // Aggregate counts by class_id
      const counts: Record<string, number> = {}
      data.forEach(item => {
        counts[item.class_id] = (counts[item.class_id] || 0) + 1
      })

      return counts
    } catch (error) {
      logger.error('Error in getAllScheduledClassCounts:', error)
      return {}
    }
  }

  /**
   * Get all peer tutors allocated to a specific scheduled class
   */
  static async getpeerTutorForScheduledClass(classId: string, dept: string, year: string, section: string, facultyId?: string): Promise<{
    id: string
    name: string
    email: string
  }[]> {
    try {
      const supabase = createClient()

      const normalizedYear = this.normalizeYear(year)
      const normalizedDept = dept.trim()
      const normalizedSection = section.trim()

      // Get all scheduled classes for this class_id, batch, year, section
      let query = supabase
        .from('scheduled_classes')
        .select(`
          peer_tutor_id,
          peer_tutor:peer_tutors!inner(
            id,
            name,
            email
          )
        `)
        .eq('class_id', classId)
        .eq('year', normalizedYear)
        .eq('section', normalizedSection)

      const filter = buildDepartmentFilter(normalizedDept, facultyId)
      if (filter) {
        query = query.or(filter)
      } else {
        query = query.ilike('dept', normalizedDept)
      }

      const { data: scheduledClasses, error } = await query

      if (error) {
        logger.error('Error getting peer tutors for scheduled class:', error)
        return []
      }

      // Extract unique peer tutors
      // Extract unique peer tutors
      const peerTutor = (scheduledClasses || []).map((sc: { peer_tutor: { id: string, name: string, email: string } | { id: string, name: string, email: string }[] }) => {
        return Array.isArray(sc.peer_tutor) ? sc.peer_tutor[0] : sc.peer_tutor
      }).filter(Boolean)

      // Remove duplicates based on ID
      const uniquepeerTutor = peerTutor.filter((tutor: { id: string }, index: number, self: { id: string }[]) =>
        index === self.findIndex((t) => t.id === tutor.id)
      )

      return uniquepeerTutor
    } catch (error) {
      logger.error('Error in getpeerTutorForScheduledClass:', error)
      return []
    }
  }

  /**
   * Get all scheduled classes for a specific session (class_id + date)
   * Includes peer tutor details, attendance counts, and subject info
   */
  static async getScheduledClassesForSession(classId: string, date: string): Promise<{
    scheduledClasses: ScheduledClassWithDetails[],
    subjectName: string
  }> {
    try {
      const supabase = createClient()

      // 1. Get scheduled classes with peer tutor and class details
      const { data: scheduledClasses, error } = await supabase
        .from('scheduled_classes')
        .select(`
          *,
          peer_tutor:peer_tutors(
            id,
            name,
            email
          ),
          class:classes(
            subject_name
          )
        `)
        .eq('class_id', classId)
        .eq('scheduled_date', date)

      if (error) {
        logger.error('Error getting scheduled classes for session:', error)
        return { scheduledClasses: [], subjectName: '' }
      }

      if (!scheduledClasses || scheduledClasses.length === 0) {
        return { scheduledClasses: [], subjectName: '' }
      }

      const subjectName = scheduledClasses[0]?.class?.subject_name || ''

      // 2. Get attendance data for all these scheduled classes
      const scheduledClassIds = scheduledClasses.map(sc => sc.id)

      const { data: attendanceData, error: attendanceError } = await supabase
        .from('attendance')
        .select(`
          scheduled_class_id, 
          status,
          student_id,
          peer_students(name, email)
        `)
        .in('scheduled_class_id', scheduledClassIds)

      logger.info('getScheduledClassesForSession debug:', {
        classId,
        date,
        foundScheduledClasses: scheduledClasses.length,
        scheduledClassIds,
      })

      if (attendanceError) {
        logger.error('Error getting attendance for session:', attendanceError)
      } else {
         logger.info('getScheduledClassesForSession attendance data:', {
            count: attendanceData?.length || 0,
            sample: attendanceData?.slice(0, 3)
         })
      }

      // 3. Get total assigned students for each peer tutor (for denominator)
      const peertutorsIds = scheduledClasses.map(sc => sc.peer_tutor_id).filter(id => id)

      // We need to know the total count of students assigned to each peer tutor
      // Grouped by peer tutor
      const { data: peerStudents } = await supabase
        .from('peer_students')
        .select('assigned_peer_tutor_id')
        .in('assigned_peer_tutor_id', peertutorsIds)
        .eq('peer_tutor', false)

      // Process and merge data
      const processedClasses = scheduledClasses.map(sc => {
        // Filter attendance for this specific scheduled class
        const classAttendance = attendanceData?.filter(a => a.scheduled_class_id === sc.id) || []

        // Calculate counts
        const presentCount = classAttendance.filter(a => a.status === 'present').length

        // Calculate total students assigned to this tutor
        const totalStudents = peerStudents?.filter(s => s.assigned_peer_tutor_id === sc.peer_tutor_id).length || 0

        // Map attendance records to the format expected by UI
        const studentRecords = classAttendance.map(a => ({
            student_id: a.student_id,
            student_name: Array.isArray(a.peer_students) ? (a.peer_students[0] as { name: string })?.name : (a.peer_students as { name: string })?.name || 'Unknown',
            student_email: Array.isArray(a.peer_students) ? (a.peer_students[0] as { email: string })?.email : (a.peer_students as { email: string })?.email || 'Unknown',
            status: a.status
        }))

        // Determine status
        let status = 'upcoming'
        if (sc.completion_status) {
          // Mapping DB status to UI status if needed, or use directly if they match
          status = sc.completion_status
        } else {
          // Fallback logic
          if (sc.attendance_completed && sc.topics_completed) status = 'completed'
          else if (sc.attendance_completed || sc.topics_completed) status = 'pending'
          else status = 'upcoming'
        }

        logger.info(`Processed Scheduled Class ${sc.id}:`, {
            peerTutor: (sc.peer_tutor as { name?: string })?.name,
            totalStudents,
            presentCount,
            recordCount: studentRecords.length,
            firstRecordStatus: studentRecords[0]?.status
        })

        return {
          ...sc,
          id: sc.id,
          peer_tutor: sc.peer_tutor,
          status: status,
          topics: sc.topics,
          link: sc.link,
          student_attendance_count: presentCount,
          total_students: totalStudents,
          student_records: studentRecords,
          attendance_completed: sc.attendance_completed,
          topics_completed: sc.topics_completed
        }
      })

      return { scheduledClasses: processedClasses, subjectName }

    } catch (error) {
      logger.error('Error in getScheduledClassesForSession:', error)
      return { scheduledClasses: [], subjectName: '' }
    }
  }
}
