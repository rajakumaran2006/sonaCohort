-- Strict Multi-Batch Isolation Migration
-- Idempotent migration adding batch UUID foreign keys, backfilling legacy/mis-keyed rows,
-- updating leaderboard_scoring_config constraints, and updating get_peer_leaderboard RPC.

-- 1. Add batch UUID columns where missing
ALTER TABLE public.faculty_allocations
  ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id) ON DELETE CASCADE;

ALTER TABLE public.leaderboard_scoring_config
  ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id) ON DELETE CASCADE;

DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    ALTER TABLE public.notifications
      ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id) ON DELETE CASCADE;
  END IF;
END $$;

ALTER TABLE public.additional_classes
  ADD COLUMN IF NOT EXISTS faculty_id uuid REFERENCES public.departments(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS dept text;

-- 2. Safely drop any FK on feedback_forms.faculty_id or renumeration_templates.faculty_id
--    that points to auth.users(id) so departments.id (batch UUID) can always be stored.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT tc.table_schema, tc.table_name, tc.constraint_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = 'public'
      AND tc.table_name IN ('feedback_forms', 'renumeration_templates')
      AND kcu.column_name = 'faculty_id'
      AND ccu.table_name = 'users'
  LOOP
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS %I', r.table_schema, r.table_name, r.constraint_name);
  END LOOP;
END $$;

-- 3. Backfill and remap data safely

-- 3a. Backfill faculty_allocations.department_id where departments.name matches uniquely
WITH unique_depts AS (
  SELECT lower(trim(name)) AS norm_name, (array_agg(id))[1] AS id
  FROM public.departments
  GROUP BY lower(trim(name))
  HAVING count(*) = 1
)
UPDATE public.faculty_allocations fa
SET department_id = ud.id
FROM unique_depts ud
WHERE fa.department_id IS NULL
  AND lower(trim(fa.dept)) = ud.norm_name;

-- 3b. Backfill leaderboard_scoring_config.department_id where departments.name matches uniquely
WITH unique_depts AS (
  SELECT lower(trim(name)) AS norm_name, (array_agg(id))[1] AS id
  FROM public.departments
  GROUP BY lower(trim(name))
  HAVING count(*) = 1
)
UPDATE public.leaderboard_scoring_config lsc
SET department_id = ud.id
FROM unique_depts ud
WHERE lsc.department_id IS NULL
  AND lower(trim(lsc.department)) = ud.norm_name;

-- 3c. Remap rows in peer_tutors, peer_students, classes, scheduled_classes where faculty_id
--     is NULL or does not reference a valid departments.id (e.g. legacy auth.users.id)
--     using exact unique departments.name match first (handles multi-batch owners accurately).
WITH unique_depts AS (
  SELECT lower(trim(name)) AS norm_name, (array_agg(id))[1] AS id
  FROM public.departments
  GROUP BY lower(trim(name))
  HAVING count(*) = 1
)
UPDATE public.peer_tutors pt
SET faculty_id = ud.id
FROM unique_depts ud
WHERE (pt.faculty_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.id = pt.faculty_id))
  AND lower(trim(pt.dept)) = ud.norm_name;

WITH unique_depts AS (
  SELECT lower(trim(name)) AS norm_name, (array_agg(id))[1] AS id
  FROM public.departments
  GROUP BY lower(trim(name))
  HAVING count(*) = 1
)
UPDATE public.peer_students ps
SET faculty_id = ud.id
FROM unique_depts ud
WHERE (ps.faculty_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.id = ps.faculty_id))
  AND lower(trim(ps.dept)) = ud.norm_name;

WITH unique_depts AS (
  SELECT lower(trim(name)) AS norm_name, (array_agg(id))[1] AS id
  FROM public.departments
  GROUP BY lower(trim(name))
  HAVING count(*) = 1
)
UPDATE public.classes c
SET faculty_id = ud.id
FROM unique_depts ud
WHERE (c.faculty_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.id = c.faculty_id))
  AND lower(trim(c.dept)) = ud.norm_name;

