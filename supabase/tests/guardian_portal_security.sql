-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA extensions;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT current_setting('request.jwt.claims', true)::jsonb->>'role'
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY, email text, first_name text, last_name text
);
CREATE TABLE public.guardians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  email text,
  first_name text,
  last_name text,
  run text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.enrollments (id uuid PRIMARY KEY, guardian_id uuid, updated_at timestamptz DEFAULT now());
CREATE TABLE public.cursos (id uuid PRIMARY KEY, nom_curso text);
CREATE TABLE public.students (
  id uuid PRIMARY KEY, whole_name text, first_name text, apellido_paterno text,
  apellido_materno text, run text, date_of_birth date, genero text, nombre_social text,
  nacionalidad text, direccion text, comuna text, curso uuid
);
CREATE TABLE public.student_guardian (student_id uuid, guardian_id uuid);
CREATE TABLE public.guardian_intake_surveys (guardian_id uuid, updated_at timestamptz DEFAULT now());
CREATE TABLE public.enrollment_students (enrollment_id uuid, student_id uuid);
CREATE TABLE public.enrollment_documents (id uuid PRIMARY KEY, enrollment_id uuid);
CREATE TABLE public.fee (id uuid PRIMARY KEY, student_id uuid, year_academico int, due_date date);

\ir ../migrations/20261209110001_protect_guardian_provisioning.sql
\ir ../migrations/20261209110002_protect_guardian_portal.sql

INSERT INTO public.profiles VALUES
  ('10000000-0000-0000-0000-000000000001', 'one@example.test', 'One', 'User'),
  ('20000000-0000-0000-0000-000000000002', 'two@example.test', 'Two', 'User'),
  ('30000000-0000-0000-0000-000000000003', 'three@example.test', 'Three', 'User');
INSERT INTO public.guardians (id, owner_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002');
INSERT INTO public.students (id, whole_name, first_name) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Test Student', 'Test');
INSERT INTO public.student_guardian VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001');
INSERT INTO public.enrollments (id, guardian_id) VALUES
  ('cccccccc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001');
INSERT INTO public.enrollment_students VALUES
  ('cccccccc-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001');
INSERT INTO public.enrollment_documents VALUES
  ('dddddddd-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001');
INSERT INTO public.fee (id, student_id, year_academico) VALUES
  ('eeeeeeee-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', extract(year from now())::int);

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.guardian_portal_bootstrap(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anonymous portal access was allowed';
  END IF;
END $$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
DO $$
DECLARE payload jsonb;
BEGIN
  payload := public.guardian_portal_bootstrap(auth.uid());
  IF payload #>> '{guardian,owner_id}' IS DISTINCT FROM auth.uid()::text
     OR payload #>> '{students,0,id}' IS DISTINCT FROM 'bbbbbbbb-0000-0000-0000-000000000001'
     OR payload #>> '{enrollment,id}' IS DISTINCT FROM 'cccccccc-0000-0000-0000-000000000001'
     OR payload #>> '{enrollment_student_ids,0}' IS DISTINCT FROM 'bbbbbbbb-0000-0000-0000-000000000001'
     OR payload #>> '{enrollment_documents,0,id}' IS DISTINCT FROM 'dddddddd-0000-0000-0000-000000000001'
     OR payload #>> '{fees,0,id}' IS DISTINCT FROM 'eeeeeeee-0000-0000-0000-000000000001' THEN
    RAISE EXCEPTION 'own portal data was not preserved';
  END IF;
  BEGIN
    PERFORM public.guardian_portal_bootstrap('20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'another user''s portal was accessible';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"30000000-0000-0000-0000-000000000003","role":"authenticated"}', false);
DO $$ BEGIN
  IF public.guardian_portal_bootstrap(auth.uid()) #>> '{guardian,owner_id}' IS DISTINCT FROM auth.uid()::text THEN
    RAISE EXCEPTION 'portal did not provision own guardian';
  END IF;
END $$;
RESET ROLE;

SET ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false);
DO $$ BEGIN
  IF public.guardian_portal_bootstrap('20000000-0000-0000-0000-000000000002') #>> '{guardian,owner_id}'
     IS DISTINCT FROM '20000000-0000-0000-0000-000000000002' THEN
    RAISE EXCEPTION 'service role portal access failed';
  END IF;
END $$;
RESET ROLE;
