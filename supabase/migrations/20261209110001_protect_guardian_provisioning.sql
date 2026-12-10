BEGIN;

CREATE FUNCTION public.e1_create_guardian_for_profile_internal(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_guardian_id uuid;
  v_email text;
  v_first_name text;
  v_last_name text;
  v_run text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'ensure_guardian_for_user: p_user_id no puede ser NULL';
  END IF;

  SELECT id INTO v_guardian_id FROM public.guardians WHERE owner_id = p_user_id LIMIT 1;
  IF v_guardian_id IS NOT NULL THEN
    RETURN v_guardian_id;
  END IF;

  SELECT email,
         coalesce(nullif(trim(first_name), ''), 'Apoderado'),
         coalesce(nullif(trim(last_name), ''), 'Sin Apellido')
    INTO v_email, v_first_name, v_last_name
    FROM public.profiles
   WHERE id = p_user_id;

  v_run := 'TMP-' || replace(substr(p_user_id::text, 1, 12), '-', '');

  INSERT INTO public.guardians (owner_id, email, first_name, last_name, run)
  VALUES (p_user_id, v_email, v_first_name, v_last_name, v_run)
  RETURNING id INTO v_guardian_id;

  RETURN v_guardian_id;
END;
$$;

REVOKE ALL ON FUNCTION public.e1_create_guardian_for_profile_internal(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ensure_guardian_for_user(p_user_id uuid DEFAULT auth.uid())
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'ensure_guardian_for_user: p_user_id no puede ser NULL';
  END IF;

  IF auth.role() IS DISTINCT FROM 'service_role' AND p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Cannot create or access another user''s guardian'
      USING ERRCODE = '42501';
  END IF;

  RETURN public.e1_create_guardian_for_profile_internal(p_user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_guardian_for_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_guardian_for_user(uuid) TO authenticated, service_role;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.ensure_guardian_for_user(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.e1_create_guardian_for_profile_internal(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.e1_create_guardian_for_profile_internal(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.e1_create_guardian_for_profile_internal(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Guardian provisioning functions have unsafe inherited privileges';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_auto_create_guardian()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM public.e1_create_guardian_for_profile_internal(NEW.id);
  RETURN NEW;
END;
$$;

COMMIT;
