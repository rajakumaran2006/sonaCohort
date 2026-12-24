-- ============================================================================
-- Enterprise Remediation Migration: 2026-12-24
-- 1. Replace global email UNIQUE constraints with per-batch unique indexes
-- 2. Add normalized email matching helper (sona_emails_match) & SECURITY DEFINER RLS helpers
-- 3. Replace nested cross-table RLS policies with flat InitPlan-friendly policies
-- 4. Clean up verified historical misattributed records
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Per-batch email uniqueness & lookup indexes
-- ----------------------------------------------------------------------------
ALTER TABLE public.peer_tutors
  DROP CONSTRAINT IF EXISTS peer_tutors_email_key;

DROP INDEX IF EXISTS public.peer_tutors_email_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_peer_tutors_batch_email_unique
  ON public.peer_tutors (faculty_id, lower(trim(email)))
  WHERE email IS NOT NULL;

DROP INDEX IF EXISTS public.unique_student_email;

CREATE UNIQUE INDEX IF NOT EXISTS idx_peer_students_batch_email_unique
  ON public.peer_students (faculty_id, lower(trim(email)))
  WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_peer_tutors_lower_email
  ON public.peer_tutors (lower(trim(email)))
  WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_peer_students_lower_email
  ON public.peer_students (lower(trim(email)))
  WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_departments_lower_faculty_email
  ON public.departments (lower(trim(faculty_email)))
  WHERE faculty_email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_admin_users_lower_email
  ON public.admin_users (lower(trim(email)))
  WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_add_classes_faculty_id
  ON public.additional_classes (faculty_id);

CREATE INDEX IF NOT EXISTS idx_add_classes_tutor_id
  ON public.additional_classes (peer_tutor_id);

CREATE INDEX IF NOT EXISTS idx_add_class_att_class_id
  ON public.additional_class_attendance (additional_class_id);

CREATE INDEX IF NOT EXISTS idx_add_class_att_tutor_id
  ON public.additional_class_attendance (peer_tutor_id);

CREATE INDEX IF NOT EXISTS idx_add_class_att_student_id
  ON public.additional_class_attendance (student_id);

CREATE INDEX IF NOT EXISTS idx_attendance_tutor_id
  ON public.attendance (peer_tutor_id);

CREATE INDEX IF NOT EXISTS idx_attendance_student_id
  ON public.attendance (student_id);

CREATE INDEX IF NOT EXISTS idx_attendance_sched_class_id
  ON public.attendance (scheduled_class_id);

CREATE INDEX IF NOT EXISTS idx_scheduled_classes_faculty_id
  ON public.scheduled_classes (faculty_id);

CREATE INDEX IF NOT EXISTS idx_scheduled_classes_tutor_id
  ON public.scheduled_classes (peer_tutor_id);

CREATE INDEX IF NOT EXISTS idx_classes_faculty_id
  ON public.classes (faculty_id);

CREATE INDEX IF NOT EXISTS idx_faculty_alloc_lower_email
  ON public.faculty_allocations (lower(trim(faculty_email)))
  WHERE faculty_email IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. Email normalization & SECURITY DEFINER RLS helper functions
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sona_emails_match(a text, b text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
AS $$
DECLARE
  na text;
  nb text;
  a_local text;
  a_dom text;
  b_local text;
  b_dom text;
  a_parts text[];
  b_parts text[];
BEGIN
  na := lower(trim(coalesce(a, '')));
  nb := lower(trim(coalesce(b, '')));

  IF na = '' OR nb = '' THEN
    RETURN false;
  END IF;

  IF na = nb THEN
    RETURN true;
  END IF;

  a_local := split_part(na, '@', 1);
  a_dom   := split_part(na, '@', 2);
  b_local := split_part(nb, '@', 1);
  b_dom   := split_part(nb, '@', 2);

  IF a_dom = '' OR b_dom = '' THEN
    RETURN false;
  END IF;

  -- Domain equivalence: @sonatech.ac.in <-> @sonacas.edu.in
  IF a_dom <> b_dom THEN
    IF NOT (
      a_dom IN ('sonatech.ac.in', 'sonacas.edu.in')
      AND b_dom IN ('sonatech.ac.in', 'sonacas.edu.in')
    ) THEN
      RETURN false;
    END IF;
  END IF;

  IF a_local = b_local THEN
    RETURN true;
  END IF;

  -- ADS suffix equivalence: .YY <-> .YYads <-> .YYaids (same prefix and 2-digit year)
  -- Never matches other department suffixes such as .YYit or .YYcse
  a_parts := regexp_match(a_local, '^([a-z0-9._-]+)\.([0-9]{2})(ads|aids)?$');
  b_parts := regexp_match(b_local, '^([a-z0-9._-]+)\.([0-9]{2})(ads|aids)?$');

  IF a_parts IS NOT NULL AND b_parts IS NOT NULL THEN
    RETURN a_parts[1] = b_parts[1] AND a_parts[2] = b_parts[2];
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.auth_user_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lower(trim(coalesce(auth.jwt() ->> 'email', '')));
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_superadmin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    coalesce(auth.role(), '') = 'service_role'
    OR EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE au.email IS NOT NULL
        AND lower(trim(au.email)) = public.auth_user_email()
    )
    OR EXISTS (
      SELECT 1 FROM public.superadmin sa
      WHERE sa.email IS NOT NULL
        AND lower(trim(sa.email)) = public.auth_user_email()
    );
