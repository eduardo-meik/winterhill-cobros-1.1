BEGIN;

-- Removes legacy duplicate installments before the unique index exists.
-- Rules: keep the paid row, delete only unpaid duplicates, log every removed row,
-- and stop when a group has more than one paid row (no automatic reconciliation).
CREATE OR REPLACE FUNCTION public.e2_cleanup_duplicate_fees()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_removed int := 0;
  v_conflicts int := 0;
BEGIN
  WITH ranked AS (
    SELECT id, student_id, year_academico, numero_cuota,
           ROW_NUMBER() OVER (
             PARTITION BY student_id, year_academico, numero_cuota
             ORDER BY (status = 'paid' OR payment_date IS NOT NULL) DESC,
                      COALESCE(payment_date, created_at, updated_at, now()) ASC,
                      id ASC
           ) AS rn,
           count(*) FILTER (WHERE status = 'paid' OR payment_date IS NOT NULL)
             OVER (PARTITION BY student_id, year_academico, numero_cuota) AS paid_rows
      FROM public.fee
     WHERE student_id IS NOT NULL
       AND year_academico IS NOT NULL
       AND numero_cuota IS NOT NULL
  ), removable AS (
    SELECT id FROM ranked WHERE rn > 1 AND paid_rows <= 1
  ), logged AS (
    INSERT INTO public.audit_logs (action, table_name, record_pk, old_values, reason, extra)
    SELECT 'DELETE', 'fee', f.id::text, to_jsonb(f),
           'limpieza de cuotas duplicadas previa al indice unico',
           jsonb_build_object('student_id', f.student_id,
                              'year_academico', f.year_academico,
                              'numero_cuota', f.numero_cuota)
      FROM public.fee f
      JOIN removable r ON r.id = f.id
    RETURNING record_pk
  )
  DELETE FROM public.fee f
  USING removable r
   WHERE f.id = r.id;
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  SELECT count(*) INTO v_conflicts FROM (
    SELECT 1
      FROM public.fee
     WHERE student_id IS NOT NULL AND year_academico IS NOT NULL AND numero_cuota IS NOT NULL
     GROUP BY student_id, year_academico, numero_cuota
    HAVING count(*) > 1
  ) AS remaining;

  IF v_conflicts > 0 THEN
    RAISE EXCEPTION 'Hay % grupos de cuotas duplicadas con más de un pago registrado; concilie manualmente antes de crear el índice único', v_conflicts
      USING ERRCODE = 'unique_violation';
  END IF;

  RETURN jsonb_build_object('removed', v_removed, 'conflicts', v_conflicts);
END;
$$;

REVOKE ALL ON FUNCTION public.e2_cleanup_duplicate_fees() FROM PUBLIC, anon, authenticated;

SELECT public.e2_cleanup_duplicate_fees();

CREATE UNIQUE INDEX IF NOT EXISTS ux_fee_student_year_cuota
  ON public.fee(student_id, year_academico, numero_cuota)
  WHERE student_id IS NOT NULL AND year_academico IS NOT NULL AND numero_cuota IS NOT NULL;

COMMIT;
