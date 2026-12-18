-- Migration: Active Batch Toggle Support + Login & Class Logging RLS Fixes
-- 1. Add active batch support on departments
ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_departments_is_active_created_at
  ON public.departments (is_active, created_at DESC);

DROP POLICY IF EXISTS departments_manage_policy ON public.departments;
CREATE POLICY departments_manage_policy
  ON public.departments
  FOR ALL
  TO public
  USING (
    EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.superadmin sa
      WHERE lower(trim(sa.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR lower(trim(faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    OR auth.role() = 'service_role'
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.superadmin sa
      WHERE lower(trim(sa.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR lower(trim(faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    OR auth.role() = 'service_role'
  );

-- 2. Harden additional_classes RLS policies (case-insensitive trimmed email + batch UUID matching)
DROP POLICY IF EXISTS additional_classes_peer_manage ON public.additional_classes;
CREATE POLICY additional_classes_peer_manage
  ON public.additional_classes
  FOR ALL
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  )
  WITH CHECK (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  );

DROP POLICY IF EXISTS additional_classes_faculty_manage ON public.additional_classes;
CREATE POLICY additional_classes_faculty_manage
  ON public.additional_classes
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.peer_tutors pt
      JOIN public.departments d ON (d.id = pt.faculty_id OR lower(trim(d.name)) = lower(trim(pt.dept)))
      WHERE pt.id = additional_classes.peer_tutor_id
        AND lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = additional_classes.faculty_id
        AND lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.peer_tutors pt
      JOIN public.departments d ON (d.id = pt.faculty_id OR lower(trim(d.name)) = lower(trim(pt.dept)))
      WHERE pt.id = additional_classes.peer_tutor_id
        AND lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = additional_classes.faculty_id
        AND lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  );

DROP POLICY IF EXISTS additional_classes_student_read ON public.additional_classes;
CREATE POLICY additional_classes_student_read
  ON public.additional_classes
  FOR SELECT
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id
      FROM public.peer_tutors pt
      JOIN public.peer_students ps ON (
        lower(trim(ps.email)) = lower(trim(auth.jwt() ->> 'email'))
        AND (
          ps.faculty_id = pt.faculty_id
          OR (
            lower(trim(ps.dept)) = lower(trim(pt.dept))
            AND ps.year::text = pt.year::text
            AND ps.section::text = pt.section::text
          )
        )
      )
    )
  );

-- 3. Harden additional_class_attendance RLS policies
DROP POLICY IF EXISTS additional_class_attendance_insert ON public.additional_class_attendance;
CREATE POLICY additional_class_attendance_insert
  ON public.additional_class_attendance
  FOR INSERT
  TO authenticated
  WITH CHECK (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.departments d
      JOIN public.peer_tutors pt ON (pt.faculty_id = d.id)
      WHERE pt.id = additional_class_attendance.peer_tutor_id
        AND lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  );

DROP POLICY IF EXISTS additional_class_attendance_update ON public.additional_class_attendance;
CREATE POLICY additional_class_attendance_update
  ON public.additional_class_attendance
  FOR UPDATE
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  )
  WITH CHECK (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  );

DROP POLICY IF EXISTS additional_class_attendance_delete ON public.additional_class_attendance;
CREATE POLICY additional_class_attendance_delete
  ON public.additional_class_attendance
  FOR DELETE
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.departments d
      JOIN public.peer_tutors pt ON (pt.faculty_id = d.id)
      WHERE pt.id = additional_class_attendance.peer_tutor_id
        AND lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  );

DROP POLICY IF EXISTS additional_class_attendance_select ON public.additional_class_attendance;
CREATE POLICY additional_class_attendance_select
  ON public.additional_class_attendance
  FOR SELECT
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.additional_classes ac
      JOIN public.peer_tutors pt ON pt.id = ac.peer_tutor_id
      WHERE ac.id = additional_class_attendance.additional_class_id
        AND lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  );

-- 4. Harden scheduled_classes RLS policies (add peer INSERT + case-insensitive UPDATE/SELECT + direct faculty_id matching)
DROP POLICY IF EXISTS scheduled_classes_peer_select ON public.scheduled_classes;
CREATE POLICY scheduled_classes_peer_select
  ON public.scheduled_classes
  FOR SELECT
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  );

