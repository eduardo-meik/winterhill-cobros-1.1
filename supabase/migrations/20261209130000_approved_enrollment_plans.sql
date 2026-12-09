BEGIN;

CREATE TABLE public.enrollment_payment_plan_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL REFERENCES public.enrollments(id) ON DELETE RESTRICT,
  guardian_id uuid NOT NULL REFERENCES public.guardians(id) ON DELETE RESTRICT,
  enrollment_year integer NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  plans jsonb NOT NULL CHECK (jsonb_typeof(plans) = 'object'),
  approved_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  approved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (enrollment_id, version)
);

ALTER TABLE public.enrollment_payment_plan_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.enrollment_payment_plan_versions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.enrollment_payment_plan_versions TO authenticated;

CREATE POLICY enrollment_payment_plan_versions_read ON public.enrollment_payment_plan_versions
  FOR SELECT TO authenticated
  USING (
    public.is_staff()
    OR EXISTS (
      SELECT 1
      FROM public.enrollments e
      JOIN public.guardians g ON g.id = e.guardian_id
      WHERE e.id = enrollment_payment_plan_versions.enrollment_id
        AND e.guardian_id = enrollment_payment_plan_versions.guardian_id
        AND g.owner_id = auth.uid()
    )
  );

CREATE FUNCTION public.e1_lock_enrollment_for_student_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old_id uuid;
  v_new_id uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    v_old_id := OLD.enrollment_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_new_id := NEW.enrollment_id;
  END IF;
  PERFORM 1 FROM public.enrollments
  WHERE id IN (v_old_id, v_new_id)
  ORDER BY id
  FOR UPDATE;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.e1_lock_enrollment_for_student_change() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER e1_lock_enrollment_for_student_change
  BEFORE INSERT OR UPDATE OF enrollment_id, student_id OR DELETE ON public.enrollment_students
  FOR EACH ROW EXECUTE FUNCTION public.e1_lock_enrollment_for_student_change();

