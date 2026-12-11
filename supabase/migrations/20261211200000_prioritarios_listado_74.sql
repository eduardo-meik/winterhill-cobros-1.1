-- ============================================================================
-- Listado de 74 estudiantes que deben quedar como PRIORITARIOS en 2026
-- (listado_74_estudiantes_actualizar_prioritarios_2026.csv del colegio).
--
-- Se aplica con el mismo RPC del wizard para cada alumno: condicion anual en
-- la matricula 2026, convenio PRIORITARIA y anulacion de las cuotas impagas
-- del año. Las cuotas pagadas no se tocan.
--
-- Idempotente: al repetirse no encuentra cuotas impagas y deja los mismos
-- valores. Marca el origen de las cuotas anuladas como 'listado_74'.
-- ============================================================================

DO $do$
DECLARE
  r record;
  res jsonb;
  v_alumnos int := 0;
  v_cuotas int := 0;
  v_monto numeric := 0;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', (SELECT p.id::text FROM public.profiles p WHERE p.role = 'admin' ORDER BY p.id LIMIT 1),
      'role', 'authenticated'
    )::text,
    true
  );

  FOR r IN
    SELECT s.id AS student_id
      FROM public.students s
     WHERE replace(upper(trim(s.run)), '.', '') IN (
         '22838698-7',
         '23017446-6',
         '23820993-5',
         '23774788-7',
         '23858726-3',
         '23800510-8',
         '23839626-3',
         '23671192-7',
         '23808283-8',
         '23669732-0',
         '23578484-K',
         '23886325-2',
         '23804714-5',
         '23877976-6',
         '23802098-0',
         '23703645-K',
         '23622725-1',
         '23694069-1',
         '23779248-3',
         '23580837-4',
         '27126104-7',
         '27120870-7',
         '27249739-7',
         '27167338-8',
         '27016431-5',
         '26888603-6',
         '26845290-7',
         '26895736-7',
         '27184747-5',
         '26746827-3',
         '23140755-3',
         '23423284-3',
         '26777995-3',
         '26538327-0',
         '26609352-7',
         '23051150-0',
         '23157963-K',
         '23251961-4',
         '23277432-0',
         '25872208-6',
         '26170268-1',
         '25847846-0',
         '25813764-7',
         '25951422-3',
         '25471552-2',
         '26129705-1',
         '26057653-4',
         '22353864-9',
         '22527377-4',
         '23590182-K',
         '22599890-6',
         '22823463-K',
         '22903897-4',
         '25372029-8',
         '25420647-4',
         '25551683-3',
         '25441930-3',
         '25673719-1',
         '25605450-7',
         '25354011-7',
         '25720765-K',
         '25600459-3',
         '25509001-1',
         '25313893-9',
         '25230505-K',
         '25121759-9',
         '24940204-4',
         '24545271-3',
         '24626874-6',
         '24663905-1',
         '24265772-1',
         '24237064-3',
         '24257000-6',
         '23795147-6'
       )
  LOOP
    res := public.set_student_prioritario(r.student_id, 2026, true);
    v_alumnos := v_alumnos + 1;
    v_cuotas := v_cuotas + coalesce((res->>'exempted_fees')::int, 0);
    v_monto := v_monto + coalesce((res->>'exempted_total')::numeric, 0);
  END LOOP;

  UPDATE public.fee
     SET meta = coalesce(meta, '{}'::jsonb)
                || jsonb_build_object('exencion_origen', 'listado_74')
   WHERE meta->>'exencion' = 'prioritario'
     AND meta->>'exencion_origen' IS NULL;

  RAISE NOTICE 'listado_74: % alumnos, % cuotas, % monto', v_alumnos, v_cuotas, v_monto;
END $do$;