$$;

CREATE OR REPLACE FUNCTION public.my_faculty_dept_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.id
  FROM public.departments d
  WHERE d.faculty_email IS NOT NULL
    AND public.sona_emails_match(d.faculty_email, public.auth_user_email())
  UNION
  SELECT fa.department_id
  FROM public.faculty_allocations fa
  WHERE fa.department_id IS NOT NULL
    AND fa.faculty_email IS NOT NULL
    AND public.sona_emails_match(fa.faculty_email, public.auth_user_email());
$$;

CREATE OR REPLACE FUNCTION public.my_peer_tutor_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT pt.id
  FROM public.peer_tutors pt
  WHERE pt.email IS NOT NULL
    AND public.sona_emails_match(pt.email, public.auth_user_email());
$$;

CREATE OR REPLACE FUNCTION public.my_peer_tutor_faculty_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT pt.faculty_id
  FROM public.peer_tutors pt
  WHERE pt.faculty_id IS NOT NULL
    AND pt.email IS NOT NULL
    AND public.sona_emails_match(pt.email, public.auth_user_email());
$$;

CREATE OR REPLACE FUNCTION public.my_faculty_peer_tutor_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT pt.id
  FROM public.peer_tutors pt
  WHERE pt.faculty_id IN (SELECT public.my_faculty_dept_ids());
$$;

CREATE OR REPLACE FUNCTION public.my_student_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ps.id
  FROM public.peer_students ps
  WHERE ps.email IS NOT NULL
    AND public.sona_emails_match(ps.email, public.auth_user_email());
$$;

CREATE OR REPLACE FUNCTION public.my_student_faculty_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT ps.faculty_id
  FROM public.peer_students ps
  WHERE ps.faculty_id IS NOT NULL
    AND ps.email IS NOT NULL
    AND public.sona_emails_match(ps.email, public.auth_user_email());
$$;

CREATE OR REPLACE FUNCTION public.is_my_peer_tutor_in_batch(p_tutor_id uuid, p_faculty_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.peer_tutors pt
    WHERE pt.id = p_tutor_id
      AND pt.faculty_id = p_faculty_id
      AND pt.email IS NOT NULL
      AND public.sona_emails_match(pt.email, public.auth_user_email())
  );
$$;

CREATE OR REPLACE FUNCTION public.is_assigned_student(target_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.peer_tutors pt
    JOIN public.peer_students ps ON ps.assigned_peer_tutor_id = pt.id
    WHERE pt.email IS NOT NULL
      AND public.sona_emails_match(pt.email, public.auth_user_email())
      AND ps.id = target_student_id
  );
$$;

CREATE OR REPLACE FUNCTION public.is_assigned_tutor(target_tutor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.peer_students ps
    WHERE ps.email IS NOT NULL
      AND public.sona_emails_match(ps.email, public.auth_user_email())
      AND ps.assigned_peer_tutor_id = target_tutor_id
  );
$$;

-- ----------------------------------------------------------------------------
-- 3. Replace nested RLS policies with flat InitPlan-friendly policies
-- ----------------------------------------------------------------------------

