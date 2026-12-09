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
CREATE TABLE public.enrollments (
  id uuid PRIMARY KEY, guardian_id uuid NOT NULL REFERENCES public.guardians(id), status text NOT NULL, year integer NOT NULL
);
CREATE TABLE public.enrollment_students (
  enrollment_id uuid NOT NULL REFERENCES public.enrollments(id),
  student_id uuid NOT NULL,
  PRIMARY KEY (enrollment_id, student_id)
);
CREATE FUNCTION public.is_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'asist'))
$$;
GRANT SELECT ON public.profiles, public.guardians, public.enrollments TO authenticated;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrollments ENABLE ROW LEVEL SECURITY;
CREATE POLICY profiles_owner_read ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_staff());
CREATE POLICY guardians_owner_read ON public.guardians FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR public.is_staff());
CREATE POLICY enrollments_owner_read ON public.enrollments FOR SELECT TO authenticated
  USING (
    public.is_staff() OR EXISTS (
      SELECT 1 FROM public.guardians g
      WHERE g.id = enrollments.guardian_id AND g.owner_id = auth.uid()
    )
  );

\ir ../migrations/20261209130000_approved_enrollment_plans.sql

INSERT INTO public.profiles VALUES
  ('10000000-0000-0000-0000-000000000001', 'guardian'),
  ('20000000-0000-0000-0000-000000000002', 'asist'),
  ('30000000-0000-0000-0000-000000000003', 'admin'),
  ('40000000-0000-0000-0000-000000000004', 'guardian');
INSERT INTO public.guardians VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000004');
INSERT INTO public.enrollments VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'draft', 2027),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000002', 'completed', 2027);
INSERT INTO public.enrollment_students VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000002');

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
DO $$ BEGIN
  BEGIN
    PERFORM public.approve_enrollment_payment_plans('bbbbbbbb-0000-0000-0000-000000000001', '{}'::jsonb);
    RAISE EXCEPTION 'guardian approved a plan' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.enrollment_payment_plan_versions (enrollment_id, guardian_id, enrollment_year, version, plans, approved_by)
    VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 2027, 1, '{}', auth.uid());
    RAISE EXCEPTION 'guardian inserted a plan directly' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"20000000-0000-0000-0000-000000000002"}', false);
DO $$
DECLARE
  v_plans jsonb := '{
    "cccccccc-0000-0000-0000-000000000001": {
      "n_cuotas": 2, "monto_total": 201, "payment_method": "PAGARE",
      "cuotas": [
        {"numero": 1, "amount": 100.5, "due_date": "2027-03-05"},
        {"numero": 2, "amount": 100.5, "due_date": "2027-04-05"}
      ]
    },
    "cccccccc-0000-0000-0000-000000000002": {
      "n_cuotas": 0, "monto_total": 0, "payment_method": null, "cuotas": []
    }
  }';
  v_id uuid;
  v_exception jsonb;