DROP POLICY IF EXISTS scheduled_classes_peer_update ON public.scheduled_classes;
CREATE POLICY scheduled_classes_peer_update
  ON public.scheduled_classes
  FOR UPDATE
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  )
  WITH CHECK (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  );

DROP POLICY IF EXISTS scheduled_classes_peer_insert ON public.scheduled_classes;
CREATE POLICY scheduled_classes_peer_insert
  ON public.scheduled_classes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
        AND pt.faculty_id = scheduled_classes.faculty_id
    )
  );

DROP POLICY IF EXISTS scheduled_classes_faculty_all ON public.scheduled_classes;
CREATE POLICY scheduled_classes_faculty_all
  ON public.scheduled_classes
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.departments d
      WHERE lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
        AND (
          d.id = scheduled_classes.faculty_id
          OR d.id = (
            SELECT c.faculty_id FROM public.classes c
            WHERE c.id = scheduled_classes.class_id
            LIMIT 1
          )
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.departments d
      WHERE lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
        AND (
          d.id = scheduled_classes.faculty_id
          OR d.id = (
            SELECT c.faculty_id FROM public.classes c
            WHERE c.id = scheduled_classes.class_id
            LIMIT 1
          )
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  );

-- 5. Harden attendance RLS policies
DROP POLICY IF EXISTS attendance_peer_insert ON public.attendance;
CREATE POLICY attendance_peer_insert
  ON public.attendance
  FOR INSERT
  TO authenticated
  WITH CHECK (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  );

DROP POLICY IF EXISTS attendance_peer_update ON public.attendance;
CREATE POLICY attendance_peer_update
  ON public.attendance
  FOR UPDATE
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  )
  WITH CHECK (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  );

DROP POLICY IF EXISTS attendance_peer_delete ON public.attendance;
CREATE POLICY attendance_peer_delete
  ON public.attendance
  FOR DELETE
  TO authenticated
  USING (
    peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
  );

DROP POLICY IF EXISTS attendance_select ON public.attendance;
CREATE POLICY attendance_select
  ON public.attendance
  FOR SELECT
  TO authenticated
  USING (
    class_id IN (
      SELECT c.id FROM public.classes c
      JOIN public.departments d ON d.id = c.faculty_id
      WHERE lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR peer_tutor_id IN (
      SELECT pt.id FROM public.peer_tutors pt
      WHERE lower(trim(pt.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  );

-- 6. Harden peer_students & peer_tutors self-read / manage policies with lower(trim(...))
DROP POLICY IF EXISTS peer_students_self_read ON public.peer_students;
CREATE POLICY peer_students_self_read
  ON public.peer_students
  FOR SELECT
  TO authenticated
  USING (
    email IS NOT NULL
    AND lower(trim(email::text)) = lower(trim(auth.jwt() ->> 'email'))
  );

DROP POLICY IF EXISTS peer_tutors_self_view ON public.peer_tutors;
CREATE POLICY peer_tutors_self_view
  ON public.peer_tutors
  FOR SELECT
  TO authenticated
  USING (
    email IS NOT NULL
    AND lower(trim(email::text)) = lower(trim(auth.jwt() ->> 'email'))
  );

DROP POLICY IF EXISTS peer_students_manage_policy ON public.peer_students;
CREATE POLICY peer_students_manage_policy
  ON public.peer_students
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.departments d
      WHERE lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
        AND (d.id = peer_students.faculty_id OR lower(trim(d.name)) = lower(trim(peer_students.dept::text)))
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.departments d
      WHERE lower(trim(d.faculty_email)) = lower(trim(auth.jwt() ->> 'email'))
        AND (d.id = peer_students.faculty_id OR lower(trim(d.name)) = lower(trim(peer_students.dept::text)))
    )
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE lower(trim(au.email)) = lower(trim(auth.jwt() ->> 'email'))
    )
    OR auth.role() = 'service_role'
  );
