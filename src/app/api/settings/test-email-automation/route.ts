import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { EmailAutomationService } from '@/lib/services/emailAutomationService'
import { FacultyService } from '@/lib/services/facultyService'
import { logger } from '@/lib/logger'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user || !user.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json().catch(() => ({} as Record<string, unknown>))
    const bodyDeptId = typeof body?.departmentId === 'string' ? body.departmentId : undefined
    const cookieDeptId = request.cookies.get('active_faculty_dept_id')?.value
    const targetDeptId = bodyDeptId || cookieDeptId

    // Resolve active batch strictly
    const dept = await FacultyService.verifyFacultyAccess(user.email, supabase, targetDeptId)

    if (!dept) {
      return NextResponse.json({ error: 'Batch not found' }, { status: 404 })
    }

    // Trigger automation with force=true
    const result = await EmailAutomationService.processMorningReminders({
      departmentId: dept.id,
      force: true,
      userId: user.id
    }, supabase)

    return NextResponse.json(result)

  } catch (error) {
    logger.error('Error in test-email-automation:', error)
    return NextResponse.json({ 
      success: false, 
      errors: [error instanceof Error ? error.message : String(error)] 
    }, { status: 500 })
  }
}
