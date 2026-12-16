-- ============================================================================
-- get_guardian_outstanding_debt: la deuda no incluye cuotas que aun no vencen
-- ni las del anio que se esta matriculando.
--
-- Caso detectado (ROCIO BOLADOS, 16-dic-2026): al finalizar la matricula 2027
-- se crean sus 10 cuotas 2027 (vencen desde marzo 2027). El wizard vuelve a
-- pedir la deuda del apoderado, la funcion sumaba esas cuotas futuras y el
-- banner "Deuda Pendiente" bloqueaba la matricula y generaba un PAGARE_DEUDA
-- por el mismo plan de colegiatura que se acababa de crear.
--
-- Reglas:
--   1. fuera las cuotas con es_beca = true;
--   2. fuera las cuotas con due_date posterior a hoy (aun no vencen);
--   3. si se informa p_year (anio que se esta matriculando), fuera todas las
--      cuotas de ese anio: son el plan que el wizard arma, no deuda previa;
--   4. fuera las cuotas de un anio cuyo plan de matricula quedo en 0 cuotas
--      para ese alumno, o en 0 cuotas a nivel global con la matricula marcada
--      como prioritario (regla vigente, sin cambios).
--
-- p_year NULL (repactacion) = deuda impaga de cualquier anio, sin cuotas futuras.
-- La firma cambia (uuid -> uuid, integer), por eso se elimina la version de
-- un solo argumento antes de crear la nueva.
-- ============================================================================

DROP FUNCTION IF EXISTS public.get_guardian_outstanding_debt(uuid);

CREATE OR REPLACE FUNCTION public.get_guardian_outstanding_debt(guardian_id uuid, p_year integer DEFAULT NULL)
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
  where not (c.due_date is not null and c.due_date > current_date)
    and not (
      p_year is not null
      and coalesce(c.year_academico, extract(year from c.due_date)::int) = p_year
    )
    and not exists (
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

GRANT EXECUTE ON FUNCTION public.get_guardian_outstanding_debt(uuid, integer) TO anon, authenticated, service_role;
