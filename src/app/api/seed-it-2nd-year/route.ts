import { NextResponse } from 'next/server'
import { createClient as createServerClient } from '@/lib/supabase/server'

// ─── IT 2nd Year peer tutor → student assignments ─────────────────────────
// Source: peer_tutor_assignments_template (1).xlsx
// Department: IT - Second Year (Faculty: Anusuya C / anusuya.it@sonatech.ac.in)
// Year: 2  |  Sections: A, B, C
const IT_2ND_YEAR_ASSIGNMENTS = [
  // ── Section A (13 students, 4 tutors) ───────────────────────────
  { tutorName: 'AATIKA TANZEEM A', tutorEmail: 'aatikatanzeem.25it@sonatech.ac.in', studentName: 'AKASH K',            studentEmail: 'akash.25it@sonatech.ac.in',           year: '2', section: 'A' },
  { tutorName: 'AATIKA TANZEEM A', tutorEmail: 'aatikatanzeem.25it@sonatech.ac.in', studentName: 'AKASHDEEP S',        studentEmail: 'akashdeep.25it@sonatech.ac.in',       year: '2', section: 'A' },
  { tutorName: 'AATIKA TANZEEM A', tutorEmail: 'aatikatanzeem.25it@sonatech.ac.in', studentName: 'ARUL KUMARAN A',     studentEmail: 'arulkumaran.25it@sonatech.ac.in',     year: '2', section: 'A' },
  { tutorName: 'AATIKA TANZEEM A', tutorEmail: 'aatikatanzeem.25it@sonatech.ac.in', studentName: 'ARULSOUNDAR K S',    studentEmail: 'arulsoundar.25it@sonatech.ac.in',     year: '2', section: 'A' },
  { tutorName: 'ASHOKKUMAR M M',   tutorEmail: 'ashokkumar.25it@sonatech.ac.in',    studentName: 'BARATHKUMAR K J',    studentEmail: 'barathkumar.25it@sonatech.ac.in',     year: '2', section: 'A' },
  { tutorName: 'ASHOKKUMAR M M',   tutorEmail: 'ashokkumar.25it@sonatech.ac.in',    studentName: 'GUHANESAN K',        studentEmail: 'guhanesan.25it@sonatech.ac.in',       year: '2', section: 'A' },
  { tutorName: 'ASHOKKUMAR M M',   tutorEmail: 'ashokkumar.25it@sonatech.ac.in',    studentName: 'DHIWIN S',           studentEmail: 'dhiwin.25it@sonatech.ac.in',          year: '2', section: 'A' },
  { tutorName: 'ARUNA L S',        tutorEmail: 'aruna.25it@sonatech.ac.in',          studentName: 'ADARSHINI J',        studentEmail: 'adarshini.25it@sonatech.ac.in',       year: '2', section: 'A' },
  { tutorName: 'ARUNA L S',        tutorEmail: 'aruna.25it@sonatech.ac.in',          studentName: 'HARISH S',           studentEmail: 'harishs.25it@sonatech.ac.in',         year: '2', section: 'A' },
  { tutorName: 'ARUNA L S',        tutorEmail: 'aruna.25it@sonatech.ac.in',          studentName: 'GOWTHAM V',          studentEmail: 'gowthamv.25it@sonatech.ac.in',        year: '2', section: 'A' },
  { tutorName: 'BAVADHARSHANA K',  tutorEmail: 'bavadharshana.25it@sonatech.ac.in',  studentName: 'ASMITHA T',          studentEmail: 'asmitha.25it@sonatech.ac.in',         year: '2', section: 'A' },
  { tutorName: 'BAVADHARSHANA K',  tutorEmail: 'bavadharshana.25it@sonatech.ac.in',  studentName: 'HARSUJIN V',         studentEmail: 'harsujin.25it@sonatech.ac.in',        year: '2', section: 'A' },
  { tutorName: 'BAVADHARSHANA K',  tutorEmail: 'bavadharshana.25it@sonatech.ac.in',  studentName: 'BALA KRISHNA',       studentEmail: 'balakrishnan.25it@sonatech.ac.in',    year: '2', section: 'A' },

  // ── Section B (10 students, 4 tutors) ───────────────────────────
  { tutorName: 'KAMALESHWARAN R',  tutorEmail: 'kamaleshwaranr.25it@sonatech.ac.in', studentName: 'KAMALESHWARAN N',    studentEmail: 'kamaleshwaran.25it@sonatech.ac.in',   year: '2', section: 'B' },
  { tutorName: 'KAMALESHWARAN R',  tutorEmail: 'kamaleshwaranr.25it@sonatech.ac.in', studentName: 'KARTHIK P',          studentEmail: 'karthik.25it@sonatech.in.ac',         year: '2', section: 'B' },
  { tutorName: 'KESHINI S',        tutorEmail: 'keshini.25it@sonatech.ac.in',         studentName: 'KATHIR JEEVAN V',    studentEmail: 'kathirjeevan.25it@sonatech.ac.in',    year: '2', section: 'B' },
  { tutorName: 'KESHINI S',        tutorEmail: 'keshini.25it@sonatech.ac.in',         studentName: 'KIRUTHIKA R',        studentEmail: 'kiruthika.25it@sonatech.ac.in',       year: '2', section: 'B' },
  { tutorName: 'KESHINI S',        tutorEmail: 'keshini.25it@sonatech.ac.in',         studentName: 'JOTHI KRISHNA',      studentEmail: 'jothikrishna.25it@sonatech.ac.in',    year: '2', section: 'B' },
  { tutorName: 'KRISHIKA SRI S',   tutorEmail: 'krishikasri.25it@sonatech.ac.in',     studentName: 'LAKSHMAN M',         studentEmail: 'lakshman.25it@sonatech.ac.in',        year: '2', section: 'B' },
  { tutorName: 'KRISHIKA SRI S',   tutorEmail: 'krishikasri.25it@sonatech.ac.in',     studentName: 'NAVITHAR TULSI MANI',studentEmail: 'navithartulsimani.25it@sonatech.ac.in',year: '2', section: 'B' },
  { tutorName: 'NIVETHA V',        tutorEmail: 'nivetha.25it@sonatech.ac.in',          studentName: 'MOUNISHWARAN P',    studentEmail: 'mounishwaran.25it@sonatech.ac.in',    year: '2', section: 'B' },
  { tutorName: 'NIVETHA V',        tutorEmail: 'nivetha.25it@sonatech.ac.in',          studentName: 'NAVEENAN B',         studentEmail: 'naveenan.25it@sonatech.ac.in',        year: '2', section: 'B' },
  { tutorName: 'NIVETHA V',        tutorEmail: 'nivetha.25it@sonatech.ac.in',          studentName: 'KISHOORE',           studentEmail: 'kishoore.25it@sonatech.ac.in',        year: '2', section: 'B' },

  // ── Section C (9 students, 4 tutors) ────────────────────────────
  { tutorName: 'RAGHAVAN R',       tutorEmail: 'raghavan.25it@sonatech.ac.in',         studentName: 'PRAVIN J',           studentEmail: 'pravin.25it@sonatech.ac.in',          year: '2', section: 'C' },
  { tutorName: 'RAGHAVAN R',       tutorEmail: 'raghavan.25it@sonatech.ac.in',         studentName: 'RAGUL R',            studentEmail: 'ragul.25it@sonatech.ac.in',           year: '2', section: 'C' },
  { tutorName: 'RAGHAVAN R',       tutorEmail: 'raghavan.25it@sonatech.ac.in',         studentName: 'R.M.SURYA',          studentEmail: 'surya.25it@sonatech.ac.in',           year: '2', section: 'C' },
  { tutorName: 'SANJAY K',         tutorEmail: 'sanjay.25it@sonatech.ac.in',           studentName: 'RUBESH S K',         studentEmail: 'rubesh.25it@sonatech.ac.in',          year: '2', section: 'C' },
  { tutorName: 'SANJAY K',         tutorEmail: 'sanjay.25it@sonatech.ac.in',           studentName: 'V.UPENDRAN',         studentEmail: 'upendran.25it@sonatech.ac.in',        year: '2', section: 'C' },
  { tutorName: 'SHEIK MAZHAR S E', tutorEmail: 'sheikmazhar.25it@sonatech.ac.in',      studentName: 'SANJAYRAM A S',      studentEmail: 'sanjayram.25it@sonatech.ac.in',       year: '2', section: 'C' },
  { tutorName: 'SHEIK MAZHAR S E', tutorEmail: 'sheikmazhar.25it@sonatech.ac.in',      studentName: 'SARAVANAVEL S',      studentEmail: 'saravanavel.25it@sonatech.ac.in',     year: '2', section: 'C' },
  { tutorName: 'SHEIK MAZHAR S E', tutorEmail: 'sheikmazhar.25it@sonatech.ac.in',      studentName: 'S.THANGABALU',       studentEmail: 'thangabalu.25it@sonatech.ac.in',      year: '2', section: 'C' },
  { tutorName: 'SINDUJA S',        tutorEmail: 'sinduja.25it@sonatech.ac.in',           studentName: 'VASANTH P',          studentEmail: 'vasanth.25it@sonatech.ac.in',         year: '2', section: 'C' },
]

