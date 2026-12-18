'use client'

import { CircleNotch, CheckCircle, WarningCircle, PlugsConnected } from '@phosphor-icons/react'

interface MicrosoftSessionBannerProps {
  needsConnect: boolean
  connected: boolean
  isChecking?: boolean
  isConnecting: boolean
  msEmail?: string
  source?: string
  connectError?: string | null
  onConnect: () => void
  compact?: boolean
  purposeLabel?: string
}

export default function MicrosoftSessionBanner({
  needsConnect,
  connected,
  isChecking = false,
  isConnecting,
  msEmail,
  source,
  connectError,
  onConnect,
  compact = false,
  purposeLabel = 'search and add faculty or students from the college directory',
}: MicrosoftSessionBannerProps) {
  if (isChecking && !needsConnect && !connected) {
    return null
  }

  // Show subtle connected indicator when linked via secondary Microsoft session
  if (connected && !needsConnect && (source === 'ms_connect_cookie' || source === 'ms_connect_refreshed')) {
    return (
      <div className="mb-3 px-3.5 py-2 bg-emerald-50/80 border border-emerald-200 rounded-xl flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" weight="fill" />
          <span className="text-xs font-medium text-emerald-900 truncate">
            Microsoft Directory Connected{msEmail ? ` (${msEmail})` : ''}
          </span>
        </div>
        <button
          type="button"
          onClick={onConnect}
          disabled={isConnecting}
          className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 underline shrink-0 disabled:opacity-50"
        >
          {isConnecting ? 'Switching...' : 'Switch'}
        </button>
      </div>
    )
  }

  if (!needsConnect) {
    return null
  }

  return (
    <div
      className={
        compact
          ? 'mb-4 p-3.5 bg-blue-50/90 border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3'
          : 'mb-5 p-4 bg-blue-50/90 border border-blue-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4'
      }
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="p-2 rounded-xl bg-white border border-blue-100 text-blue-600 shrink-0">
          <PlugsConnected className="w-5 h-5" weight="bold" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold text-gray-900 uppercase tracking-wide">
            Microsoft Session Required
          </p>
          <p className="text-xs text-gray-600 mt-0.5 leading-relaxed">
            You signed in with username &amp; password. Connect a Microsoft session to {purposeLabel} without signing out.
          </p>
          {connectError && (
            <p className="text-xs text-red-600 font-medium mt-1.5 flex items-center gap-1">
              <WarningCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{connectError}</span>
            </p>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onConnect}
        disabled={isConnecting}
        className="px-4 py-2.5 bg-gray-900 hover:bg-gray-800 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2 shrink-0 shadow-sm cursor-pointer"
      >
        {isConnecting ? (
          <>
            <CircleNotch className="w-4 h-4 animate-spin" />
            Connecting...
          </>
        ) : (
          <>
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 21 21" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M10.5 0.5H0.5V10.5H10.5V0.5Z" fill="#F25022" />
              <path d="M21.5 0.5H11.5V10.5H21.5V0.5Z" fill="#7FBA00" />
              <path d="M10.5 11.5H0.5V21.5H10.5V11.5Z" fill="#00A4EF" />
              <path d="M21.5 11.5H11.5V21.5H21.5V11.5Z" fill="#FFB900" />
            </svg>
            Connect Microsoft
          </>
        )}
      </button>
    </div>
  )
}
