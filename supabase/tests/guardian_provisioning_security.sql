-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT current_setting('request.jwt.claims', true)::jsonb->>'role'
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  first_name text NOT NULL,
  last_name text NOT NULL
);
CREATE TABLE public.guardians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id),
  email text,
  first_name text NOT NULL,
  last_name text NOT NULL,
  run text NOT NULL
);

\ir ../migrations/20261209110001_protect_guardian_provisioning.sql

CREATE TRIGGER trg_profiles_auto_guardian
  AFTER INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_auto_create_guardian();

SELECT set_config('request.jwt.claims', '{"role":"anon"}', false);
INSERT INTO public.profiles VALUES
  ('10000000-0000-0000-0000-000000000001', 'one@example.test', 'One', 'User'),
  ('20000000-0000-0000-0000-000000000002', 'two@example.test', 'Two', 'User');
DO $$ BEGIN
  IF (SELECT count(*) FROM public.guardians) <> 2 THEN
    RAISE EXCEPTION 'profile trigger failed without an authenticated user';
  END IF;
  IF has_function_privilege('anon', 'public.ensure_guardian_for_user(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.e1_create_guardian_for_profile_internal(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.e1_create_guardian_for_profile_internal(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.e1_create_guardian_for_profile_internal(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'guardian provisioning privileges are unsafe';
  END IF;
END $$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
DO $$ BEGIN
  IF public.ensure_guardian_for_user() IS NULL THEN
    RAISE EXCEPTION 'own guardian was not returned';
  END IF;
  BEGIN
    PERFORM public.ensure_guardian_for_user('20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'another user''s guardian was accessible';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.e1_create_guardian_for_profile_internal('20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'internal provisioning was accessible';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

DELETE FROM public.guardians WHERE owner_id IN (
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002'
);
SET ROLE authenticated;
DO $$ BEGIN
  IF public.ensure_guardian_for_user() IS NULL THEN
    RAISE EXCEPTION 'own guardian was not created';
  END IF;
  BEGIN
    PERFORM public.ensure_guardian_for_user('20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'another user''s guardian was created';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false);
SELECT public.ensure_guardian_for_user('20000000-0000-0000-0000-000000000002');
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.guardians
    WHERE owner_id = '20000000-0000-0000-0000-000000000002' AND first_name = 'Two'
  ) THEN
    RAISE EXCEPTION 'service role provisioning failed';
  END IF;
END $$;
