CREATE OR REPLACE FUNCTION public.protect_profile_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.role IS NOT DISTINCT FROM OLD.role
     AND NEW.id IS NOT DISTINCT FROM OLD.id THEN
    RETURN NEW;
  END IF;

  IF auth.role() = 'service_role'
     OR (session_user = 'postgres' AND v_uid IS NULL)
     OR EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = v_uid AND lower(role) = 'admin'
     ) THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' AND lower(OLD.role) = 'guardian' THEN
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' AND lower(NEW.role) = 'guardian' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.id = OLD.id AND NEW.id = v_uid
     AND coalesce(OLD.role, '') = '' AND lower(NEW.role) = 'guardian' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Only an administrator can change profile roles'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_role ON public.profiles;
CREATE TRIGGER protect_profile_role
  BEFORE INSERT OR UPDATE OF id, role OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_first_name text;
  v_last_name text;
BEGIN
  v_first_name := coalesce(nullif(trim(NEW.raw_user_meta_data->>'first_name'), ''), 'Usuario');
  v_last_name := coalesce(nullif(trim(NEW.raw_user_meta_data->>'last_name'), ''), 'Nuevo');

  INSERT INTO public.profiles (id, email, role, first_name, last_name, created_at)
  VALUES (NEW.id, NEW.email, 'guardian', v_first_name, v_last_name, now())
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        role = coalesce(public.profiles.role, EXCLUDED.role),
        first_name = coalesce(nullif(public.profiles.first_name, ''), EXCLUDED.first_name),
        last_name = coalesce(nullif(public.profiles.last_name, ''), EXCLUDED.last_name);

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.ensure_profile_for_current_user(p_role text DEFAULT 'guardian')
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No auth.uid() in context';
  END IF;

  IF lower(coalesce(p_role, 'guardian')) <> 'guardian' THEN
    RAISE EXCEPTION 'Only guardian profiles can be created through this function'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
    RETURN;
  END IF;

  INSERT INTO public.profiles (id, email, role, first_name, last_name)
  SELECT u.id, u.email, 'guardian',
         coalesce(u.raw_user_meta_data->>'first_name', ''),
         coalesce(u.raw_user_meta_data->>'last_name', '')
  FROM auth.users u
  WHERE u.id = v_uid
  ON CONFLICT (id) DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
    RAISE EXCEPTION 'Authenticated user has no profile or auth record';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_profile_for_current_user(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_profile_for_current_user(text) TO authenticated;
