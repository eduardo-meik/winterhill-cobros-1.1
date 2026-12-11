-- ============================================================================
-- Conciliacion de la condicion PRIORITARIO (que es anual)
--
-- Fuente unica de la condicion anual: el flag por alumno de la matricula de ese
-- año (enrollments.meta.per_student_economic[<alumno>].prioritario), con el
-- flag global de la matricula como respaldo cuando el alumno no tiene ficha
-- economica propia.
--
-- Esta migracion:
--   1. Completa el flag por alumno en matriculas que solo tienen el flag global.
--   2. Anula las cuotas impagas de los años en que el alumno quedo exento, para
--      que fee no diga "pendiente" donde la matricula dice "exento".
--      Queda rastro en fee.meta (exencion, origen, año).
--   3. Marca students.categoria_social = 'PRIORITARIA' donde la condicion anual
--      lo indica (nunca al reves: no se borra informacion de convenio).
--   4. Deja una vista para auditar la consistencia por alumno y año.
-- ============================================================================

-- 1. Flag por alumno donde solo existe el flag global de la matricula.
UPDATE public.enrollments e
   SET meta = jsonb_set(
         coalesce(e.meta, '{}'::jsonb),
         '{per_student_economic}',
         coalesce(e.meta->'per_student_economic', '{}'::jsonb) || sub.agg,
         true
       )
  FROM (
    SELECT es.enrollment_id,
           jsonb_object_agg(
             es.student_id::text,
             coalesce(e2.meta->'per_student_economic'->es.student_id::text, '{}'::jsonb)
               || jsonb_build_object('prioritario', true)
           ) AS agg
      FROM enrollment_students es
      JOIN enrollments e2 ON e2.id = es.enrollment_id
     WHERE coalesce((e2.meta->>'prioritario')::boolean, false)
       AND e2.meta->'per_student_economic'->es.student_id::text IS NULL
     GROUP BY es.enrollment_id
  ) sub
 WHERE sub.enrollment_id = e.id;

-- 2. Cuotas impagas de años en que el alumno estaba exento.
WITH exentos AS (
  SELECT DISTINCT es.student_id, e.year
    FROM enrollment_students es
    JOIN enrollments e ON e.id = es.enrollment_id
   WHERE e.status <> 'rejected'
     AND coalesce(
           (e.meta->'per_student_economic'->es.student_id::text->>'prioritario')::boolean,
           coalesce((e.meta->>'prioritario')::boolean, false)
         )
)
UPDATE public.fee f
   SET status = 'cancelled',
       updated_at = now(),
       meta = coalesce(f.meta, '{}'::jsonb) || jsonb_build_object(
         'exencion', 'prioritario',
         'exencion_origen', 'conciliacion',
         'exencion_year', x.year
       )
  FROM exentos x
 WHERE f.student_id = x.student_id
   AND coalesce(f.year_academico, extract(year from f.due_date)::int) = x.year
   AND f.status IN ('pending','overdue');

-- 3. Convenio: reflejar la condicion anual cuando el alumno quedo exento y su
--    categoria aun no lo dice. No se revierte la categoria de nadie.
WITH ultima AS (
  SELECT es.student_id,
         coalesce(
           (e.meta->'per_student_economic'->es.student_id::text->>'prioritario')::boolean,
           coalesce((e.meta->>'prioritario')::boolean, false)
         ) AS prio_anual,
         row_number() OVER (PARTITION BY es.student_id ORDER BY e.year DESC) AS rn
    FROM enrollment_students es
    JOIN enrollments e ON e.id = es.enrollment_id
   WHERE e.status <> 'rejected'
)
UPDATE public.students s
   SET categoria_social = 'PRIORITARIA',
       updated_at = now()
  FROM ultima u
 WHERE u.student_id = s.id
   AND u.rn = 1
   AND u.prio_anual
   AND upper(trim(coalesce(s.categoria_social, ''))) NOT LIKE 'PRIORITARI%';

-- 4. Vista de auditoria: condicion anual vs convenio vs cuotas.
DROP VIEW IF EXISTS public.v_student_prioritario_consistencia;
CREATE OR REPLACE VIEW public.v_student_prioritario_consistencia AS
WITH condicion AS (
  SELECT es.student_id,
         e.year,
         coalesce(
           (e.meta->'per_student_economic'->es.student_id::text->>'prioritario')::boolean,
           coalesce((e.meta->>'prioritario')::boolean, false)
         ) AS prioritario_anual,
         row_number() OVER (PARTITION BY es.student_id ORDER BY e.year DESC) AS rn
    FROM enrollment_students es
    JOIN enrollments e ON e.id = es.enrollment_id
   WHERE e.status <> 'rejected'
)
SELECT c.student_id,
       s.run,
       s.whole_name,
       c.year,
       c.prioritario_anual,
       (c.rn = 1) AS es_ultimo_anio,
       (upper(trim(coalesce(s.categoria_social, ''))) LIKE 'PRIORITARI%') AS categoria_prioritaria,
       count(f.id) FILTER (WHERE f.status IN ('pending','overdue')) AS cuotas_impagas,
       coalesce(sum(f.amount) FILTER (WHERE f.status IN ('pending','overdue')), 0) AS monto_impago,
       count(f.id) FILTER (WHERE f.status = 'cancelled' AND f.meta->>'exencion' = 'prioritario') AS cuotas_exentas,
       -- Consistente: exento no puede tener cuotas impagas del año; y en el año
       -- mas reciente el convenio debe reflejar la condicion anual.
       (NOT c.prioritario_anual
        OR (count(f.id) FILTER (WHERE f.status IN ('pending','overdue')) = 0
            AND (c.rn > 1 OR upper(trim(coalesce(s.categoria_social, ''))) LIKE 'PRIORITARI%'))) AS consistente
  FROM condicion c
  JOIN students s ON s.id = c.student_id
  LEFT JOIN fee f
         ON f.student_id = c.student_id
        AND coalesce(f.year_academico, extract(year from f.due_date)::int) = c.year
 GROUP BY c.student_id, s.run, s.whole_name, c.year, c.prioritario_anual, c.rn, s.categoria_social;

GRANT SELECT ON public.v_student_prioritario_consistencia TO authenticated;
