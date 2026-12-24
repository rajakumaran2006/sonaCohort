import { MicrosoftUser } from '@/lib/types'
import { createClient } from '@/lib/supabase/client'
import { NotificationService } from '@/lib/utils/notificationService'
import {
  clearClientAuthStorage,
  getLoginMethodCookie,
  isProtectedPath,
  SESSION_EXPIRED_MESSAGE,
  setSessionExpiredNotice,
} from '@/lib/auth/sessionCleanup'
import { logger } from '@/lib/logger'

export class MicrosoftConnectRequiredError extends Error {
  constructor(message = 'Please connect your Microsoft session to access the college directory.') {
    super(message)
    this.name = 'MicrosoftConnectRequiredError'
  }
}

export interface MicrosoftSessionStatus {
  connected: boolean
  needsConnect: boolean
  sessionExpired?: boolean
  msEmail?: string
  source?: string
}

interface TokenFetchResult {
  accessToken: string
  source?: string
}

export class MicrosoftGraphService {
  private static isExpiring = false

  /**
   * Check whether a Microsoft Graph token is currently available for this user
   * without triggering logout when a password-authenticated user simply hasn't
   * linked a Microsoft session yet.
   */
  static async getSessionStatus(
    purpose: 'directory' | 'mail' = 'directory'
  ): Promise<MicrosoftSessionStatus> {
    try {
      const response = await fetch(`/api/microsoft/token?purpose=${purpose}&check=1`)
      const data = await response.json()

      if (response.ok && data.accessToken) {
        return {
          connected: true,
          needsConnect: false,
          msEmail: data.msEmail,
          source: data.source,
        }
      }

      if (data.sessionExpired || (response.status === 401 && data.requiresReauth)) {
        await this.handleTokenExpiration()
        return { connected: false, needsConnect: false, sessionExpired: true }
      }

      if (data.needsMicrosoftConnect) {
        return { connected: false, needsConnect: true }
      }

      return { connected: false, needsConnect: getLoginMethodCookie() === 'password' }
    } catch (error) {
      logger.error('Error checking Microsoft session status:', error)
      return { connected: false, needsConnect: getLoginMethodCookie() === 'password' }
    }
  }

