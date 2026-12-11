-- ============================================================================
-- get_dashboard_summary: agrega en Postgres las métricas y series del Dashboard.
--
-- Antes el navegador descargaba las 6.316 cuotas (~2,4 MB) para sumar las
-- tarjetas y armar los gráficos. Ahora se calcula en el servidor y se devuelve
-- un jsonb de pocos KB.
--
-- Reglas (mismas que ya mostraba la UI, para no cambiar cifras):
--   * se excluyen cuotas anuladas (status = 'cancelled') y becas (es_beca);
--   * vencida/pendiente se deriva de due_date cuando la cuota no está pagada,
--     porque el status guardado no avanza a 'overdue';
--   * 'projectedIncome' sigue sumando las cuotas con status = 'pending'.
--
-- Nota: el Dashboard no aplica la exención por plan en 0 cuotas que usa
-- get_guardian_outstanding_debt, así que sus cifras no coinciden con la deuda
-- que ve el apoderado en matrícula. Alinearlo es una decisión de producto.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_dashboard_summary(p_year integer, p_top integer DEFAULT 5)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  result jsonb;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Solo el personal puede ver el resumen del dashboard' USING ERRCODE = '42501';
  END IF;

  WITH base AS (
    SELECT f.student_id,
           f.amount,
           f.due_date,
           f.status,
           CASE
             WHEN f.status = 'cancelled' THEN 'cancelled'
             WHEN f.status = 'paid' OR f.payment_date IS NOT NULL THEN 'paid'
             WHEN f.due_date < current_date THEN 'overdue'
             ELSE 'pending'
           END AS derived
    FROM fee f
    WHERE f.year_academico = p_year
      AND f.status <> 'cancelled'
      AND coalesce(f.es_beca, false) = false
  ),
  base_years AS (
    SELECT f.year_academico,
           f.amount,
           f.status,
           CASE
             WHEN f.status = 'cancelled' THEN 'cancelled'
             WHEN f.status = 'paid' OR f.payment_date IS NOT NULL THEN 'paid'
             WHEN f.due_date < current_date THEN 'overdue'
             ELSE 'pending'
           END AS derived
    FROM fee f
    WHERE f.year_academico IN (p_year, p_year - 1)
      AND f.status <> 'cancelled'
      AND coalesce(f.es_beca, false) = false
  ),
  debt_by_student AS (
    SELECT student_id,
           sum(amount) AS debt,
           count(*) FILTER (WHERE derived = 'overdue') AS overdue_count,
           max(due_date) AS last_due
    FROM base
    WHERE derived <> 'paid'
    GROUP BY student_id
  ),
  projection_months AS (
    SELECT (date_trunc('month', now()) + (i || ' months')::interval)::date AS m
    FROM generate_series(0, 5) AS i
  ),
  projection AS (
    SELECT date_trunc('month', f.due_date)::date AS m,
           sum(f.amount) AS projected,
           coalesce(sum(f.amount) FILTER (WHERE f.status = 'paid'), 0) AS actual
    FROM fee f
    WHERE f.status <> 'cancelled'
      AND f.due_date IS NOT NULL
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'metrics', jsonb_build_object(
      'activeDebtors', (SELECT count(*) FROM debt_by_student),
      'totalDebt', (SELECT coalesce(sum(debt), 0) FROM debt_by_student),
      'projectedIncome', (SELECT coalesce(sum(amount), 0) FROM base WHERE status = 'pending'),
      'delinquencyRate', (
        SELECT CASE WHEN count(*) = 0 THEN 0
                    ELSE round(100.0 * count(*) FILTER (WHERE derived = 'overdue') / count(*), 1)
               END
        FROM base
      ),
      'previousDelinquencyRate', (
        SELECT CASE WHEN count(*) = 0 THEN 0
                    ELSE round(100.0 * count(*) FILTER (
                           WHERE derived = 'overdue' AND due_date <= (current_date - interval '1 month')
                         ) / count(*), 1)
               END
        FROM base
      )
    ),
    'debtTrend', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'month', to_char(m, 'YYYY-MM'),
               'overdue', overdue,
               'pending', pending
             ) ORDER BY m), '[]'::jsonb)
      FROM (
        SELECT date_trunc('month', due_date) AS m,
               coalesce(sum(amount) FILTER (WHERE derived = 'overdue'), 0) AS overdue,
               coalesce(sum(amount) FILTER (WHERE derived = 'pending'), 0) AS pending
        FROM base
        WHERE due_date IS NOT NULL AND derived IN ('overdue', 'pending')
        GROUP BY 1
      ) t
    ),
    'paymentProjection', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'month', to_char(mo.m, 'YYYY-MM'),
               'projected', coalesce(p.projected, 0),
               'actual', coalesce(p.actual, 0)
             ) ORDER BY mo.m), '[]'::jsonb)
      FROM projection_months mo
      LEFT JOIN projection p ON p.m = mo.m
    ),
    'debtDistribution', (
      SELECT jsonb_build_array(
        jsonb_build_object('range', '< $100.000', 'students', count(*) FILTER (WHERE debt < 100000)),
        jsonb_build_object('range', '$100.000 - $500.000', 'students', count(*) FILTER (WHERE debt >= 100000 AND debt < 500000)),
        jsonb_build_object('range', '> $500.000', 'students', count(*) FILTER (WHERE debt >= 500000))
      )
      FROM debt_by_student
    ),
    'yearComparison', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'year', y,
               'paid', paid,
               'pending', pending,
               'overdue', overdue
             ) ORDER BY y), '[]'::jsonb)
      FROM (
        SELECT year_academico AS y,
               coalesce(sum(amount) FILTER (WHERE derived = 'paid'), 0) AS paid,
               coalesce(sum(amount) FILTER (WHERE derived = 'pending'), 0) AS pending,
               coalesce(sum(amount) FILTER (WHERE derived = 'overdue'), 0) AS overdue
        FROM base_years
        GROUP BY 1
      ) t
    ),
    'topDebtors', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'student_id', d.student_id,
               'name', coalesce(
                 nullif(trim(s.whole_name), ''),
                 nullif(trim(concat_ws(' ', s.first_name, s.apellido_paterno)), ''),
                 'Sin nombre'
               ),
               'curso', c.nom_curso,
               'debt', d.debt,
               'overdueCount', d.overdue_count,
               'lastDueDate', d.last_due
             ) ORDER BY d.debt DESC), '[]'::jsonb)
      FROM (SELECT * FROM debt_by_student ORDER BY debt DESC LIMIT p_top) d
      LEFT JOIN students s ON s.id = d.student_id
      LEFT JOIN cursos c ON c.id = s.curso
    )
  )
  INTO result;

  RETURN result;
END;
$function$;

COMMENT ON FUNCTION public.get_dashboard_summary(integer, integer)
  IS 'Métricas y series del Dashboard calculadas en Postgres (solo staff).';

GRANT EXECUTE ON FUNCTION public.get_dashboard_summary(integer, integer) TO authenticated;
