-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text NOT NULL);
CREATE TABLE public.guardians (id uuid PRIMARY KEY, owner_id uuid);
CREATE TABLE public.student_guardian (guardian_id uuid, student_id uuid);
CREATE TABLE public.fee (
  id integer PRIMARY KEY,
  owner_id uuid,
  student_id uuid,
  numero_cuota integer,
  amount numeric,
  status text,
  payment_date date
);
CREATE FUNCTION public.get_current_user_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT lower(role) FROM public.profiles WHERE id = auth.uid()
$$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fee TO authenticated;
GRANT SELECT ON public.guardians, public.student_guardian TO authenticated;
ALTER TABLE public.fee ENABLE ROW LEVEL SECURITY;
CREATE POLICY fee_owner_policy ON public.fee FOR ALL
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE POLICY fee_admin_access ON public.fee FOR ALL TO authenticated
  USING (public.get_current_user_role() = 'admin')
  WITH CHECK (public.get_current_user_role() = 'admin');
CREATE POLICY fee_asist_select ON public.fee FOR SELECT TO authenticated
  USING (public.get_current_user_role() = 'asist');
CREATE POLICY fee_guardian_read ON public.fee FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.student_guardian sg
    WHERE sg.guardian_id = auth.uid() AND sg.student_id = fee.student_id));
CREATE POLICY fee_guardian_read_by_owner ON public.fee FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.student_guardian sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = fee.student_id AND g.owner_id = auth.uid()));
CREATE POLICY fee_asist_insert_specific ON public.fee FOR INSERT TO authenticated
  WITH CHECK (public.get_current_user_role() = 'asist' AND numero_cuota IS NOT NULL
    AND student_id IS NOT NULL AND (owner_id IS NULL OR owner_id = auth.uid()));
CREATE POLICY fee_asist_update_mark_paid ON public.fee FOR UPDATE TO authenticated
  USING (public.get_current_user_role() = 'asist' AND numero_cuota IS NOT NULL
    AND student_id IS NOT NULL AND status IS DISTINCT FROM 'paid')
  WITH CHECK (public.get_current_user_role() = 'asist' AND numero_cuota IS NOT NULL
    AND student_id IS NOT NULL AND status = 'paid' AND payment_date IS NOT NULL AND amount IS NOT NULL);

\ir ../migrations/20261209093012_restrict_fee_writes.sql

INSERT INTO public.profiles VALUES
  ('00000000-0000-0000-0000-000000000001', 'guardian'),
  ('00000000-0000-0000-0000-000000000002', 'asist'),
  ('00000000-0000-0000-0000-000000000003', 'admin');
INSERT INTO public.fee VALUES
  (1, '00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 1, 100, 'pending', NULL),
  (3, '00000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', 1, 100, 'pending', NULL);
INSERT INTO public.guardians VALUES
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001');
INSERT INTO public.student_guardian VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002');

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', false);
DO $$ DECLARE n integer; BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fee WHERE id = 1) THEN
    RAISE EXCEPTION 'guardian cannot read own fee';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fee WHERE id = 3) THEN
    RAISE EXCEPTION 'guardian cannot read linked student fee';
  END IF;
  BEGIN
    INSERT INTO public.fee VALUES (2, auth.uid(), NULL, 2, 1, 'pending', NULL);
    RAISE EXCEPTION 'guardian fee insert was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.fee SET amount = 1 WHERE id = 1;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'guardian fee update was allowed'; END IF;
  DELETE FROM public.fee WHERE id = 1;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'guardian fee deletion was allowed'; END IF;
  UPDATE public.fee SET amount = 1 WHERE id = 3;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'guardian linked fee update was allowed'; END IF;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002"}', false);
INSERT INTO public.fee VALUES (2, auth.uid(), '10000000-0000-0000-0000-000000000001', 2, 100, 'pending', NULL);
UPDATE public.fee SET status = 'paid', payment_date = CURRENT_DATE WHERE id = 1;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fee WHERE id = 1 AND status = 'paid') THEN
    RAISE EXCEPTION 'assistant could not mark fee paid';
  END IF;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003"}', false);
UPDATE public.fee SET amount = 150 WHERE id = 1;
DELETE FROM public.fee WHERE id = 2;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fee WHERE id = 1 AND amount = 150)
     OR EXISTS (SELECT 1 FROM public.fee WHERE id = 2) THEN
    RAISE EXCEPTION 'administrator fee operations failed';
  END IF;
END $$;
RESET ROLE;
