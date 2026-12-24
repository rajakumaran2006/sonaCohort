
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { EmailAutomationService } from '@/lib/services/emailAutomationService'
import { logger } from '@/lib/logger'

export async function GET(request: NextRequest) {
  try {
    // Fail closed unless CRON_SECRET is configured and matches Bearer token
    const cronSecret = process.env.CRON_SECRET
    const authHeader = request.headers.get('authorization')
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') // 'morning' or 'pending' or 'all'

    const results: Record<string, unknown> = {}

    // Create a Supabase client with the service role key to bypass RLS
    // This is critical for cron jobs which run without a user session
    const supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )

    if (type === 'morning' || !type || type === 'all') {
      logger.info('Starting morning reminder cron...')
      const morningResult = await EmailAutomationService.processMorningReminders({}, supabaseAdmin)
      results.morning = morningResult
    }

    if (type === 'pending' || !type || type === 'all') {
      logger.info('Starting pending warning cron...')
      const pendingResult = await EmailAutomationService.processPendingWarnings(supabaseAdmin)
      results.pending = pendingResult
    }

    return NextResponse.json({ 
      success: true, 
      timestamp: new Date().toISOString(),
      results 
    })
  } catch (error) {
    logger.error('Error in cron/reminders:', error)
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : String(error) 
    }, { status: 500 })
  }
}