CREATE FUNCTION public.approve_enrollment_payment_plans(p_enrollment_id uuid, p_plans jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_status text;
  v_guardian_id uuid;
  v_year integer;
  v_student_id uuid;
  v_plan jsonb;
  v_cuota jsonb;
  v_amount numeric;
  v_total numeric;
  v_sum numeric;
  v_number numeric;
  v_due_date date;
  v_numbers integer[];
  v_student_count integer := 0;
  v_version integer;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_staff() THEN
    RAISE EXCEPTION 'Only authorized staff can approve payment plans' USING ERRCODE = '42501';
  END IF;

  SELECT e.status, e.guardian_id, e.year INTO v_status, v_guardian_id, v_year
  FROM public.enrollments e
  WHERE e.id = p_enrollment_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Enrollment not found';
  END IF;
  IF v_status NOT IN ('draft', 'pending') THEN
    RAISE EXCEPTION 'Only an unfinished enrollment can receive an approved plan';
  END IF;
  IF jsonb_typeof(p_plans) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Payment plans must be an object keyed by student ID';
  END IF;

  FOR v_student_id IN
    SELECT es.student_id FROM public.enrollment_students es
    WHERE es.enrollment_id = p_enrollment_id
  LOOP
    v_student_count := v_student_count + 1;
    v_plan := p_plans -> v_student_id::text;
    IF jsonb_typeof(v_plan) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_plan->'cuotas') IS DISTINCT FROM 'array'
       OR jsonb_typeof(v_plan->'n_cuotas') IS DISTINCT FROM 'number'
       OR (v_plan->>'n_cuotas') !~ '^[0-9]+$'
       OR (v_plan->>'n_cuotas')::numeric <> jsonb_array_length(v_plan->'cuotas')
       OR jsonb_typeof(v_plan->'monto_total') IS DISTINCT FROM 'number'
       OR (v_plan->>'monto_total')::numeric < 0 THEN
      RAISE EXCEPTION 'Invalid payment plan for student %', v_student_id;
    END IF;
    IF jsonb_array_length(v_plan->'cuotas') = 0 AND (v_plan->>'monto_total')::numeric <> 0 THEN
      RAISE EXCEPTION 'Nonzero plans must include installments';
    END IF;
    v_total := (v_plan->>'monto_total')::numeric;
    IF v_total <> trunc(v_total, 2) THEN
      RAISE EXCEPTION 'Invalid plan total';
    END IF;
    IF v_plan->>'payment_method' IS NOT NULL AND (
      jsonb_typeof(v_plan->'payment_method') <> 'string'
      OR v_plan->>'payment_method' NOT IN ('EFECTIVO', 'TRANSFERENCIA', 'TARJETA', 'PAGARE', 'CHEQUE', 'DESCUENTO PLANILLA')
    ) THEN
      RAISE EXCEPTION 'Invalid payment method';
    END IF;

    v_numbers := ARRAY[]::integer[];
    v_sum := 0;
    FOR v_cuota IN SELECT value FROM jsonb_array_elements(v_plan->'cuotas')
    LOOP
      IF jsonb_typeof(v_cuota) IS DISTINCT FROM 'object'
         OR jsonb_typeof(v_cuota->'numero') IS DISTINCT FROM 'number'
         OR (v_cuota->>'numero') !~ '^[0-9]+$'
         OR jsonb_typeof(v_cuota->'amount') IS DISTINCT FROM 'number'
         OR jsonb_typeof(v_cuota->'due_date') IS DISTINCT FROM 'string'
         OR (v_cuota->>'due_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
        RAISE EXCEPTION 'Invalid installment for student %', v_student_id;
      END IF;
      v_number := (v_cuota->>'numero')::numeric;
      v_amount := (v_cuota->>'amount')::numeric;
      v_due_date := (v_cuota->>'due_date')::date;
      IF v_number < 1 OR v_number > 2147483647 OR v_number::integer = ANY(v_numbers)
         OR v_amount < 0 OR v_amount > 99999999.99 OR v_amount <> trunc(v_amount, 2)
         OR to_char(v_due_date, 'YYYY-MM-DD') <> v_cuota->>'due_date' THEN
        RAISE EXCEPTION 'Invalid installment for student %', v_student_id;
      END IF;
      v_numbers := array_append(v_numbers, v_number::integer);
      v_sum := v_sum + v_amount;
    END LOOP;
    IF v_sum <> v_total AND (
      jsonb_typeof(v_plan->'exception_reason') IS DISTINCT FROM 'string'
      OR nullif(btrim(v_plan->>'exception_reason'), '') IS NULL
    ) THEN
      RAISE EXCEPTION 'Plan total differs from installments without an exception reason';
    END IF;
  END LOOP;

  IF v_student_count = 0 OR (SELECT count(*) FROM jsonb_object_keys(p_plans)) <> v_student_count THEN
    RAISE EXCEPTION 'Payment plans must cover exactly the enrolled students';
  END IF;

  SELECT coalesce(max(version), 0) + 1 INTO v_version
  FROM public.enrollment_payment_plan_versions
  WHERE enrollment_id = p_enrollment_id;

  INSERT INTO public.enrollment_payment_plan_versions (enrollment_id, guardian_id, enrollment_year, version, plans, approved_by)
  VALUES (p_enrollment_id, v_guardian_id, v_year, v_version, p_plans, auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_enrollment_payment_plans(uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.approve_enrollment_payment_plans(uuid, jsonb) TO authenticated;

CREATE FUNCTION public.current_approved_enrollment_payment_plan(p_enrollment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_guardian_id uuid;
  v_owner_id uuid;
  v_year integer;
  v_plan public.enrollment_payment_plan_versions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT e.guardian_id, e.year, g.owner_id INTO v_guardian_id, v_year, v_owner_id
  FROM public.enrollments e
  JOIN public.guardians g ON g.id = e.guardian_id
  WHERE e.id = p_enrollment_id
  FOR SHARE OF e, g;
  IF NOT FOUND OR (NOT public.is_staff() AND v_owner_id IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'Enrollment not accessible' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_plan
  FROM public.enrollment_payment_plan_versions
  WHERE enrollment_id = p_enrollment_id
  ORDER BY version DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAN_MISSING: enrollment has no approved payment plan';
  END IF;
  IF v_plan.guardian_id <> v_guardian_id OR v_plan.enrollment_year <> v_year
     OR (SELECT count(*) FROM jsonb_object_keys(v_plan.plans)) <>
        (SELECT count(*) FROM public.enrollment_students WHERE enrollment_id = p_enrollment_id)
     OR EXISTS (
       SELECT 1 FROM public.enrollment_students es
       WHERE es.enrollment_id = p_enrollment_id AND NOT (v_plan.plans ? es.student_id::text)
     ) THEN
    RAISE EXCEPTION 'PLAN_STALE: enrollment changed since plan approval';
  END IF;
  RETURN jsonb_build_object(
    'id', v_plan.id, 'version', v_plan.version, 'plans', v_plan.plans,
    'approved_by', v_plan.approved_by, 'approved_at', v_plan.approved_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.current_approved_enrollment_payment_plan(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.current_approved_enrollment_payment_plan(uuid) TO authenticated;

DO $$
BEGIN
  IF has_table_privilege('anon', 'public.enrollment_payment_plan_versions', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_table_privilege('authenticated', 'public.enrollment_payment_plan_versions', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_table_privilege('service_role', 'public.enrollment_payment_plan_versions', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_function_privilege('anon', 'public.approve_enrollment_payment_plans(uuid,jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.current_approved_enrollment_payment_plan(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Approved payment plans have unsafe inherited privileges';
  END IF;
END;
$$;

COMMIT;
