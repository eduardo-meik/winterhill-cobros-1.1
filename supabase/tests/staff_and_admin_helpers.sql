-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO authenticated;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'asist', 'readonly', 'guardian')),
  first_name text,
  last_name text
);
CREATE TABLE public.guardian_intake_surveys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guardian_id uuid,
  year integer,
  status text,
  submitted_at timestamptz,
  updated_at timestamptz
);
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

\ir ../migrations/20250514155642_empty_mode.sql
\ir ../migrations/20251115000001_staff_intake_rpcs.sql

INSERT INTO public.profiles (id, email, role) VALUES
  ('10000000-0000-0000-0000-000000000001', 'admin@example.test', 'admin'),
  ('20000000-0000-0000-0000-000000000002', 'asist@example.test', 'asist'),
  ('30000000-0000-0000-0000-000000000003', 'guardian@example.test', 'guardian');

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
DO $$ BEGIN
  IF NOT public.is_staff() OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin was not detected as staff';
  END IF;
  -- Reading all profiles must not recurse through the profiles policy.
  IF (SELECT count(*) FROM public.profiles) <> 3 THEN
    RAISE EXCEPTION 'admin could not read every profile';
  END IF;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"20000000-0000-0000-0000-000000000002"}', false);
DO $$ BEGIN
  IF NOT public.is_staff() OR public.is_admin() THEN
    RAISE EXCEPTION 'assistant staff detection is wrong';
  END IF;
  IF (SELECT count(*) FROM public.profiles) <> 1 THEN
    RAISE EXCEPTION 'assistant read profiles outside its own row';
  END IF;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"30000000-0000-0000-0000-000000000003"}', false);
DO $$ BEGIN
  IF public.is_staff() OR public.is_admin() THEN
    RAISE EXCEPTION 'guardian was detected as staff';
  END IF;
  IF (SELECT count(*) FROM public.profiles) <> 1 THEN
    RAISE EXCEPTION 'guardian read other profiles';
  END IF;
  BEGIN
    INSERT INTO public.profiles (id, email, role)
    VALUES ('40000000-0000-0000-0000-000000000004', 'other@example.test', 'admin');
    RAISE EXCEPTION 'guardian inserted another profile' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Uppercase roles are invalid by constraint, so a reproduced install cannot grant staff by case.
DO $$ BEGIN
  BEGIN
    INSERT INTO public.profiles (id, email, role)
    VALUES ('50000000-0000-0000-0000-000000000005', 'upper@example.test', 'ADMIN');
    RAISE EXCEPTION 'uppercase role was accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
