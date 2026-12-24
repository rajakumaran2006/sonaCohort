-- Run once in Supabase SQL Editor to drop legacy global email uniqueness constraints
-- (Per-batch unique indexes idx_peer_tutors_batch_email_unique and
--  idx_peer_students_batch_email_unique are already created and active.)
ALTER TABLE public.peer_tutors
  DROP CONSTRAINT IF EXISTS peer_tutors_email_key;

DROP INDEX IF EXISTS public.unique_student_email;
