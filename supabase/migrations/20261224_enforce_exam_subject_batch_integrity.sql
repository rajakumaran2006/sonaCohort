-- Clean up any cross-batch exam_subjects (e.g., previous semester classes accidentally linked to a new batch's exam)
-- and prevent future cross-batch exam_subjects via a database trigger.

-- 1. Delete empty exam_marks tied to cross-batch exam_subjects (safety: only where class batch != exam batch)
DELETE FROM public.exam_marks em
USING public.exam_subjects es
JOIN public.exams e ON e.id = es.exam_id
JOIN public.classes c ON c.id = es.class_id
WHERE em.exam_subject_id = es.id
  AND es.class_id IS NOT NULL
  AND e.department_id IS NOT NULL
  AND c.faculty_id IS NOT NULL
  AND c.faculty_id <> e.department_id;

-- 2. Delete cross-batch exam_subjects rows
DELETE FROM public.exam_subjects es
USING public.exams e, public.classes c
WHERE es.exam_id = e.id
  AND es.class_id = c.id
  AND es.class_id IS NOT NULL
  AND e.department_id IS NOT NULL
  AND c.faculty_id IS NOT NULL
  AND c.faculty_id <> e.department_id;

-- 3. Trigger function to prevent cross-batch class_id links in exam_subjects forever
CREATE OR REPLACE FUNCTION public.enforce_exam_subject_same_batch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exam_batch_id uuid;
  v_class_batch_id uuid;
BEGIN
  IF NEW.class_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT department_id INTO v_exam_batch_id
  FROM public.exams
  WHERE id = NEW.exam_id;

  SELECT faculty_id INTO v_class_batch_id
  FROM public.classes
  WHERE id = NEW.class_id;

  IF v_exam_batch_id IS NOT NULL
     AND v_class_batch_id IS NOT NULL
     AND v_exam_batch_id <> v_class_batch_id THEN
    RAISE EXCEPTION 'Cannot link class (batch %) to exam (batch %): cross-batch exam_subjects are not allowed',
      v_class_batch_id, v_exam_batch_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_exam_subject_same_batch ON public.exam_subjects;

CREATE TRIGGER trg_enforce_exam_subject_same_batch
BEFORE INSERT OR UPDATE OF exam_id, class_id ON public.exam_subjects
FOR EACH ROW
EXECUTE FUNCTION public.enforce_exam_subject_same_batch();