WITH unique_depts AS (
  SELECT lower(trim(name)) AS norm_name, (array_agg(id))[1] AS id
  FROM public.departments
  GROUP BY lower(trim(name))
  HAVING count(*) = 1
)
UPDATE public.scheduled_classes sc
SET faculty_id = ud.id
FROM unique_depts ud
WHERE (sc.faculty_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.id = sc.faculty_id))
  AND lower(trim(sc.dept)) = ud.norm_name;

-- 3d. Remap remaining rows where faculty_id accidentally stored auth.users.id instead of departments.id
--     when that user's email manages exactly one batch/department
WITH single_owner_depts AS (
  SELECT lower(trim(faculty_email)) AS norm_email, (array_agg(id))[1] AS dept_id
  FROM public.departments
  WHERE faculty_email IS NOT NULL
  GROUP BY lower(trim(faculty_email))
  HAVING count(*) = 1
)
UPDATE public.peer_tutors pt
SET faculty_id = sod.dept_id
FROM auth.users u
JOIN single_owner_depts sod ON lower(trim(u.email)) = sod.norm_email
WHERE pt.faculty_id = u.id
  AND NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.id = pt.faculty_id);

WITH single_owner_depts AS (
  SELECT lower(trim(faculty_email)) AS norm_email, (array_agg(id))[1] AS dept_id
  FROM public.departments
  WHERE faculty_email IS NOT NULL
  GROUP BY lower(trim(faculty_email))
  HAVING count(*) = 1
)
UPDATE public.peer_students ps
SET faculty_id = sod.dept_id
FROM auth.users u
JOIN single_owner_depts sod ON lower(trim(u.email)) = sod.norm_email
WHERE ps.faculty_id = u.id
  AND NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.id = ps.faculty_id);

WITH single_owner_depts AS (
  SELECT lower(trim(faculty_email)) AS norm_email, (array_agg(id))[1] AS dept_id
  FROM public.departments
  WHERE faculty_email IS NOT NULL
  GROUP BY lower(trim(faculty_email))
  HAVING count(*) = 1
)
UPDATE public.feedback_forms ff
SET faculty_id = sod.dept_id
FROM auth.users u
JOIN single_owner_depts sod ON lower(trim(u.email)) = sod.norm_email
WHERE ff.faculty_id = u.id
  AND NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.id = ff.faculty_id);

WITH single_owner_depts AS (
  SELECT lower(trim(faculty_email)) AS norm_email, (array_agg(id))[1] AS dept_id
  FROM public.departments
  WHERE faculty_email IS NOT NULL
  GROUP BY lower(trim(faculty_email))
  HAVING count(*) = 1
)
UPDATE public.renumeration_templates rt
SET faculty_id = sod.dept_id::text
FROM auth.users u
JOIN single_owner_depts sod ON lower(trim(u.email)) = sod.norm_email
WHERE rt.faculty_id = u.id::text
  AND NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.id::text = rt.faculty_id);

-- 3e. Backfill additional_classes.faculty_id and additional_classes.dept from peer_tutors
--     AFTER peer_tutors.faculty_id has been remapped to valid departments.id values
UPDATE public.additional_classes ac
SET
  faculty_id = COALESCE(ac.faculty_id, pt.faculty_id),
  dept = COALESCE(ac.dept, pt.dept)
FROM public.peer_tutors pt
WHERE ac.peer_tutor_id = pt.id
  AND EXISTS (SELECT 1 FROM public.departments d WHERE d.id = pt.faculty_id)
  AND (ac.faculty_id IS NULL OR ac.dept IS NULL);

