-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text NOT NULL);
CREATE TABLE public.guardians (id uuid PRIMARY KEY, owner_id uuid NOT NULL);
CREATE TABLE public.enrollments (
  id uuid PRIMARY KEY,
  guardian_id uuid NOT NULL REFERENCES public.guardians(id),
  meta jsonb,
  updated_at timestamptz
);
CREATE FUNCTION public.is_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'asist'))
$$;

\ir ../migrations/20261209150000_merge_enrollment_meta.sql

INSERT INTO public.profiles VALUES
  ('10000000-0000-0000-0000-000000000001', 'guardian'),
  ('30000000-0000-0000-0000-000000000003', 'admin'),
  ('40000000-0000-0000-0000-000000000004', 'guardian');
INSERT INTO public.guardians VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000004');
INSERT INTO public.enrollments (id, guardian_id, meta) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '{"existing": true}');

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.merge_enrollment_meta(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anonymous callers can merge enrollment meta';
  END IF;
END $$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
DO $$
DECLARE v_meta jsonb;
BEGIN
  v_meta := public.merge_enrollment_meta('bbbbbbbb-0000-0000-0000-000000000001', '{"a": 1}'::jsonb);
  IF v_meta->>'existing' <> 'true' OR v_meta->>'a' <> '1' THEN
    RAISE EXCEPTION 'first merge lost existing data';
  END IF;
  v_meta := public.merge_enrollment_meta('bbbbbbbb-0000-0000-0000-000000000001', '{"b": 2}'::jsonb);
  IF v_meta->>'a' <> '1' OR v_meta->>'b' <> '2' OR v_meta->>'existing' <> 'true' THEN
    RAISE EXCEPTION 'second merge dropped a key';
  END IF;
  BEGIN
    PERFORM public.merge_enrollment_meta('bbbbbbbb-0000-0000-0000-000000000001', '{"folio": "fake"}'::jsonb);
    RAISE EXCEPTION 'reserved key was overwritten' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.merge_enrollment_meta('bbbbbbbb-0000-0000-0000-000000000001', '[]'::jsonb);
    RAISE EXCEPTION 'non-object patch was accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"40000000-0000-0000-0000-000000000004"}', false);
DO $$ BEGIN
  BEGIN
    PERFORM public.merge_enrollment_meta('bbbbbbbb-0000-0000-0000-000000000001', '{"stolen": true}'::jsonb);
    RAISE EXCEPTION 'other guardian merged enrollment meta' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"30000000-0000-0000-0000-000000000003"}', false);
DO $$ BEGIN
  IF public.merge_enrollment_meta('bbbbbbbb-0000-0000-0000-000000000001', '{"staff": true}'::jsonb)->>'staff' <> 'true' THEN
    RAISE EXCEPTION 'staff could not merge enrollment meta';
  END IF;
END $$;
RESET ROLE;
