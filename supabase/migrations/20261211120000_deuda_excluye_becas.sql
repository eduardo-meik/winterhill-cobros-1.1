-- ============================================================================
-- get_guardian_outstanding_debt: excluye las cuotas marcadas como beca
-- El resto de la aplicacion (Dashboard, Deudores, reportes) ya considera que
-- una cuota con es_beca = true no es deuda de la familia. Este RPC era el
-- unico lugar que las seguia contando.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_guardian_outstanding_debt(guardian_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with direct as (
  select id, student_id, guardian_id, amount, due_date, status, year_academico, numero_cuota
  from fee
  where guardian_id = get_guardian_outstanding_debt.guardian_id
    and status in ('pending','overdue')
    and coalesce(es_beca, false) = false
),
sg as (
  select student_id
  from student_guardian
  where guardian_id = get_guardian_outstanding_debt.guardian_id
),
by_students as (
  select f.id, f.student_id, f.guardian_id, f.amount, f.due_date, f.status, f.year_academico, f.numero_cuota
  from fee f
  join sg on sg.student_id = f.student_id
  where f.status in ('pending','overdue')
    and coalesce(f.es_beca, false) = false
),
all_fees as (
  select * from direct
  union
  select * from by_students
)
select jsonb_build_object(
  'total', coalesce(sum(amount), 0),
  'items', coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', id,
        'student_id', student_id,
        'guardian_id', guardian_id,
        'amount', amount,
        'due_date', due_date,
        'status', status,
        'year_academico', year_academico,
        'numero_cuota', numero_cuota
      )
      order by student_id, year_academico, numero_cuota
    ),
    '[]'::jsonb
  )
)
from all_fees;
$function$;