  /**
   * Ensure the Microsoft session is valid by checking/refreshing the token.
   * For primary Microsoft OAuth logins, invalid/expired tokens trigger immediate logout.
   */
  static async ensureSessionValid(): Promise<boolean> {
    try {
      const result = await this.getAccessToken('directory')
      return !!result?.accessToken
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        return false
      }
      return false
    }
  }

  private static async getAccessToken(
    purpose: 'directory' | 'mail' = 'directory'
  ): Promise<TokenFetchResult | null> {
    try {
      const response = await fetch(`/api/microsoft/token?purpose=${purpose}`)
      const data = await response.json()

      if (response.ok && data.accessToken) {
        return { accessToken: data.accessToken, source: data.source }
      }

      if (data.needsMicrosoftConnect) {
        throw new MicrosoftConnectRequiredError()
      }

      if (data.sessionExpired || (response.status === 401 && data.requiresReauth)) {
        logger.warn('Session expired during token check, logging out immediately')
        await this.handleTokenExpiration()
        return null
      }

      logger.info('Attempting to refresh Microsoft token...')
      const refreshResponse = await fetch(`/api/microsoft/refresh-token?purpose=${purpose}`, {
        method: 'POST',
      })
      const refreshData = await refreshResponse.json()

      if (refreshResponse.ok && refreshData.accessToken) {
        logger.info('Token refreshed successfully via:', refreshData.source)
        return { accessToken: refreshData.accessToken, source: refreshData.source }
      }

      if (refreshData.needsMicrosoftConnect) {
        throw new MicrosoftConnectRequiredError()
      }

      if (refreshData.sessionExpired || (refreshResponse.status === 401 && refreshData.requiresReauth)) {
        logger.warn('Token refresh failed - logging out immediately')
        await this.handleTokenExpiration()
        return null
      }

      logger.warn('Failed to get or refresh Microsoft token')
      return null
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        throw error
      }
      logger.error('Error getting Microsoft Graph access token:', error)
      return null
    }
  }

  /**
   * Handle Graph API 401/403 responses safely depending on whether the user
   * logged in with Microsoft OAuth vs Username & Password.
   */
  private static async handleGraphUnauthorized(tokenSource?: string): Promise<never | void> {
    if (tokenSource === 'app_credentials' || getLoginMethodCookie() === 'password') {
      // Clear only the secondary Microsoft session cookies; keep the password login intact
      await fetch('/api/auth/logout?scope=microsoft', { method: 'POST' }).catch(() => {})
      throw new MicrosoftConnectRequiredError(
        'Your connected Microsoft session has expired. Please reconnect Microsoft to continue.'
      )
    }

    await this.handleTokenExpiration()
  }

  /**
   * Immediately sign out the user and redirect to /login with a session-expired notice.
   */
  static async handleTokenExpiration(message: string = SESSION_EXPIRED_MESSAGE): Promise<void> {
    if (this.isExpiring) return
    this.isExpiring = true

    try {
      const supabase = createClient()
      const currentPath =
        typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}`
          : ''

      setSessionExpiredNotice(message)
      NotificationService.showSessionExpired()
      clearClientAuthStorage()

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sona:session-expired', { detail: { message } }))
      }

      // Sign out promptly without blocking the immediate redirect for long
      await Promise.race([
        Promise.allSettled([
          supabase.auth.signOut(),
          fetch('/api/auth/logout', { method: 'POST' }),
        ]),
        new Promise((resolve) => setTimeout(resolve, 350)),
      ])

      if (typeof window !== 'undefined') {
        const loginUrl = new URL('/login', window.location.origin)
        loginUrl.searchParams.set('session_expired', 'true')
        if (currentPath && isProtectedPath(window.location.pathname)) {
          loginUrl.searchParams.set('redirectTo', currentPath)
        }
        window.location.replace(loginUrl.toString())
      }
    } catch (error) {
      this.isExpiring = false
      logger.error('Error handling token expiration:', error)
      if (typeof window !== 'undefined') {
        window.location.replace('/login?session_expired=true')
      }
    }
  }

  static async searchUsers(query: string): Promise<MicrosoftUser[]> {
    try {
      const tokenResult = await this.getAccessToken('directory')
      if (!tokenResult?.accessToken) {
        return []
      }

      const sanitizedQuery = query.trim().replace(/'/g, "''")
      const url = new URL('https://graph.microsoft.com/v1.0/users')
      const params = new URLSearchParams()

      const filterQuery = `startsWith(displayName,'${sanitizedQuery}') or startsWith(mail,'${sanitizedQuery}') or startsWith(userPrincipalName,'${sanitizedQuery}')`

      params.append('$filter', filterQuery)
      params.append('$select', 'id,displayName,mail,userPrincipalName,givenName,surname')
      params.append('$top', '10')
      params.append('$count', 'true')

      url.search = params.toString()

      const response = await fetch(url.toString(), {
        headers: {
          Authorization: `Bearer ${tokenResult.accessToken}`,
          'Content-Type': 'application/json',
          ConsistencyLevel: 'eventual',
        },
      })

      if (!response.ok) {
        const errorText = await response.text()
        logger.error(`Graph API error ${response.status}:`, errorText)

        if (response.status === 401 || response.status === 403) {
          logger.warn('Graph API authentication failed during searchUsers')
          await this.handleGraphUnauthorized(tokenResult.source)
        }

        return []
      }

      const data = await response.json()
      return data.value || []
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        throw error
      }
      logger.error('Error searching Microsoft users:', error)
      return []
    }
  }

  static async getUserById(userId: string): Promise<MicrosoftUser | null> {
    try {
      const tokenResult = await this.getAccessToken('directory')
      if (!tokenResult?.accessToken) {
        return null
      }

      const response = await fetch(
        `https://graph.microsoft.com/v1.0/users/${userId}?$select=id,displayName,mail,userPrincipalName,givenName,surname`,
        {
          headers: {
            Authorization: `Bearer ${tokenResult.accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      )

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          await this.handleGraphUnauthorized(tokenResult.source)
        }
        throw new Error(`Graph API error: ${response.status}`)
      }

      return await response.json()
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        throw error
      }
      logger.error('Error getting Microsoft user:', error)
      return null
    }
  }

  static async getUserByEmail(email: string): Promise<MicrosoftUser | null> {
    try {
      const tokenResult = await this.getAccessToken('directory')
      if (!tokenResult?.accessToken) {
        logger.error('No access token available for Microsoft Graph')
        return null
      }

      const sanitizedEmail = email.trim().replace(/'/g, "''")
      const response = await fetch(
        `https://graph.microsoft.com/v1.0/users?$filter=mail eq '${sanitizedEmail}' or userPrincipalName eq '${sanitizedEmail}'&$select=id,displayName,mail,userPrincipalName,givenName,surname`,
        {
          headers: {
            Authorization: `Bearer ${tokenResult.accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      )

      if (!response.ok) {
        const errorText = await response.text()
        logger.error(`Graph API error ${response.status}:`, errorText)
        if (response.status === 401 || response.status === 403) {
          await this.handleGraphUnauthorized(tokenResult.source)
        }
        return null
      }

      const data = await response.json()
      return data.value && data.value.length > 0 ? data.value[0] : null
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        throw error
      }
      logger.error('Error searching Microsoft user by email:', error)
      return null
    }
  }

  /**
   * Send an email using Microsoft Graph API
   */
  static async sendMail(params: {
    to: string[]
    subject: string
    body: string
  }): Promise<{ success: boolean; error?: string; needsMicrosoftConnect?: boolean }> {
    try {
      const tokenResult = await this.getAccessToken('mail')
      if (!tokenResult?.accessToken) {
        return { success: false, error: 'No access token available. Please sign in again.' }
      }

      const message = {
        message: {
          subject: params.subject,
          body: {
            contentType: 'HTML',
            content: params.body.replace(/\n/g, '<br>'),
          },
          toRecipients: params.to.map((email) => ({
            emailAddress: {
              address: email,
            },
          })),
        },
        saveToSentItems: true,
      }

      const response = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenResult.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(message),
      })

      if (!response.ok) {
        const errorText = await response.text()
        logger.error(`Graph API sendMail error ${response.status}:`, errorText)

        if (response.status === 401 || response.status === 403) {
          logger.warn('Graph API authentication failed for sendMail')
          await this.handleGraphUnauthorized(tokenResult.source)
        }

        try {
          const errorJson = JSON.parse(errorText)
          return { success: false, error: errorJson.error?.message || 'Failed to send email' }
        } catch {
          return { success: false, error: 'Failed to send email' }
        }
      }

      logger.info('Email sent successfully via Microsoft Graph')
      return { success: true }
    } catch (error) {
      if (error instanceof MicrosoftConnectRequiredError) {
        return {
          success: false,
          error: error.message,
          needsMicrosoftConnect: true,
        }
      }
      logger.error('Error sending email via Microsoft Graph:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred',
      }
    }
  }
}