-- 4. Update leaderboard_scoring_config constraints so batch UUID is the unique key
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT tc.constraint_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu
      ON tc.constraint_name = ccu.constraint_name
      AND tc.table_schema = ccu.table_schema
    WHERE tc.table_schema = 'public'
      AND tc.table_name = 'leaderboard_scoring_config'
      AND tc.constraint_type = 'UNIQUE'
      AND ccu.column_name = 'department'
  LOOP
    EXECUTE format('ALTER TABLE public.leaderboard_scoring_config DROP CONSTRAINT IF EXISTS %I', r.constraint_name);
  END LOOP;
END $$;

DROP INDEX IF EXISTS public.leaderboard_scoring_config_department_key;
CREATE UNIQUE INDEX IF NOT EXISTS leaderboard_scoring_config_department_id_uidx
  ON public.leaderboard_scoring_config (department_id)
  WHERE department_id IS NOT NULL;

-- 5. Replace get_peer_leaderboard RPC to enforce strict target_faculty_id isolation
DROP FUNCTION IF EXISTS public.get_peer_leaderboard(text, text);
DROP FUNCTION IF EXISTS public.get_peer_leaderboard(text, text, uuid);

CREATE OR REPLACE FUNCTION public.get_peer_leaderboard(
  target_dept text DEFAULT NULL,
  target_year text DEFAULT NULL,
  target_faculty_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  name text,
  year text,
  dept text,
  score bigint,
  rank bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH filtered_tutors AS (
    SELECT pt.id, pt.name::text AS name, pt.year::text AS year, pt.dept::text AS dept, pt.faculty_id
    FROM public.peer_tutors pt
    WHERE (
      (target_faculty_id IS NOT NULL AND pt.faculty_id = target_faculty_id)
      OR
      (target_faculty_id IS NULL AND target_dept IS NOT NULL AND lower(trim(pt.dept)) = lower(trim(target_dept)))
    )
    AND (target_year IS NULL OR target_year = '' OR lower(target_year) = 'all' OR pt.year = target_year)
  ),
  tutor_scores AS (
    SELECT
      ft.id,
      ft.name,
      ft.year,
      ft.dept,
      COUNT(sc.id)::bigint AS score
    FROM filtered_tutors ft
    LEFT JOIN public.scheduled_classes sc
      ON sc.peer_tutor_id = ft.id
      AND sc.completion_status = 'completed'
      AND (target_faculty_id IS NULL OR sc.faculty_id = target_faculty_id)
    GROUP BY ft.id, ft.name, ft.year, ft.dept
  )
  SELECT
    ts.id,
    ts.name,
    ts.year,
    ts.dept,
    ts.score,
    dense_rank() OVER (ORDER BY ts.score DESC, ts.name ASC)::bigint AS rank
  FROM tutor_scores ts
  ORDER BY rank ASC, ts.name ASC;
$$;

REVOKE EXECUTE ON FUNCTION public.get_peer_leaderboard(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_peer_leaderboard(text, text, uuid) TO authenticated, service_role;

-- 6. Create performance indexes on batch UUID columns
CREATE INDEX IF NOT EXISTS idx_peer_tutors_faculty_id ON public.peer_tutors (faculty_id);
CREATE INDEX IF NOT EXISTS idx_peer_students_faculty_id ON public.peer_students (faculty_id);
CREATE INDEX IF NOT EXISTS idx_classes_faculty_id ON public.classes (faculty_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_classes_faculty_id ON public.scheduled_classes (faculty_id);
CREATE INDEX IF NOT EXISTS idx_additional_classes_faculty_id ON public.additional_classes (faculty_id);
CREATE INDEX IF NOT EXISTS idx_faculty_allocations_department_id ON public.faculty_allocations (department_id);
CREATE INDEX IF NOT EXISTS idx_feedback_forms_faculty_id ON public.feedback_forms (faculty_id);
CREATE INDEX IF NOT EXISTS idx_renumeration_templates_faculty_id ON public.renumeration_templates (faculty_id);
CREATE INDEX IF NOT EXISTS idx_exams_department_id ON public.exams (department_id);

DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_notifications_department_id ON public.notifications (department_id);
  END IF;
END $$;
