-- ============================================================================
-- Reversion de la exencion 2026 y del castigo 2025 aplicados el 11-dic-2026
-- 17:48 (20261211240000_castigo_deuda_2025_prioritarios.sql) a alumnos que
-- NO estan en el listado oficial de 74 prioritarios 2026.
--
-- Esa migracion uso students.categoria_social = 'PRIORITARIA' (campo Convenio,
-- 335 alumnos) como si fuera la condicion anual del listado del colegio (74).
-- Resultado:
--   - 65 cuotas de 2026 ($7.586.970) anuladas a 10 alumnos fuera del listado
--     (6 de ellos pagando: 25 cuotas / $2.261.930; 4 sin pagos en 2026).
--   - 96 cuotas de 2025 ($10.416.186,80) castigadas a 15 alumnos fuera del
--     listado dentro del grupo de 26 con Convenio PRIORITARIA.
--   - La marca prioritario=true escrita en la matricula 2026 de esos 10.
--
-- Aplicada en produccion el 2026-12-30 08:52 (hora local) via PostgREST con
-- service_role (el token de Management API estaba vencido). Esta migracion
-- deja el cambio documentado e idempotente.
--
-- Rollback: ver snapshot files/reversion_20261230_snapshot.json de la sesion.
-- ============================================================================

BEGIN;

DO $do$
DECLARE
  v_runs_2026 text[] := ARRAY[
    '24057020-3','23743638-5','25713058-4','22949882-7','23011054-9',
    '26584136-8','25084028-4','23796905-7','24705100-7','22969713-7'
  ];
  v_runs_2025 text[] := ARRAY[
    '23011054-9','24057020-3','25830620-1','22949882-7','25392498-5',
    '24133380-9','25084028-4','22746402-K','25713058-4','23743638-5',
    '26584136-8','23796905-7','26457405-6','24705100-7','22969713-7'
  ];
  v_n int;
  v_total numeric;
BEGIN
  -- 1) Cuotas 2026 anuladas por la exencion masiva (17:48) -> pendientes.
  SELECT count(*), coalesce(sum(f.amount), 0) INTO v_n, v_total
    FROM public.fee f
    JOIN public.students s ON s.id = f.student_id
   WHERE f.year_academico = 2026
     AND f.status = 'cancelled'
     AND f.meta->>'exencion' = 'prioritario'
     AND f.meta->>'exencion_at' = '2026-12-11T20:48:27.079029+00:00'
     AND replace(replace(upper(trim(s.run)), '.', ''), ' ', '') = ANY (v_runs_2026);

  IF v_n NOT IN (0, 65) OR (v_n > 0 AND round(v_total, 2) <> 7586970) THEN
    RAISE EXCEPTION 'EXENCION_2026_CAMBIO: se esperaban 65 cuotas por 7586970, hay % por %', v_n, v_total;
  END IF;

  UPDATE public.fee f
     SET status = 'pending',
         updated_at = now(),
         meta = jsonb_build_object(
           'exencion_at', f.meta->>'exencion_at',
           'exencion_by', f.meta->>'exencion_by',
           'exencion_year', 2026,
           'exencion_revertida', true,
           'exencion_revertida_at', now(),
           'exencion_revertida_motivo', 'fuera_listado_74'
         )
    FROM public.students s
   WHERE s.id = f.student_id
     AND f.year_academico = 2026
     AND f.status = 'cancelled'
     AND f.meta->>'exencion' = 'prioritario'
     AND f.meta->>'exencion_at' = '2026-12-11T20:48:27.079029+00:00'
     AND replace(replace(upper(trim(s.run)), '.', ''), ' ', '') = ANY (v_runs_2026);

  -- 2) Cuotas 2025 con castigo incobrable (mismo grupo, fuera del listado) -> pendientes.
  SELECT count(*), coalesce(sum(f.amount), 0) INTO v_n, v_total
    FROM public.fee f
    JOIN public.students s ON s.id = f.student_id
   WHERE f.year_academico = 2025
     AND f.status = 'cancelled'
     AND f.meta->>'castigo' = 'incobrable-2025'
     AND replace(replace(upper(trim(s.run)), '.', ''), ' ', '') = ANY (v_runs_2025);

  IF v_n NOT IN (0, 96) OR (v_n > 0 AND round(v_total, 2) <> 10416186.80) THEN
    RAISE EXCEPTION 'CASTIGO_2025_CAMBIO: se esperaban 96 cuotas por 10416186.80, hay % por %', v_n, v_total;
  END IF;

  UPDATE public.fee f
     SET status = 'pending',
         updated_at = now(),
         meta = jsonb_build_object(
           'castigo_revertido', true,
           'castigo_revertido_at', now(),
           'castigo_revertido_motivo', 'fuera_listado_74',
           'castigo_previo', f.meta->>'castigo',
           'castigo_previo_at', f.meta->>'castigo_at',
           'castigo_previo_motivo', f.meta->>'castigo_motivo'
         )
    FROM public.students s
   WHERE s.id = f.student_id
     AND f.year_academico = 2025
     AND f.status = 'cancelled'
     AND f.meta->>'castigo' = 'incobrable-2025'
     AND replace(replace(upper(trim(s.run)), '.', ''), ' ', '') = ANY (v_runs_2025);

END
$do$;

-- 3) Marca prioritario de la matricula 2026: solo la clave del alumno afectado -> false.
WITH alumnos AS (
  SELECT unnest(ARRAY[
    '24057020-3','23743638-5','25713058-4','22949882-7','23011054-9',
    '26584136-8','25084028-4','23796905-7','24705100-7','22969713-7'
  ]) AS run_norm
)
UPDATE public.enrollments e
   SET meta = jsonb_set(
         e.meta,
         ARRAY['per_student_economic', s.id::text],
         (e.meta->'per_student_economic'->s.id::text) || jsonb_build_object('prioritario', false),
         true
       ),
       updated_at = now()
  FROM public.students s
  JOIN alumnos a ON a.run_norm = replace(replace(upper(trim(s.run)), '.', ''), ' ', '')
 WHERE e.year = 2026
   AND e.meta->'per_student_economic'->s.id::text IS NOT NULL
   AND e.meta->'per_student_economic'->s.id::text->>'prioritario' = 'true';

COMMIT;
