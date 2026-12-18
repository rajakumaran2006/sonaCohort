'use client'

import { useCallback, useEffect, useState } from 'react'
import { MicrosoftGraphService } from '@/lib/auth/microsoftGraph'
import { connectMicrosoftSession, disconnectMicrosoftSession } from '@/lib/auth/microsoftConnect'
import { toast } from 'sonner'

export function useMicrosoftSession(
  active: boolean,
  purpose: 'directory' | 'mail' = 'directory',
  onConnected?: () => void
) {
  const [isChecking, setIsChecking] = useState(false)
  const [connected, setConnected] = useState(false)
  const [needsConnect, setNeedsConnect] = useState(false)
  const [msEmail, setMsEmail] = useState<string | undefined>(undefined)
  const [source, setSource] = useState<string | undefined>(undefined)
  const [isConnecting, setIsConnecting] = useState(false)
  const [connectError, setConnectError] = useState<string | null>(null)

  const checkStatus = useCallback(async () => {
    setIsChecking(true)
    try {
      const status = await MicrosoftGraphService.getSessionStatus(purpose)
      setConnected(status.connected)
      setNeedsConnect(status.needsConnect)
      setMsEmail(status.msEmail)
      setSource(status.source)
      if (status.connected) {
        setConnectError(null)
      }
      return status
    } finally {
      setIsChecking(false)
    }
  }, [purpose])

  useEffect(() => {
    if (active) {
      void checkStatus()
    }
  }, [active, checkStatus])

  const connect = useCallback(async () => {
    setIsConnecting(true)
    setConnectError(null)
    try {
      const result = await connectMicrosoftSession()
      if (result.redirected) {
        return false
      }
      if (result.connected) {
        const status = await checkStatus()
        toast.success(
          status.msEmail || result.email
            ? `Connected Microsoft session (${status.msEmail || result.email})`
            : 'Connected Microsoft session'
        )
        onConnected?.()
        return true
      }
      if (result.error) {
        setConnectError(result.error)
      }
      return false
    } finally {
      setIsConnecting(false)
    }
  }, [checkStatus, onConnected])

  const disconnect = useCallback(async () => {
    await disconnectMicrosoftSession()
    await checkStatus()
  }, [checkStatus])

  const markNeedsConnect = useCallback((message?: string) => {
    setConnected(false)
    setNeedsConnect(true)
    if (message) {
      setConnectError(message)
    }
  }, [])

  return {
    isChecking,
    connected,
    needsConnect,
    msEmail,
    source,
    isConnecting,
    connectError,
    connect,
    disconnect,
    checkStatus,
    markNeedsConnect,
  }
}
