export interface Notification {
  id: string
  created_at: string
  title: string
  sender_id: string
  department_id?: string | null
  recipient_email: string
  is_read: boolean
  read_at: string | null
}

export interface CreateNotificationParams {
  title: string
  sender_id: string
  department_id?: string
  recipient_emails: string[]
}

import { createClient } from '@/lib/supabase/client'
import { logger } from '@/lib/logger'
import { isMissingSchemaError, isValidUUID } from '@/lib/utils/departmentFilter'

export class NotificationService {
  private static supabase = createClient()

  /**
   * Send notification to one or more peer tutors
   */
  static async sendNotification(params: CreateNotificationParams): Promise<boolean> {
    try {
      const baseNotifications = params.recipient_emails.map(recipientEmail => ({
        title: params.title,
        sender_id: params.sender_id,
        recipient_email: recipientEmail,
        is_read: false
      }))

      const extendedNotifications = isValidUUID(params.department_id)
        ? baseNotifications.map(n => ({ ...n, department_id: params.department_id }))
        : baseNotifications

      logger.info('Sending notifications:', extendedNotifications)

      let { error } = await this.supabase
        .from('notifications')
        .insert(extendedNotifications)

      if (error && isValidUUID(params.department_id) && isMissingSchemaError(error)) {
        const retry = await this.supabase
          .from('notifications')
          .insert(baseNotifications)
        error = retry.error
      }

      if (error) {
        logger.error('Error sending notification:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in sendNotification:', error)
      return false
    }
  }

  /**
   * Get all notifications for a peer tutor (optionally scoped to a batch)
   */
  static async getNotificationsByRecipient(recipientEmail: string, departmentId?: string): Promise<Notification[]> {
    if (!recipientEmail) return []

    try {
      let query = this.supabase
        .from('notifications')
        .select('*')
        .eq('recipient_email', recipientEmail)
        .order('created_at', { ascending: false })

      if (isValidUUID(departmentId)) {
        const { data, error } = await query.eq('department_id', departmentId)
        if (!error) return data || []
        if (!isMissingSchemaError(error)) {
          logger.error('Error fetching notifications:', error)
          return []
        }
        // Fallback if department_id column isn't migrated yet
        query = this.supabase
          .from('notifications')
          .select('*')
          .eq('recipient_email', recipientEmail)
          .order('created_at', { ascending: false })
      }

      const { data, error } = await query

      if (error) {
        logger.error('Error fetching notifications:', error)
        return []
      }

      return data || []
    } catch (error) {
      logger.error('Error in getNotificationsByRecipient:', error)
      return []
    }
  }

  /**
   * Get unread notification count for a peer tutor (optionally scoped to a batch)
   */
  static async getUnreadCount(recipientEmail: string, departmentId?: string): Promise<number> {
    if (!recipientEmail) return 0

    try {
      if (isValidUUID(departmentId)) {
        const { count, error } = await this.supabase
          .from('notifications')
          .select('*', { count: 'exact', head: true })
          .eq('recipient_email', recipientEmail)
          .eq('is_read', false)
          .eq('department_id', departmentId)

        if (!error) return count || 0
        if (!isMissingSchemaError(error)) {
          logger.error('Error fetching unread count:', error)
          return 0
        }
      }

      const { count, error } = await this.supabase
        .from('notifications')
        .select('*', { count: 'exact', head: true })
        .eq('recipient_email', recipientEmail)
        .eq('is_read', false)

      if (error) {
        logger.error('Error fetching unread count:', error)
        return 0
      }

      return count || 0
    } catch (error) {
      logger.error('Error in getUnreadCount:', error)
      return 0
    }
  }

  /**
   * Mark a notification as read
   */
  static async markAsRead(notificationId: string): Promise<boolean> {
    try {
      const { error } = await this.supabase
        .from('notifications')
        .update({
          is_read: true,
          read_at: new Date().toISOString()
        })
        .eq('id', notificationId)

      if (error) {
        logger.error('Error marking notification as read:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in markAsRead:', error)
      return false
    }
  }

  /**
   * Mark all notifications as read for a peer tutor (optionally scoped to a batch)
   */
  static async markAllAsRead(recipientEmail: string, departmentId?: string): Promise<boolean> {
    try {
      if (isValidUUID(departmentId)) {
        const { error } = await this.supabase
          .from('notifications')
          .update({
            is_read: true,
            read_at: new Date().toISOString()
          })
          .eq('recipient_email', recipientEmail)
          .eq('is_read', false)
          .eq('department_id', departmentId)

        if (!error) return true
        if (!isMissingSchemaError(error)) {
          logger.error('Error marking all as read:', error)
          return false
        }
      }

      const { error } = await this.supabase
        .from('notifications')
        .update({
          is_read: true,
          read_at: new Date().toISOString()
        })
        .eq('recipient_email', recipientEmail)
        .eq('is_read', false)

      if (error) {
        logger.error('Error marking all as read:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in markAllAsRead:', error)
      return false
    }
  }

  /**
   * Delete a notification
   */
  static async deleteNotification(notificationId: string): Promise<boolean> {
    try {
      const { error } = await this.supabase
        .from('notifications')
        .delete()
        .eq('id', notificationId)

      if (error) {
        logger.error('Error deleting notification:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in deleteNotification:', error)
      return false
    }
  }

  /**
   * Delete all notifications for a peer tutor (optionally scoped to a batch)
   */
  static async deleteAllNotifications(recipientEmail: string, departmentId?: string): Promise<boolean> {
    try {
      if (isValidUUID(departmentId)) {
        const { error } = await this.supabase
          .from('notifications')
          .delete()
          .eq('recipient_email', recipientEmail)
          .eq('department_id', departmentId)

        if (!error) return true
        if (!isMissingSchemaError(error)) {
          logger.error('Error deleting all notifications:', error)
          return false
        }
      }

      const { error } = await this.supabase
        .from('notifications')
        .delete()
        .eq('recipient_email', recipientEmail)

      if (error) {
        logger.error('Error deleting all notifications:', error)
        return false
      }

      return true
    } catch (error) {
      logger.error('Error in deleteAllNotifications:', error)
      return false
    }
  }
}
