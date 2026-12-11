-- ============================================================================
-- Eximir a los alumnos con convenio PRIORITARIA que la matricula seguia
-- cobrando (46 casos de 2026 y 3 borradores de 2027).
--
-- Decision del colegio: la condicion de prioritario exime del pago del año.
-- Se usa el mismo RPC que el wizard (set_student_prioritario), asi que queda
-- registrado quien lo aplico, se actualiza el convenio y se anulan las cuotas
-- impagas del año. Las cuotas pagadas no se tocan.
--
-- Idempotente: al volver a ejecutarse no encuentra casos pendientes.
-- ============================================================================

DO $do$
DECLARE
  r record;
  res jsonb;
  v_alumnos int := 0;
  v_cuotas int := 0;
  v_monto numeric := 0;
  v_staff uuid;
BEGIN
  SELECT p.id INTO v_staff FROM public.profiles p WHERE p.role = 'admin' ORDER BY p.id LIMIT 1;

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', v_staff::text, 'role', 'authenticated')::text,
    true
  );

  FOR r IN
    SELECT student_id, year
      FROM public.v_student_prioritario_consistencia
     WHERE es_ultimo_anio
       AND categoria_prioritaria
       AND NOT prioritario_anual
  LOOP
    res := public.set_student_prioritario(r.student_id, r.year, true);
    v_alumnos := v_alumnos + 1;
    v_cuotas := v_cuotas + coalesce((res->>'exempted_fees')::int, 0);
    v_monto := v_monto + coalesce((res->>'exempted_total')::numeric, 0);
  END LOOP;

  -- Marca el origen para poder identificarlas o revertirlas despues.
  UPDATE public.fee
     SET meta = coalesce(meta, '{}'::jsonb)
                || jsonb_build_object('exencion_origen', 'conciliacion_convenio')
   WHERE meta->>'exencion' = 'prioritario'
     AND meta->>'exencion_origen' IS NULL;

  RAISE NOTICE 'prioritarios aplicados: % alumnos, % cuotas, % monto', v_alumnos, v_cuotas, v_monto;
END $do$;