BEGIN
  v_id := public.approve_enrollment_payment_plans('bbbbbbbb-0000-0000-0000-000000000001', v_plans);
  IF NOT EXISTS (
    SELECT 1 FROM public.enrollment_payment_plan_versions
    WHERE id = v_id AND version = 1 AND approved_by = auth.uid() AND plans = v_plans
      AND guardian_id = 'aaaaaaaa-0000-0000-0000-000000000001' AND enrollment_year = 2027
  ) THEN
    RAISE EXCEPTION 'approved plan or audit identity was not preserved';
  END IF;
  BEGIN
    v_exception := jsonb_set(v_plans, '{cccccccc-0000-0000-0000-000000000001,monto_total}', '200'::jsonb);
    PERFORM public.approve_enrollment_payment_plans('bbbbbbbb-0000-0000-0000-000000000001', v_exception);
    RAISE EXCEPTION 'unexplained total difference was accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  v_exception := jsonb_set(v_exception, '{cccccccc-0000-0000-0000-000000000001,exception_reason}', to_jsonb('approved exception'::text));
  PERFORM public.approve_enrollment_payment_plans('bbbbbbbb-0000-0000-0000-000000000001', v_exception);
  IF NOT EXISTS (
    SELECT 1 FROM public.enrollment_payment_plan_versions
    WHERE version = 2 AND plans = v_exception AND approved_by = auth.uid()
  ) THEN
    RAISE EXCEPTION 'approved exception was not recorded';
  END IF;
  BEGIN
    PERFORM public.approve_enrollment_payment_plans(
      'bbbbbbbb-0000-0000-0000-000000000001', v_plans - 'cccccccc-0000-0000-0000-000000000002'
    );
    RAISE EXCEPTION 'missing student plan was accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    PERFORM public.approve_enrollment_payment_plans(
      'bbbbbbbb-0000-0000-0000-000000000001',
      v_plans || '{"cccccccc-0000-0000-0000-000000000003":{"n_cuotas":0,"monto_total":0,"cuotas":[]}}'::jsonb
    );
    RAISE EXCEPTION 'extra student plan was accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    PERFORM public.approve_enrollment_payment_plans(
      'bbbbbbbb-0000-0000-0000-000000000001',
      jsonb_set(v_plans, '{cccccccc-0000-0000-0000-000000000001,cuotas,0,amount}', '-1'::jsonb)
    );
    RAISE EXCEPTION 'negative amount was accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    PERFORM public.approve_enrollment_payment_plans(
      'bbbbbbbb-0000-0000-0000-000000000001',
      jsonb_set(v_plans, '{cccccccc-0000-0000-0000-000000000001,cuotas,1,numero}', '1'::jsonb)
    );
    RAISE EXCEPTION 'duplicate installment number was accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    PERFORM public.approve_enrollment_payment_plans('bbbbbbbb-0000-0000-0000-000000000002', v_plans);
    RAISE EXCEPTION 'completed enrollment accepted a plan' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    UPDATE public.enrollment_payment_plan_versions SET plans = '{}' WHERE id = v_id;
    RAISE EXCEPTION 'staff modified an approved plan directly' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    DELETE FROM public.enrollment_payment_plan_versions WHERE id = v_id;
    RAISE EXCEPTION 'staff deleted an approved plan directly' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.enrollment_payment_plan_versions) <> 2 THEN
    RAISE EXCEPTION 'guardian could not read own plan';
  END IF;
  IF public.current_approved_enrollment_payment_plan('bbbbbbbb-0000-0000-0000-000000000001')->>'version' <> '2' THEN
    RAISE EXCEPTION 'guardian did not receive the latest approved version';
  END IF;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"40000000-0000-0000-0000-000000000004"}', false);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.enrollment_payment_plan_versions) THEN
    RAISE EXCEPTION 'guardian read another family plan';
  END IF;
  BEGIN
    PERFORM public.current_approved_enrollment_payment_plan('bbbbbbbb-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'guardian fetched another family plan' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"30000000-0000-0000-0000-000000000003"}', false);
DO $$ BEGIN
  PERFORM public.approve_enrollment_payment_plans(
    'bbbbbbbb-0000-0000-0000-000000000001',
    (SELECT plans FROM public.enrollment_payment_plan_versions WHERE version = 1)
  );
  IF NOT EXISTS (
    SELECT 1 FROM public.enrollment_payment_plan_versions
    WHERE version = 3 AND approved_by = auth.uid()
  ) THEN
    RAISE EXCEPTION 'administrator could not approve another version';
  END IF;
END $$;
RESET ROLE;
UPDATE public.enrollments SET guardian_id = 'aaaaaaaa-0000-0000-0000-000000000002'
WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001';
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"40000000-0000-0000-0000-000000000004"}', false);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.enrollment_payment_plan_versions) THEN
    RAISE EXCEPTION 'new guardian read a previous guardian plan';
  END IF;
  BEGIN
    PERFORM public.current_approved_enrollment_payment_plan('bbbbbbbb-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'previous guardian plan was accepted after transfer' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'PLAN_STALE:%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;
UPDATE public.enrollments SET guardian_id = 'aaaaaaaa-0000-0000-0000-000000000001'
WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001';
UPDATE public.enrollments SET year = 2028 WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001';
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
DO $$ BEGIN
  BEGIN
    PERFORM public.current_approved_enrollment_payment_plan('bbbbbbbb-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'plan was accepted after year changed' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'PLAN_STALE:%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;
UPDATE public.enrollments SET year = 2027 WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001';
DELETE FROM public.enrollment_students
WHERE enrollment_id = 'bbbbbbbb-0000-0000-0000-000000000001'
  AND student_id = 'cccccccc-0000-0000-0000-000000000002';
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.current_approved_enrollment_payment_plan('bbbbbbbb-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'plan was accepted after student changed' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'PLAN_STALE:%' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;
INSERT INTO public.enrollment_students VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000002');
