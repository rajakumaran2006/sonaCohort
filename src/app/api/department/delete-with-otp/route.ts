import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { OtpService } from '@/lib/services/otpService'
import { DepartmentService } from '@/lib/services/departmentService'
import { logger } from '@/lib/logger'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()

    // Authenticate user
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user || !user.email) {
      return NextResponse.json({ error: 'Unauthorized user' }, { status: 401 })
    }

    const userEmail = user.email.toLowerCase().trim()

    const body = await request.json()
    const { deptId, otp } = body

    if (!deptId || !otp) {
      return NextResponse.json({ error: 'Batch ID and OTP are required' }, { status: 400 })
    }

    // Verify batch exists
    const { data: dept, error: deptError } = await supabase
      .from('departments')
      .select('id, name, faculty_email')
      .eq('id', deptId)
      .maybeSingle()

    if (deptError || !dept) {
      return NextResponse.json({ error: 'Batch not found' }, { status: 404 })
    }

    // Verify user authorization: must be superadmin or match batch faculty_email
    const { data: superadmin } = await supabase
      .from('superadmin')
      .select('id')
      .ilike('email', userEmail)
      .maybeSingle()

    const isDeptIncharge = dept.faculty_email && dept.faculty_email.toLowerCase().trim() === userEmail

    if (!superadmin && !isDeptIncharge) {
      return NextResponse.json({ error: 'Access denied: You can only delete batches allocated to you' }, { status: 403 })
    }

    const targetEmail = dept.faculty_email || userEmail

    // Verify OTP
    const verification = OtpService.verifyOtp(deptId, targetEmail, otp)

    if (!verification.valid) {
      return NextResponse.json({ error: verification.reason || 'Invalid OTP' }, { status: 400 })
    }

    logger.info(`[DELETE BATCH] OTP Verified successfully. Proceeding to delete batch ${dept.name} (${dept.id})`)

    // Perform cascade delete using authenticated server Supabase client
    const deleteSuccess = await DepartmentService.deleteDepartment(deptId, supabase)

    if (!deleteSuccess) {
      return NextResponse.json({ error: 'Failed to delete batch records' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      message: `Batch "${dept.name}" and all associated records have been permanently deleted.`
    })
  } catch (error) {
    logger.error('Error in delete-with-otp route:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
