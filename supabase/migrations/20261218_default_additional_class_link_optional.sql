Some of the tutors of third year while downloading the report they also got their previous sem papers ma. Kindly look into it-- Migration: Toggle off mandatory additional class link for all existing departments
-- and set the default for new departments to false (faculty can still enable per batch).

ALTER TABLE public.departments
  ALTER COLUMN is_class_link_mandatory SET DEFAULT false;

UPDATE public.departments
SET is_class_link_mandatory = false
WHERE is_class_link_mandatory IS DISTINCT FROM false;
