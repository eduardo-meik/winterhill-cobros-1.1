-- ============================================================================
-- get_guardian_outstanding_debt: descuenta las cuotas que la matricula del año
-- dejo en cero.
-- Si el alumno tiene una matricula completada/aprobada de ese año cuyo plan
-- quedo en 0 cuotas (alumno prioritario, beca total o exencion), las cuotas
-- importadas en masa para ese año no son deuda de la familia.
-- Sin esta regla, un alumno prioritario arrastraba el arancel completo
-- importado y la matricula le bloqueaba el paso pidiendo regularizar deuda.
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
candidates as (
  select * from direct
  union
  select f.id, f.student_id, f.guardian_id, f.amount, f.due_date, f.status, f.year_academico, f.numero_cuota
  from fee f
  join sg on sg.student_id = f.student_id
  where f.status in ('pending','overdue')
    and coalesce(f.es_beca, false) = false
),
all_fees as (
  select c.*
  from candidates c
  where not exists (
    select 1
    from enrollment_students es
    join enrollments e on e.id = es.enrollment_id
    where es.student_id = c.student_id
      and e.year = coalesce(c.year_academico, extract(year from c.due_date)::int)
      and e.status in ('completed','approved')
      and (
        coalesce(nullif(e.meta->'per_student_economic'->es.student_id::text->>'cantidad_cuotas', '')::numeric, -1) = 0
        or (
          coalesce((e.meta->>'prioritario')::boolean, false)
          and coalesce(nullif(e.meta->>'cantidad_cuotas', '')::numeric, -1) = 0
        )
      )
  )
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
