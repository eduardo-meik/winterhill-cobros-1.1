-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb);
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('admin', 'asist', 'readonly', 'guardian')),
  first_name text NOT NULL,
  last_name text NOT NULL,
  full_name text,
  avatar_url text,
  phone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT current_setting('request.jwt.claims', true)::jsonb->>'role'
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO authenticated, service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY profiles_owner_policy ON public.profiles FOR ALL TO public
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());
CREATE FUNCTION public.get_current_user_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT lower(role) FROM public.profiles WHERE id = auth.uid() LIMIT 1
$$;
CREATE POLICY profiles_admin_access ON public.profiles FOR ALL TO authenticated
  USING (public.get_current_user_role() = 'admin')
  WITH CHECK (public.get_current_user_role() = 'admin');
CREATE POLICY profiles_asist_access ON public.profiles FOR ALL TO authenticated
  USING (public.get_current_user_role() = 'asist')
  WITH CHECK (public.get_current_user_role() = 'asist');

\ir ../migrations/20261209093011_protect_profile_roles.sql

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-000000000001', 'guardian@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000002', 'asist@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000003', 'admin@example.test', '{}'),
  ('00000000-0000-0000-0000-000000000004', 'new@example.test', '{"first_name":"Nuevo"}');
INSERT INTO public.profiles (id, email, role, first_name, last_name) VALUES
  ('00000000-0000-0000-0000-000000000001', 'guardian@example.test', 'guardian', '', ''),
  ('00000000-0000-0000-0000-000000000002', 'asist@example.test', 'asist', '', ''),
  ('00000000-0000-0000-0000-000000000003', 'admin@example.test', 'admin', '', '');
UPDATE auth.users SET email = NULL WHERE id = '00000000-0000-0000-0000-000000000002';

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
SELECT public.ensure_profile_for_current_user('GUARDIAN');
UPDATE public.profiles SET first_name = 'Cambio permitido' WHERE id = auth.uid();
DO $$ BEGIN
  BEGIN
    PERFORM public.ensure_profile_for_current_user('admin');
    RAISE EXCEPTION 'guardian RPC escalation was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.profiles SET role = 'asist' WHERE id = auth.uid();
    RAISE EXCEPTION 'guardian direct escalation was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}', false);
SELECT public.ensure_profile_for_current_user('guardian');
DO $$ BEGIN
  IF (SELECT role FROM public.profiles WHERE id = auth.uid()) <> 'asist' THEN
    RAISE EXCEPTION 'ensure_profile downgraded staff';
  END IF;
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = auth.uid();
    RAISE EXCEPTION 'assistant escalation was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = '00000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'assistant changed another role';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.profiles SET id = '00000000-0000-0000-0000-000000000004'
      WHERE id = '00000000-0000-0000-0000-000000000003';
    RAISE EXCEPTION 'assistant transferred an administrator profile';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    DELETE FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000000003';
    RAISE EXCEPTION 'assistant deleted an administrator profile';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000004","role":"authenticated"}', false);
DO $$ BEGIN
  BEGIN
    INSERT INTO public.profiles (id, email, role, first_name, last_name)
    VALUES (auth.uid(), 'new@example.test', 'admin', '', '');
    RAISE EXCEPTION 'privileged profile insertion was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT public.ensure_profile_for_current_user('guardian');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'guardian' AND first_name = 'Nuevo') THEN
    RAISE EXCEPTION 'guardian profile creation failed';
  END IF;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', false);
UPDATE public.profiles SET role = 'asist' WHERE id = '00000000-0000-0000-0000-000000000001';
DELETE FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000000004';
DO $$ BEGIN
  IF (SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000000001') <> 'asist' THEN
    RAISE EXCEPTION 'administrator role change failed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000000004') THEN
    RAISE EXCEPTION 'administrator profile deletion failed';
  END IF;
END $$;

RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false);
UPDATE public.profiles SET role = 'guardian' WHERE id = '00000000-0000-0000-0000-000000000001';
RESET ROLE;

CREATE TRIGGER test_handle_new_user
  AFTER INSERT OR UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-000000000005', 'signup@example.test',
   '{"role":"admin","first_name":" Nuevo "}', '{"role":"asist"}');
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = '00000000-0000-0000-0000-000000000005'
      AND role = 'guardian' AND first_name = 'Nuevo' AND last_name = 'Nuevo'
  ) THEN
    RAISE EXCEPTION 'signup metadata assigned a privileged role or lost names';
  END IF;
END $$;

UPDATE public.profiles SET role = 'asist' WHERE id = '00000000-0000-0000-0000-000000000005';
UPDATE auth.users SET raw_user_meta_data = '{"role":"guardian"}'
  WHERE id = '00000000-0000-0000-0000-000000000005';
DO $$ BEGIN
  IF (SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000000005') <> 'asist' THEN
    RAISE EXCEPTION 'reprocessing signup downgraded a privileged role';
  END IF;
END $$;