-- peer_students
DROP POLICY IF EXISTS "Enable insert for faculty and incharge" ON public.peer_students;
DROP POLICY IF EXISTS peer_students_manage_policy ON public.peer_students;
DROP POLICY IF EXISTS peer_students_peer_view ON public.peer_students;
DROP POLICY IF EXISTS peer_students_self_read ON public.peer_students;
DROP POLICY IF EXISTS peer_students_select ON public.peer_students;
DROP POLICY IF EXISTS peer_students_insert ON public.peer_students;
DROP POLICY IF EXISTS peer_students_update ON public.peer_students;
DROP POLICY IF EXISTS peer_students_delete ON public.peer_students;

CREATE POLICY peer_students_select ON public.peer_students
  FOR SELECT TO authenticated
  USING (
    id IN (SELECT public.my_student_ids())
    OR assigned_peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY peer_students_insert ON public.peer_students
  FOR INSERT TO authenticated
  WITH CHECK (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY peer_students_update ON public.peer_students
  FOR UPDATE TO authenticated
  USING (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY peer_students_delete ON public.peer_students
  FOR DELETE TO authenticated
  USING (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

-- peer_tutors
DROP POLICY IF EXISTS "Enable insert based on faculty_id" ON public.peer_tutors;
DROP POLICY IF EXISTS "Enable insert for faculty and incharge" ON public.peer_tutors;
DROP POLICY IF EXISTS peer_tutors_assigned_student_view ON public.peer_tutors;
DROP POLICY IF EXISTS peer_tutors_manage_policy ON public.peer_tutors;
DROP POLICY IF EXISTS peer_tutors_self_view ON public.peer_tutors;
DROP POLICY IF EXISTS peer_tutors_student_dept_read ON public.peer_tutors;
DROP POLICY IF EXISTS peer_tutors_select ON public.peer_tutors;
DROP POLICY IF EXISTS peer_tutors_insert ON public.peer_tutors;
DROP POLICY IF EXISTS peer_tutors_update ON public.peer_tutors;
DROP POLICY IF EXISTS peer_tutors_delete ON public.peer_tutors;

CREATE POLICY peer_tutors_select ON public.peer_tutors
  FOR SELECT TO authenticated
  USING (
    id IN (SELECT public.my_peer_tutor_ids())
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR faculty_id IN (SELECT public.my_student_faculty_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY peer_tutors_insert ON public.peer_tutors
  FOR INSERT TO authenticated
  WITH CHECK (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY peer_tutors_update ON public.peer_tutors
  FOR UPDATE TO authenticated
  USING (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY peer_tutors_delete ON public.peer_tutors
  FOR DELETE TO authenticated
  USING (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

-- classes
DROP POLICY IF EXISTS classes_manage_policy ON public.classes;
DROP POLICY IF EXISTS classes_select ON public.classes;
DROP POLICY IF EXISTS classes_student_section_read ON public.classes;
DROP POLICY IF EXISTS classes_insert ON public.classes;
DROP POLICY IF EXISTS classes_update ON public.classes;
DROP POLICY IF EXISTS classes_delete ON public.classes;

CREATE POLICY classes_select ON public.classes
  FOR SELECT TO authenticated
  USING (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR faculty_id IN (SELECT public.my_peer_tutor_faculty_ids())
    OR faculty_id IN (SELECT public.my_student_faculty_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY classes_insert ON public.classes
  FOR INSERT TO authenticated
  WITH CHECK (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY classes_update ON public.classes
  FOR UPDATE TO authenticated
  USING (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY classes_delete ON public.classes
  FOR DELETE TO authenticated
  USING (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

-- scheduled_classes
DROP POLICY IF EXISTS scheduled_classes_faculty_all ON public.scheduled_classes;
DROP POLICY IF EXISTS scheduled_classes_peer_insert ON public.scheduled_classes;
DROP POLICY IF EXISTS scheduled_classes_peer_select ON public.scheduled_classes;
DROP POLICY IF EXISTS scheduled_classes_peer_update ON public.scheduled_classes;
DROP POLICY IF EXISTS scheduled_classes_student_section_read ON public.scheduled_classes;
DROP POLICY IF EXISTS scheduled_classes_select ON public.scheduled_classes;
DROP POLICY IF EXISTS scheduled_classes_insert ON public.scheduled_classes;
DROP POLICY IF EXISTS scheduled_classes_update ON public.scheduled_classes;
DROP POLICY IF EXISTS scheduled_classes_delete ON public.scheduled_classes;

CREATE POLICY scheduled_classes_select ON public.scheduled_classes
  FOR SELECT TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR faculty_id IN (SELECT public.my_student_faculty_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY scheduled_classes_insert ON public.scheduled_classes
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_peer_tutor_in_batch(peer_tutor_id, faculty_id)
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY scheduled_classes_update ON public.scheduled_classes
  FOR UPDATE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    public.is_my_peer_tutor_in_batch(peer_tutor_id, faculty_id)
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY scheduled_classes_delete ON public.scheduled_classes
  FOR DELETE TO authenticated
  USING (
    faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

-- additional_classes
DROP POLICY IF EXISTS additional_classes_faculty_manage ON public.additional_classes;
DROP POLICY IF EXISTS additional_classes_peer_manage ON public.additional_classes;
DROP POLICY IF EXISTS additional_classes_student_read ON public.additional_classes;
DROP POLICY IF EXISTS additional_classes_select ON public.additional_classes;
DROP POLICY IF EXISTS additional_classes_insert ON public.additional_classes;
DROP POLICY IF EXISTS additional_classes_update ON public.additional_classes;
DROP POLICY IF EXISTS additional_classes_delete ON public.additional_classes;

CREATE POLICY additional_classes_select ON public.additional_classes
  FOR SELECT TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR faculty_id IN (SELECT public.my_student_faculty_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY additional_classes_insert ON public.additional_classes
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_peer_tutor_in_batch(peer_tutor_id, faculty_id)
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY additional_classes_update ON public.additional_classes
  FOR UPDATE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    public.is_my_peer_tutor_in_batch(peer_tutor_id, faculty_id)
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY additional_classes_delete ON public.additional_classes
  FOR DELETE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR faculty_id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

-- additional_class_attendance (eliminates 117-SubPlan nested RLS timeout)
DROP POLICY IF EXISTS additional_class_attendance_delete ON public.additional_class_attendance;
DROP POLICY IF EXISTS additional_class_attendance_insert ON public.additional_class_attendance;
DROP POLICY IF EXISTS additional_class_attendance_select ON public.additional_class_attendance;
DROP POLICY IF EXISTS additional_class_attendance_student_self_read ON public.additional_class_attendance;
DROP POLICY IF EXISTS additional_class_attendance_update ON public.additional_class_attendance;

CREATE POLICY additional_class_attendance_select ON public.additional_class_attendance
  FOR SELECT TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR student_id IN (SELECT public.my_student_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY additional_class_attendance_insert ON public.additional_class_attendance
  FOR INSERT TO authenticated
  WITH CHECK (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY additional_class_attendance_update ON public.additional_class_attendance
  FOR UPDATE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY additional_class_attendance_delete ON public.additional_class_attendance
  FOR DELETE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

-- attendance
DROP POLICY IF EXISTS attendance_peer_delete ON public.attendance;
DROP POLICY IF EXISTS attendance_peer_insert ON public.attendance;
DROP POLICY IF EXISTS attendance_peer_update ON public.attendance;
DROP POLICY IF EXISTS attendance_select ON public.attendance;
DROP POLICY IF EXISTS attendance_student_self_read ON public.attendance;
DROP POLICY IF EXISTS attendance_insert ON public.attendance;
DROP POLICY IF EXISTS attendance_update ON public.attendance;
DROP POLICY IF EXISTS attendance_delete ON public.attendance;

CREATE POLICY attendance_select ON public.attendance
  FOR SELECT TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR student_id IN (SELECT public.my_student_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY attendance_insert ON public.attendance
  FOR INSERT TO authenticated
  WITH CHECK (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY attendance_update ON public.attendance
  FOR UPDATE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY attendance_delete ON public.attendance
  FOR DELETE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

-- departments
DROP POLICY IF EXISTS "Enable read access for formatted users" ON public.departments;
DROP POLICY IF EXISTS departments_manage_policy ON public.departments;
DROP POLICY IF EXISTS departments_select ON public.departments;
DROP POLICY IF EXISTS departments_insert ON public.departments;
DROP POLICY IF EXISTS departments_update ON public.departments;
DROP POLICY IF EXISTS departments_delete ON public.departments;

CREATE POLICY departments_select ON public.departments
  FOR SELECT TO authenticated
  USING (true);

CREATE POLICY departments_insert ON public.departments
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_or_superadmin()));

CREATE POLICY departments_update ON public.departments
  FOR UPDATE TO authenticated
  USING (
    id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    id IN (SELECT public.my_faculty_dept_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY departments_delete ON public.departments
  FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_or_superadmin()));

-- peer_tutor_renumerations
DROP POLICY IF EXISTS "Enable all actions for authenticated users" ON public.peer_tutor_renumerations;
DROP POLICY IF EXISTS "Faculty full access" ON public.peer_tutor_renumerations;
DROP POLICY IF EXISTS "Peer Tutor insert own" ON public.peer_tutor_renumerations;
DROP POLICY IF EXISTS "Peer Tutor update own" ON public.peer_tutor_renumerations;
DROP POLICY IF EXISTS "Peer Tutor view own" ON public.peer_tutor_renumerations;
DROP POLICY IF EXISTS renumerations_select ON public.peer_tutor_renumerations;
DROP POLICY IF EXISTS renumerations_insert ON public.peer_tutor_renumerations;
DROP POLICY IF EXISTS renumerations_update ON public.peer_tutor_renumerations;
DROP POLICY IF EXISTS renumerations_delete ON public.peer_tutor_renumerations;

CREATE POLICY renumerations_select ON public.peer_tutor_renumerations
  FOR SELECT TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY renumerations_insert ON public.peer_tutor_renumerations
  FOR INSERT TO authenticated
  WITH CHECK (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY renumerations_update ON public.peer_tutor_renumerations
  FOR UPDATE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  )
  WITH CHECK (
    peer_tutor_id IN (SELECT public.my_peer_tutor_ids())
    OR peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

CREATE POLICY renumerations_delete ON public.peer_tutor_renumerations
  FOR DELETE TO authenticated
  USING (
    peer_tutor_id IN (SELECT public.my_faculty_peer_tutor_ids())
    OR (SELECT public.is_admin_or_superadmin())
  );

-- ----------------------------------------------------------------------------
-- 4. Historical misattributed record cleanup
-- ----------------------------------------------------------------------------

-- 4a. Move 232 pre-Sept-2026 additional_classes from IT - ODD SEM -> IT
UPDATE public.additional_classes
SET faculty_id = 'fe7352a4-ae0a-45e1-a494-38e8fa61c7f7',
    dept = 'IT'
WHERE faculty_id = '833dae44-1587-41c4-b010-15c699c384cd'
  AND class_date < '2026-09-01';

-- 4b. Move 10 pre-Sept-2026 c programming additional_classes from IT - Second Year -> IT - FIRST YEAR
UPDATE public.additional_classes
SET faculty_id = 'c6bf2c1b-4938-43b2-a52b-e0adb40089b7',
    dept = 'IT - FIRST YEAR'
WHERE faculty_id = '55dfa560-33da-490d-81cb-1daadfb08355'
  AND subject_name ILIKE 'c programming'
  AND class_date < '2026-09-01';

-- 4c. Move 5 stale pre-July-2026 peer_tutors (dept = 'AI & DS', 0 classes in AIDS (ODD SEM)) -> AI & DS (EVEN SEM)
UPDATE public.peer_tutors pt
SET faculty_id = 'b72fb79f-5b80-49f4-957b-46c4ba5c654c',
    dept = 'AI & DS (EVEN SEM)'
WHERE pt.faculty_id = '1f5a907f-3158-4a65-b9fd-67fc651d9bc5'
  AND pt.dept = 'AI & DS'
  AND pt.created_at < '2026-07-01'
  AND NOT EXISTS (
    SELECT 1 FROM public.scheduled_classes sc
    WHERE sc.peer_tutor_id = pt.id AND sc.faculty_id = '1f5a907f-3158-4a65-b9fd-67fc651d9bc5'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.additional_classes ac
    WHERE ac.peer_tutor_id = pt.id AND ac.faculty_id = '1f5a907f-3158-4a65-b9fd-67fc651d9bc5'
  );

-- 4d. Move 6 stale pre-July-2026 peer_students (dept IN ('AI & DS', 'AIDS'), excluding rajakumaran.23ads@sonatech.ac.in) -> AI & DS (EVEN SEM)
UPDATE public.peer_students ps
SET faculty_id = 'b72fb79f-5b80-49f4-957b-46c4ba5c654c',
    dept = 'AI & DS (EVEN SEM)'
WHERE ps.faculty_id = '1f5a907f-3158-4a65-b9fd-67fc651d9bc5'
  AND ps.dept IN ('AI & DS', 'AIDS')
  AND ps.created_at < '2026-07-01'
  AND (ps.email IS NULL OR lower(trim(ps.email)) <> 'rajakumaran.23ads@sonatech.ac.in');
