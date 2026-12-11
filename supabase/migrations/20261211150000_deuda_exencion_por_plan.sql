-- ============================================================================
-- get_guardian_outstanding_debt: la exencion depende del plan, no de la categoria
-- Caso detectado: alumnos con categoria_social = PRIORITARIA que si pagan un
-- copago (plan de 10 cuotas) quedaban sin deuda en la matricula. La condicion
-- que exime es que la matricula haya dejado el plan en 0 cuotas.
--
-- Reglas finales:
--   1. fuera las cuotas con es_beca = true;
--   2. fuera las cuotas de un año cuyo plan de matricula quedo en 0 cuotas
--      para ese alumno, o en 0 cuotas a nivel global con la matricula
--      marcada como prioritario.
-- Ademas cada item incluye student_name para poder mostrar el detalle en la
-- alerta sin depender de los alumnos ya cargados en el wizard.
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
  'total', coalesce(sum(a.amount), 0),
  'items', coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'student_id', a.student_id,
        'student_name', coalesce(
          nullif(trim(st.whole_name), ''),
          nullif(trim(concat_ws(' ', st.first_name, st.apellido_paterno, st.apellido_materno)), '')
        ),
        'guardian_id', a.guardian_id,
        'amount', a.amount,
        'due_date', a.due_date,
        'status', a.status,
        'year_academico', a.year_academico,
        'numero_cuota', a.numero_cuota
      )
      order by a.student_id, a.year_academico, a.numero_cuota
    ),
    '[]'::jsonb
  )
)
from all_fees a
left join students st on st.id = a.student_id;
$function$;
