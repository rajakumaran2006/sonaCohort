import { NextRequest, NextResponse } from 'next/server'
import nodemailer from 'nodemailer'
import { FacultyService } from '@/lib/services/facultyService'
import { AdminService } from '@/lib/services/adminService'
import { ExportGenerationService } from '@/lib/services/exportGenerationService'
import { AVAILABLE_EXPORTS } from '@/lib/services/emailService'
import { createClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'

export async function POST(request: NextRequest) {
  try {
    // Require authenticated user
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user?.email) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      )
    }

    const body = await request.json()
    const { facultyEmail, selectedExportIds, departmentId } = body
    const targetDepartmentId = (typeof departmentId === 'string' && departmentId)
      ? departmentId
      : request.cookies.get('active_faculty_dept_id')?.value

    if (!facultyEmail || !selectedExportIds || selectedExportIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields' },
        { status: 400 }
      )
    }

    // Authorize caller: must be admin/superadmin OR the verified faculty for this batch
    const isAdmin = await AdminService.isAdmin(user.email, supabase)
    const department = await FacultyService.verifyFacultyAccess(
      isAdmin ? facultyEmail : user.email,
      supabase,
      targetDepartmentId
    )
    if (!department) {
      return NextResponse.json(
        { success: false, error: isAdmin ? 'Batch not found' : 'Forbidden: You do not have access to this batch' },
        { status: isAdmin ? 404 : 403 }
      )
    }

    // Resolve recipient email (departments.admin_email does not exist; use faculty_email or configured ADMIN_EMAIL)
    const adminEmail = process.env.ADMIN_EMAIL || department.faculty_email || user.email

    // Generate exports strictly scoped to batch
    const exportFiles = await ExportGenerationService.generateExports(
      selectedExportIds,
      facultyEmail,
      department.name,
      department.id
    )

    if (exportFiles.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Failed to generate exports' },
        { status: 500 }
      )
    }

    // Get export details for email body
    const selectedExports = AVAILABLE_EXPORTS.filter(exp => 
      selectedExportIds.includes(exp.id)
    )

    // Create email transporter
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.SMTP_PORT || '587'),
      secure: false, // true for 465, false for other ports
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    })

    // Prepare email content
    const exportsList = selectedExports
      .map((exp, index) => `${index + 1}. ${exp.label} - ${exp.description}`)
      .join('\n')

    const emailBody = `Dear Admin,

I am sharing the following data exports from the Peer Tutors system:

FACULTY INFORMATION:
- Name: ${department.faculty_name}
- Email: ${facultyEmail}
- Batch: ${department.name}
- Date: ${new Date().toLocaleDateString()}

EXPORTED DATA:
${exportsList}

The requested data is attached as Excel files to this email.

Best regards,
${department.faculty_name}
${department.name}
`

    // Prepare attachments
    const attachments = exportFiles.map(file => ({
      filename: file.filename,
      content: file.buffer,
      contentType: file.mimeType
    }))

    // Send email
    const info = await transporter.sendMail({
      from: `"${department.faculty_name}" <${process.env.SMTP_USER}>`,
      to: adminEmail,
      subject: `Data Export Request - ${department.name} - ${new Date().toLocaleDateString()}`,
      text: emailBody,
      attachments: attachments
    })

    logger.info('Email sent:', info.messageId)

    return NextResponse.json({
      success: true,
      adminEmail: adminEmail,
      filesGenerated: exportFiles.length,
      messageId: info.messageId
    })

  } catch (error) {
    logger.error('Error sending export email:', error)
    return NextResponse.json(
      { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      },
      { status: 500 }
    )
  }
}
