import { createClient } from '@/lib/supabase/client'
import { logger } from '@/lib/logger'
import type { SupabaseClient } from '@supabase/supabase-js'
import { peertutors } from '../services/peerTutorService'
import { getEmailVariants } from '@/lib/utils/emailUtils'

export class peertutorsAuthService {
  /**
   * Check if a user has at least one active-batch peer tutor allocation
   */
  static async ispeertutors(email: string, supabaseClient?: SupabaseClient): Promise<boolean> {
    const activeAllocations = await this.getAllpeertutorsByEmail(email, supabaseClient, false)
    return activeAllocations.length > 0
  }

  /**
   * Check if user has any peer tutor record (even if currently in an inactive batch)
   */
  static async hasAnyPeerTutorAllocation(email: string, supabaseClient?: SupabaseClient): Promise<boolean> {
    const allAllocations = await this.getAllpeertutorsByEmail(email, supabaseClient, true)
    return allAllocations.length > 0
  }

  /**
   * Get peer tutor information by email (newest active batch first)
   */
  static async getpeertutorsByEmail(email: string, supabaseClient?: SupabaseClient): Promise<peertutors | null> {
    const activeAllocations = await this.getAllpeertutorsByEmail(email, supabaseClient, false)
    return activeAllocations[0] || null
  }

  /**
   * Get all peer tutor allocations for a user by email.
   * By default filters to active batches only and orders newly created active batches first.
   */
  static async getAllpeertutorsByEmail(
    email: string,
    supabaseClient?: SupabaseClient,
    includeInactive: boolean = false
  ): Promise<peertutors[]> {
    try {
      const supabase = supabaseClient || createClient()
      const cleanEmail = (email || '').trim().toLowerCase()
      if (!cleanEmail) return []

      const variants = getEmailVariants(cleanEmail)
      const orFilter = variants.map(v => `email.ilike.${v}`).join(',')

      const [{ data, error }, { data: deptRows }] = await Promise.all([
        supabase
          .from('peer_tutors')
          .select('*')
          .or(orFilter)
          .order('created_at', { ascending: false }),
        supabase
          .from('departments')
          .select('id, name, is_active, created_at')
      ])

      if (error) {
        logger.error('Error getting all peer tutors for email:', {
          message: error.message,
          code: error.code,
          email
        })
        return []
      }

      const deptById = new Map<string, { id: string; name: string; is_active?: boolean; created_at?: string }>()
      const deptByName = new Map<string, { id: string; name: string; is_active?: boolean; created_at?: string }>()
      for (const d of deptRows || []) {
        deptById.set(d.id, d)
        if (d.name) deptByName.set(d.name.trim().toLowerCase(), d)
      }

      const resolveDept = (t: peertutors) =>
        (t.faculty_id ? deptById.get(t.faculty_id) : undefined) ||
        (t.dept ? deptByName.get(t.dept.trim().toLowerCase()) : undefined)

      const filtered = includeInactive
        ? (data || [])
        : (data || []).filter((t) => {
            const dept = resolveDept(t)
            return dept ? dept.is_active !== false : true
          })

      // Always keep the newly created batch first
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
      logger.error('Error in getAllpeertutorsByEmail:', {
        error: error instanceof Error ? error.message : String(error),
        email
      })
      return []
    }
  }
}
