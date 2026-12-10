BEGIN;

CREATE OR REPLACE FUNCTION public.merge_enrollment_meta(p_enrollment_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_meta jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Patch must be a JSON object';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_patch) AS key
    WHERE key IN ('folio', 'plan_version_id', 'plan_version')
  ) THEN
    RAISE EXCEPTION 'Reserved enrollment keys cannot be written through this function'
      USING ERRCODE = '42501';
  END IF;

  -- meta || patch runs in a single UPDATE, so concurrent callers keep both changes.
  UPDATE public.enrollments e
     SET meta = coalesce(e.meta, '{}'::jsonb) || p_patch,
         updated_at = now()
   WHERE e.id = p_enrollment_id
     AND (
       public.is_staff()
       OR EXISTS (
         SELECT 1 FROM public.guardians g
         WHERE g.id = e.guardian_id AND g.owner_id = v_uid
       )
     )
  RETURNING e.meta INTO v_meta;

  IF v_meta IS NULL THEN
    RAISE EXCEPTION 'Enrollment not accessible' USING ERRCODE = '42501';
  END IF;
  RETURN v_meta;
END;
$$;

REVOKE ALL ON FUNCTION public.merge_enrollment_meta(uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.merge_enrollment_meta(uuid, jsonb) TO authenticated;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.merge_enrollment_meta(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'merge_enrollment_meta has unsafe inherited privileges';
  END IF;
END;
$$;

COMMIT;
