-- ============================================================================
-- get_guardian_outstanding_debt: un alumno prioritario no tiene deuda
-- La condicion de alumno prioritario lo exime de pagar, asi que sus cuotas
-- pendientes no son deuda de la familia y no deben gatillar la alerta de la
-- matricula.
--
-- Se considera prioritario al alumno si:
--   a) students.categoria_social = 'PRIORITARIA', o
--   b) alguna matricula suya (de cualquier año) lo marca como prioritario en
--      per_student_economic, o
--   c) la matricula declara prioritario a nivel global y el alumno no tiene
--      una ficha economica propia que lo contradiga.
-- El resto de las reglas se mantiene: becas fuera y cuotas cuyo plan de
-- matricula quedo en 0 cuotas tambien fuera.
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
prioritarios as (
  select distinct s.id as student_id
  from students s
  where upper(trim(coalesce(s.categoria_social, ''))) like 'PRIORITARI%'
  union
  select distinct es.student_id
  from enrollment_students es
  join enrollments e on e.id = es.enrollment_id
  where e.status <> 'rejected'
    and (
      coalesce((e.meta->'per_student_economic'->es.student_id::text->>'prioritario')::boolean, false)
      or (
        coalesce((e.meta->>'prioritario')::boolean, false)
        and e.meta->'per_student_economic'->(es.student_id::text) is null
      )
    )
),
all_fees as (
  select c.*
  from candidates c
  where not exists (
      select 1 from prioritarios p where p.student_id = c.student_id
    )
    and not exists (
      select 1
      from enrollment_students es
      join enrollments e on e.id = es.enrollment_id
      where es.student_id = c.student_id
        and e.year = coalesce(c.year_academico, extract(year from c.due_date)::int)
        and e.status in ('completed','approved')
        and coalesce(nullif(e.meta->'per_student_economic'->es.student_id::text->>'cantidad_cuotas', '')::numeric, -1) = 0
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
