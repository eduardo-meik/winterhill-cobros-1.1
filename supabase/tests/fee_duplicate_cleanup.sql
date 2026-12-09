-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE TABLE public.fee (
  id integer PRIMARY KEY,
  student_id uuid,
  year_academico integer,
  numero_cuota integer,
  status text,
  payment_date date,
  created_at timestamptz,
  updated_at timestamptz
);
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_uid uuid,
  action text NOT NULL,
  table_name text NOT NULL,
  record_pk text NOT NULL,
  changed_columns text[],
  old_values jsonb,
  new_values jsonb,
  reason text,
  extra jsonb
);

\ir ../migrations/20261209140000_fee_duplicate_reconciliation.sql

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.e2_cleanup_duplicate_fees()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.e2_cleanup_duplicate_fees()', 'EXECUTE') THEN
    RAISE EXCEPTION 'duplicate cleanup is executable by application roles';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'ux_fee_student_year_cuota') THEN
    RAISE EXCEPTION 'unique index was not created';
  END IF;
END $$;

-- Case 1: unpaid older row and paid newer row: the paid row survives and the removal is audited.
DROP INDEX public.ux_fee_student_year_cuota;
INSERT INTO public.fee VALUES
  (1, '10000000-0000-0000-0000-000000000001', 2026, 1, 'pending', NULL, '2026-01-01', '2026-01-01'),
  (2, '10000000-0000-0000-0000-000000000001', 2026, 1, 'paid', '2026-02-01', '2026-01-05', '2026-02-01');
DO $$ BEGIN
  IF public.e2_cleanup_duplicate_fees()->>'removed' <> '1' THEN
    RAISE EXCEPTION 'expected one removed duplicate';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fee WHERE id = 2 AND status = 'paid') THEN
    RAISE EXCEPTION 'paid duplicate was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fee WHERE id = 1) THEN
    RAISE EXCEPTION 'unpaid duplicate was kept';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE table_name = 'fee' AND record_pk = '1' AND action = 'DELETE'
  ) THEN
    RAISE EXCEPTION 'removed duplicate was not audited';
  END IF;
END $$;

-- Case 2: two paid rows for the same installment stop the cleanup and delete nothing.
TRUNCATE public.fee, public.audit_logs;
INSERT INTO public.fee VALUES
  (3, '10000000-0000-0000-0000-000000000001', 2026, 1, 'paid', '2026-02-01', '2026-01-01', '2026-02-01'),
  (4, '10000000-0000-0000-0000-000000000001', 2026, 1, 'paid', '2026-02-02', '2026-01-02', '2026-02-02');
DO $$
DECLARE v_message text;
BEGIN
  BEGIN
    PERFORM public.e2_cleanup_duplicate_fees();
    RAISE EXCEPTION 'ambiguous paid duplicates were cleaned automatically' USING ERRCODE = 'XX000';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message NOT LIKE '%concilie manualmente%' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.fee) <> 2 THEN
    RAISE EXCEPTION 'ambiguous case deleted rows';
  END IF;
  IF (SELECT count(*) FROM public.audit_logs) <> 0 THEN
    RAISE EXCEPTION 'ambiguous case logged a deletion';
  END IF;
END $$;

-- Case 3: no duplicates is a no-op.
TRUNCATE public.fee, public.audit_logs;
INSERT INTO public.fee VALUES
  (5, '10000000-0000-0000-0000-000000000001', 2026, 1, 'pending', NULL, '2026-01-01', '2026-01-01'),
  (6, '10000000-0000-0000-0000-000000000002', 2026, 1, 'pending', NULL, '2026-01-01', '2026-01-01');
DO $$ BEGIN
  IF public.e2_cleanup_duplicate_fees()->>'removed' <> '0' THEN
    RAISE EXCEPTION 'unique rows were modified';
  END IF;
  IF (SELECT count(*) FROM public.fee) <> 2 OR (SELECT count(*) FROM public.audit_logs) <> 0 THEN
    RAISE EXCEPTION 'unique rows or audit log changed';
  END IF;
END $$;
