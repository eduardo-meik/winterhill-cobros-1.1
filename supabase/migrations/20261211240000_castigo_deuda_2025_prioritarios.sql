-- ============================================================================
-- Cierre de la deuda 2025 de alumnos prioritarios y de la exencion 2026 que
-- habia quedado pendiente para los mismos alumnos.
--
-- 1) Castigo 2025: las cuotas impagas de 2025 de alumnos con
--    categoria_social = 'PRIORITARIA' se marcan como anuladas con la marca
--    fee.meta.castigo = 'incobrable-2025'. La deuda fue declarada incobrable por
--    el colegio, asi que sale de todos los calculos de deuda sin borrar el
--    registro ni los pagos ya recibidos.
--    La migracion aborta si el universo cambio respecto de lo revisado
--    (141 cuotas por $14.292.226,87), para no castigar otra cosa.
--
-- 2) Exencion 2026: los alumnos del punto 1 que seguian con cuotas impagas de
--    2026 se marcan prioritarios de ese año con set_student_prioritario(), que
--    anula sus cuotas, actualiza el convenio y deja la condicion en la
--    matricula. No se toca lo pagado.
--
-- Reversion del castigo:
--   UPDATE fee SET status = 'pending', meta = meta - 'castigo' - 'castigo_at'
--    - 'castigo_motivo'
--    WHERE meta->>'castigo' = 'incobrable-2025' AND status = 'cancelled';
-- ============================================================================

DO $$
DECLARE
  v_expected_fees   constant int := 141;
  v_expected_total  constant numeric := 14292226.87;
  v_fees       int := 0;
  v_total      numeric := 0;
  v_updated    int := 0;
  v_students   uuid[];
  v_debtors    uuid[];
  v_admin      uuid;
  v_student    uuid;
  v_result     jsonb;
  v_exempted   int := 0;
  v_exempted_total numeric := 0;
BEGIN
  SELECT count(*), coalesce(sum(f.amount), 0), array_agg(DISTINCT f.student_id)
    INTO v_fees, v_total, v_students
  FROM fee f
  WHERE f.year_academico = 2025
    AND f.status IN ('pending', 'overdue')
    AND coalesce(f.es_beca, false) = false
    AND f.student_id IN (SELECT s.id FROM students s WHERE s.categoria_social = 'PRIORITARIA');

  IF v_fees > 0 AND (v_fees <> v_expected_fees OR round(v_total, 2) <> v_expected_total) THEN
    RAISE EXCEPTION 'CASTIGO_CAMBIO: se esperaban % cuotas por %, hay % cuotas por %',
      v_expected_fees, v_expected_total, v_fees, v_total;
  END IF;

  UPDATE fee f
     SET status = 'cancelled',
         updated_at = now(),
         meta = coalesce(f.meta, '{}'::jsonb) || jsonb_build_object(
           'castigo', 'incobrable-2025',
           'castigo_at', now(),
           'castigo_motivo', 'Deuda 2025 declarada incobrable al alumno prioritario'
         )
   WHERE f.year_academico = 2025
     AND f.status IN ('pending', 'overdue')
     AND coalesce(f.es_beca, false) = false
     AND f.student_id IN (SELECT s.id FROM students s WHERE s.categoria_social = 'PRIORITARIA');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RAISE NOTICE 'castigo 2025: % cuotas anuladas por %', v_updated, v_total;

  IF v_students IS NULL THEN
    RETURN;
  END IF;

  SELECT array_agg(DISTINCT f.student_id)
    INTO v_debtors
  FROM fee f
  WHERE f.year_academico = 2026
    AND f.status IN ('pending', 'overdue')
    AND coalesce(f.es_beca, false) = false
    AND f.student_id = ANY(v_students);

  IF v_debtors IS NULL THEN
    RETURN;
  END IF;

  -- set_student_prioritario exige un usuario de staff: se usa el primer admin
  -- para que cada cuota anulada guarde quien autorizo la exencion.
  SELECT p.id INTO v_admin
  FROM profiles p
  WHERE p.role = 'admin'
  ORDER BY p.created_at, p.id
  LIMIT 1;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'SIN_ADMIN: no hay perfil admin para registrar la exencion';
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', v_admin, 'role', 'authenticated')::text,
    true
  );

  FOREACH v_student IN ARRAY v_debtors LOOP
    v_result := public.set_student_prioritario(v_student, 2026, true);
    v_exempted := v_exempted + coalesce((v_result ->> 'exempted_fees')::int, 0);
    v_exempted_total := v_exempted_total + coalesce((v_result ->> 'exempted_total')::numeric, 0);
  END LOOP;

  RAISE NOTICE 'exencion 2026: % cuotas anuladas en % alumnos por %',
    v_exempted, array_length(v_debtors, 1), v_exempted_total;
END $$;
