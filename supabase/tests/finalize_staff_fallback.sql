-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO authenticated;

CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text NOT NULL);
CREATE TABLE public.guardians (id uuid PRIMARY KEY, owner_id uuid NOT NULL);
CREATE TABLE public.students (
  id uuid PRIMARY KEY, curso uuid, estado_std text, updated_at timestamptz
);
CREATE TABLE public.student_guardian (
  student_id uuid NOT NULL, guardian_id uuid NOT NULL, is_primary boolean DEFAULT false,
  PRIMARY KEY (student_id, guardian_id)
);
CREATE TABLE public.enrollments (
  id uuid PRIMARY KEY,
  guardian_id uuid NOT NULL REFERENCES public.guardians(id),
  year integer NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  meta jsonb,
  updated_at timestamptz
);
CREATE TABLE public.enrollment_students (
  enrollment_id uuid NOT NULL REFERENCES public.enrollments(id),
  student_id uuid NOT NULL REFERENCES public.students(id),
  PRIMARY KEY (enrollment_id, student_id)
);
CREATE TABLE public.enrollment_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL REFERENCES public.enrollments(id),
  type text NOT NULL,
  status text NOT NULL DEFAULT 'generated',
  generated_payload jsonb,
  plan_version_id uuid,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE public.fee (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL,
  guardian_id uuid,
  amount numeric(10, 2) NOT NULL CHECK (amount >= 0),
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  payment_date date,
  payment_method text,
  owner_id uuid,
  year_academico integer NOT NULL,
  numero_cuota numeric,
  enrollment_id uuid,
  meta jsonb,
  year integer NOT NULL,
  CONSTRAINT fee_student_year_num_unique UNIQUE (student_id, year_academico, numero_cuota)
);
CREATE TABLE public.student_academic_records (
  student_id uuid NOT NULL, year_academico integer NOT NULL, curso_id uuid,
  fecha_inicio date, estado text, enrollment_id uuid, created_by uuid,
  updated_at timestamptz, updated_by uuid,
  PRIMARY KEY (student_id, year_academico)
);
CREATE FUNCTION public.is_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'asist'))
$$;
GRANT SELECT ON public.fee, public.enrollments TO authenticated;
ALTER TABLE public.fee ENABLE ROW LEVEL SECURITY;
CREATE POLICY fee_read_own ON public.fee FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR public.is_staff());

\ir ../migrations/20261209130000_approved_enrollment_plans.sql
\ir ../migrations/20261209170000_finalize_staff_fallback.sql

INSERT INTO public.profiles VALUES
  ('10000000-0000-0000-0000-000000000001', 'guardian'),
  ('20000000-0000-0000-0000-000000000002', 'asist'),
  ('40000000-0000-0000-0000-000000000004', 'guardian');
INSERT INTO public.guardians VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000004');
INSERT INTO public.students (id) VALUES
  ('cccccccc-0000-0000-0000-000000000001'),
  ('cccccccc-0000-0000-0000-000000000002');
INSERT INTO public.enrollments (id, guardian_id, year, status) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 2027, 'draft'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 2027, 'draft');
INSERT INTO public.enrollment_students VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000002');
INSERT INTO public.student_guardian VALUES
  ('cccccccc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', true),
  ('cccccccc-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', true);

-- Guardian without an approved plan is still blocked.
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
DO $$ BEGIN
  BEGIN
    PERFORM public.finalize_enrollment('bbbbbbbb-0000-0000-0000-000000000001', '{
      "payment_plan": {"monto_total": 1, "cuotas": [{"numero": 1, "amount": 1, "due_date": "2027-03-05"}]}
    }'::jsonb);
    RAISE EXCEPTION 'guardian finalized without an approved plan' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'PLAN_MISSING:%' THEN RAISE; END IF;
  END;
END $$;

-- Staff fallback uses the client plan while the frontend does not approve plans.
SELECT set_config('request.jwt.claims', '{"sub":"20000000-0000-0000-0000-000000000002"}', false);
DO $$
DECLARE v_result jsonb;
BEGIN
  v_result := public.finalize_enrollment('bbbbbbbb-0000-0000-0000-000000000001', '{
    "payment_plan": {"monto_total": 200, "n_cuotas": 2, "monto_por_cuota": 100, "primer_vencimiento": "2027-03-05", "payment_method": "PAGARE"},
    "per_student_plans": {"cccccccc-0000-0000-0000-000000000001": {
      "n_cuotas": 2, "monto_total": 200, "payment_method": "PAGARE",
      "cuotas": [{"numero": 1, "amount": 100, "due_date": "2027-03-05"},
                 {"numero": 2, "amount": 100, "due_date": "2027-04-05"}]
    }}
  }'::jsonb);
  IF v_result->>'plan_source' <> 'staff_fallback' THEN
    RAISE EXCEPTION 'fallback not reported: %', v_result->>'plan_source';
  END IF;
  IF (v_result->>'created_charges')::int <> 2 THEN
    RAISE EXCEPTION 'fallback created % charges', v_result->>'created_charges';
  END IF;
  IF (SELECT sum(amount) FROM public.fee WHERE enrollment_id = 'bbbbbbbb-0000-0000-0000-000000000001') <> 200 THEN
    RAISE EXCEPTION 'fallback amounts are wrong';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.enrollments
    WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001' AND status = 'completed'
      AND meta->>'plan_source' = 'staff_fallback' AND meta->>'folio' IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'fallback did not record folio and source';
  END IF;
END $$;
RESET ROLE;

-- With an approved plan the strict path still applies: documents of that version are required.
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"20000000-0000-0000-0000-000000000002"}', false);
SELECT public.approve_enrollment_payment_plans('bbbbbbbb-0000-0000-0000-000000000002', '{
  "cccccccc-0000-0000-0000-000000000002": {
    "n_cuotas": 1, "monto_total": 50, "payment_method": "EFECTIVO",
    "cuotas": [{"numero": 1, "amount": 50, "due_date": "2027-03-05"}]
  }
}'::jsonb);
DO $$ BEGIN
  BEGIN
    PERFORM public.finalize_enrollment('bbbbbbbb-0000-0000-0000-000000000002', '{}'::jsonb);
    RAISE EXCEPTION 'approved path skipped document checks' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'DOCUMENTS_MISSING:%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

INSERT INTO public.enrollment_documents (enrollment_id, type, plan_version_id)
SELECT 'bbbbbbbb-0000-0000-0000-000000000002', 'PRESTACION', id
FROM public.enrollment_payment_plan_versions
WHERE enrollment_id = 'bbbbbbbb-0000-0000-0000-000000000002';

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
DO $$
DECLARE v_result jsonb;
BEGIN
  -- The guardian can now finalize because an approved plan and its document exist.
  v_result := public.finalize_enrollment('bbbbbbbb-0000-0000-0000-000000000002', '{}'::jsonb);
  IF v_result->>'plan_source' NOT LIKE 'approved:%' THEN
    RAISE EXCEPTION 'approved path not used: %', v_result->>'plan_source';
  END IF;
  IF (SELECT amount FROM public.fee WHERE enrollment_id = 'bbbbbbbb-0000-0000-0000-000000000002') <> 50 THEN
    RAISE EXCEPTION 'approved amounts are wrong';
  END IF;
END $$;
RESET ROLE;