export async function GET() {
  try {
    const supabase = await createServerClient()

    // Verify session
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) {
      return NextResponse.json({ error: 'Unauthorized – please log in first', detail: userError?.message }, { status: 401 })
    }

    // ── 1. Find Anusuya's department: "IT - Second Year" ───────────
    const { data: allDepts, error: deptFetchErr } = await supabase
      .from('departments')
      .select('*')

    if (deptFetchErr) {
      return NextResponse.json({ error: 'Failed to fetch departments', detail: deptFetchErr.message }, { status: 500 })
    }

    let targetDept = allDepts?.find(d => 
      (d.faculty_email && (d.faculty_email.toLowerCase().includes('anusuya') || d.faculty_email.toLowerCase().includes('anusya'))) ||
      d.name === 'IT - Second Year'
    )

    if (!targetDept) {
      // Fallback: look for any department with "second" or "2nd" and "it"
      targetDept = allDepts?.find(d => 
        d.name.toLowerCase().includes('it') && (d.name.toLowerCase().includes('second') || d.name.toLowerCase().includes('2'))
      )
    }

    if (!targetDept) {
      return NextResponse.json({ 
        error: 'Department for Anusuya C (IT - Second Year) not found', 
        availableDepartments: allDepts?.map(d => ({ id: d.id, name: d.name, email: d.faculty_email }))
      }, { status: 404 })
    }

    const targetDeptId = targetDept.id
    const targetDeptName = targetDept.name // e.g. "IT - Second Year"

    // ── 2. Clean up all existing .25it@ records completely ────────
    // Delete existing peer_tutors with .25it@ emails
    await supabase
      .from('peer_tutors')
      .delete()
      .ilike('email', '%.25it@%')

    // Delete existing peer_students with .25it@ emails
    await supabase
      .from('peer_students')
      .delete()
      .ilike('email', '%.25it@%')

    // ── 3. Build tutor map ─────────────────────────────────────────
    const tutorMap = new Map<string, { name: string; email: string; year: string; section: string }>()
    for (const item of IT_2ND_YEAR_ASSIGNMENTS) {
      const e = item.tutorEmail.trim().toLowerCase()
      if (!tutorMap.has(e)) {
        tutorMap.set(e, { 
          name: item.tutorName.trim(), 
          email: e, 
          year: item.year, 
          section: item.section 
        })
      }
    }

    // ── 4. Upsert peer tutors under target department ──────────────
    const createdTutors: Record<string, string> = {} // email → id

    for (const tutor of tutorMap.values()) {
      const tutorPayload = {
        name: tutor.name,
        email: tutor.email,
        dept: targetDeptName,
        faculty_id: targetDeptId,
        year: tutor.year,
        section: tutor.section
      }

      const { data: ptData, error: ptErr } = await supabase
        .from('peer_tutors')
        .upsert(tutorPayload, { onConflict: 'email' })
        .select()
        .single()

      if (ptErr) {
        const { data: ex } = await supabase
          .from('peer_tutors')
          .select('id')
          .eq('email', tutor.email)
          .single()
        if (ex) {
          createdTutors[tutor.email] = ex.id
          await supabase
            .from('peer_tutors')
            .update({ dept: targetDeptName, faculty_id: targetDeptId, year: tutor.year, section: tutor.section })
            .eq('id', ex.id)
        }
      } else if (ptData) {
        createdTutors[tutor.email] = ptData.id
      }

      // Also upsert tutor into peer_students with peer_tutor=true
      const psPayload = {
        name: tutor.name,
        email: tutor.email,
        dept: targetDeptName,
        faculty_id: targetDeptId,
        year: tutor.year,
        section: tutor.section,
        peer_tutor: true
      }

      const { data: exPS } = await supabase
        .from('peer_students')
        .select('id')
        .eq('email', tutor.email)
        .maybeSingle()

      if (exPS) {
        await supabase.from('peer_students').update(psPayload).eq('id', exPS.id)
      } else {
        await supabase.from('peer_students').insert(psPayload)
      }
    }

    // ── 5. Upsert students and assign peer tutor IDs ───────────────
    const assignments: Array<Record<string, unknown>> = []
    let assignedCount = 0

    for (const item of IT_2ND_YEAR_ASSIGNMENTS) {
      const tutorEmail = item.tutorEmail.trim().toLowerCase()
      const studentEmail = item.studentEmail ? item.studentEmail.trim().toLowerCase() : ''
      const tutorId = createdTutors[tutorEmail] || null

      const studentPayload = {
        name: item.studentName.trim(),
        email: studentEmail,
        dept: targetDeptName,
        faculty_id: targetDeptId,
        year: item.year,
        section: item.section,
        peer_tutor: false,
        assigned_peer_tutor_id: tutorId
      }

      let opResult = 'success'
      let errDetail: string | null = null

      const { data: existingStudent } = await supabase
        .from('peer_students')
        .select('id')
        .eq('email', studentEmail)
        .maybeSingle()

      if (existingStudent) {
        const { error: updErr } = await supabase
          .from('peer_students')
          .update(studentPayload)
          .eq('id', existingStudent.id)
        if (updErr) {
          opResult = 'update_error'
          errDetail = updErr.message
        } else {
          opResult = 'updated'
        }
      } else {
        const { error: insErr } = await supabase
          .from('peer_students')
          .insert(studentPayload)
        if (insErr) {
          opResult = 'insert_error'
          errDetail = insErr.message
        } else {
          opResult = 'inserted'
        }
      }

      if (opResult === 'inserted' || opResult === 'updated') {
        assignedCount++
      }

      assignments.push({
        tutor: item.tutorName,
        tutorEmail,
        student: item.studentName,
        studentEmail,
        section: item.section,
        result: opResult,
        error: errDetail
      })
    }

    // Write result to file for verification
    const fs = await import('fs')
    const result = {
      success: true,
      targetDepartment: targetDeptName,
      targetDepartmentId: targetDeptId,
      facultyEmail: targetDept.faculty_email,
      facultyName: targetDept.faculty_name,
      totalTutors: tutorMap.size,
      totalStudentsAssigned: assignedCount,
      assignments
    }

    fs.writeFileSync('/Users/raja/Desktop/projects/sonaCohort/seed_it_2nd_result.json', JSON.stringify(result, null, 2))

    return NextResponse.json(result)
  } catch (err: unknown) {
    return NextResponse.json({ 
      success: false, 
      error: err instanceof Error ? err.message : String(err) 
    }, { status: 500 })
  }
}
