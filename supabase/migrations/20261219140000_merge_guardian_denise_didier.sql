-- ============================================================================
-- Fusionar la ficha duplicada de DENISE DIDIER CASTILLO.
--
-- Existen dos fichas de la misma apoderada, creadas por cuentas de staff:
--   * 62614b67-...  DENISE RUTH ANGÉLICA DIDIER CASTILLO, RUN 999.990-4
--     (placeholder con DV inválido, creada el 2025-12-08 por gestionadministrativa).
--   * 9830abd9-...  DENISE DIDIER CASTILLO, RUN 13.870.669-9 (válida, creada el
--     2026-03-06 por secretariaadministrativa; tiene dirección, nacimiento y los
--     documentos 2026 de Salvador generados con el RUN real).
--
-- Se conserva la ficha con RUN 13.870.669-9 y se traspasa todo lo de la ficha
-- con RUN 999.990-4:
--   * Vínculos con estudiantes (Matilda queda en la ficha conservada y Salvador
--     pasa a ser principal, como estaba en la ficha antigua).
--   * Encuesta de ingreso 2025 (se corrige el RUT al real).
--   * 20 cuotas 2026 (Matilda canceladas y Salvador pendientes, sin tocar montos
--     ni estados) y su owner_id al de la ficha conservada.
--   * Matrícula 2025 draft y matrícula 2026 completed (Matilda, folio
--     ENR-2026-000394). La otra matrícula 2026 completed (Salvador, sin folio)
--     se fusiona en esa: se mueven alumnos, documentos, cheques, registros
--     académicos, planes y meta (per_student_plans / per_student_economic).
--   * La matrícula 2027 draft ya está en la ficha conservada (no se toca).
--   * Se elimina la ficha duplicada.
--
-- `enrollments` tiene UNIQUE (guardian_id, year): por eso las dos matrículas
-- 2026 no pueden convivir bajo una misma ficha y deben fusionarse primero.
-- La clave (guardian_id, year) de la ficha conservada está ocupada por su
-- propia matrícula 2026, así que la matrícula fusionada se traspasa recién
-- cuando la duplicada ya fue eliminada.
-- Probada en producción dentro de una transacción con rollback.
-- ============================================================================

DO $$
DECLARE
  v_keep        uuid := '9830abd9-da3f-458b-8200-6a5e9a7700ff'; -- DENISE DIDIER CASTILLO, 13.870.669-9
  v_dup         uuid := '62614b67-0d99-41fd-9b54-7af243c7e540'; -- DENISE RUTH ANGÉLICA DIDIER CASTILLO, 999.990-4
  v_master      uuid := '0a00ccdb-b23f-4857-90a2-f99e45c0775b'; -- matrícula 2026 Matilda, folio ENR-2026-000394
  v_second      uuid := 'dff87607-5263-49a4-9080-6bf5f3147a99'; -- matrícula 2026 Salvador, sin folio (se fusiona)
  v_draft_2025  uuid := 'c16095a1-8bc3-439a-b8f7-79958dfb5735'; -- matrícula 2025 draft Salvador
  v_keep_row    public.guardians%ROWTYPE;
  v_links       int;
  v_fees        int;
  v_enr         int;
  v_students    int;
  v_docs        int;
  v_surveys     int;
  v_meta        jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.guardians WHERE id = v_dup) THEN
    RAISE NOTICE 'La ficha duplicada ya fue fusionada; nada que hacer.';
    RETURN;
  END IF;

  SELECT * INTO v_keep_row FROM public.guardians WHERE id = v_keep;
  IF NOT FOUND OR v_keep_row.run IS DISTINCT FROM '13.870.669-9' THEN
    RAISE EXCEPTION 'La ficha conservada no es la esperada (RUN 13.870.669-9)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.guardians WHERE id = v_dup AND run = '999.990-4') THEN
    RAISE EXCEPTION 'La ficha duplicada no es la esperada (RUN 999.990-4)';
  END IF;
  IF (SELECT count(*) FROM public.student_guardian WHERE guardian_id = v_keep) <> 1
     OR (SELECT count(*) FROM public.student_guardian WHERE guardian_id = v_dup) <> 2 THEN
    RAISE EXCEPTION 'Estado inesperado de vínculos de estudiantes; no se aplicó nada';
  END IF;
  IF (SELECT count(*) FROM public.fee WHERE guardian_id = v_dup) <> 20 THEN
    RAISE EXCEPTION 'Estado inesperado de cuotas; no se aplicó nada';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.enrollments WHERE id = v_master AND guardian_id = v_dup AND year = 2026)
     OR NOT EXISTS (SELECT 1 FROM public.enrollments WHERE id = v_second AND guardian_id = v_keep AND year = 2026)
     OR NOT EXISTS (SELECT 1 FROM public.enrollments WHERE id = v_draft_2025 AND guardian_id = v_dup AND year = 2025) THEN
    RAISE EXCEPTION 'Estado inesperado de matrículas; no se aplicó nada';
  END IF;

  -- 1. Vínculos con estudiantes -------------------------------------------------
  -- Matilda no está en la ficha conservada: se agrega tal como estaba (principal, rol madre).
  INSERT INTO public.student_guardian (student_id, guardian_id, is_primary, guardian_role, created_at)
  SELECT sg.student_id, v_keep, coalesce(sg.is_primary, false), nullif(btrim(coalesce(sg.guardian_role, '')), ''), sg.created_at
    FROM public.student_guardian sg
   WHERE sg.guardian_id = v_dup
     AND NOT EXISTS (
       SELECT 1 FROM public.student_guardian x
        WHERE x.guardian_id = v_keep AND x.student_id = sg.student_id
     );

  -- Salvador ya está en la ficha conservada: se completan principal y rol con lo de la antigua.
  UPDATE public.student_guardian k
     SET is_primary = coalesce(k.is_primary, false) OR coalesce(d.is_primary, false),
         guardian_role = coalesce(
           nullif(btrim(coalesce(k.guardian_role, '')), ''),
           nullif(btrim(coalesce(d.guardian_role, '')), ''),
           k.guardian_role
         )
    FROM public.student_guardian d
   WHERE d.guardian_id = v_dup
     AND k.guardian_id = v_keep
     AND k.student_id = d.student_id;

  DELETE FROM public.student_guardian WHERE guardian_id = v_dup;

  -- 2. Encuesta de ingreso 2025 (se corrige el RUT y se sincronizan datos del apoderado) -----
  UPDATE public.guardian_intake_surveys
     SET guardian_id = v_keep,
         guardian_first_name = v_keep_row.first_name,
         guardian_last_name_paterno = coalesce(v_keep_row.apellido_paterno, v_keep_row.last_name),
         guardian_last_name_materno = v_keep_row.apellido_materno,
         guardian_rut = v_keep_row.run,
         guardian_email = coalesce(nullif(v_keep_row.email, ''), guardian_email),
         guardian_phone = coalesce(nullif(v_keep_row.phone, ''), guardian_phone),
         guardian_address = coalesce(nullif(v_keep_row.address, ''), guardian_address),
         guardian_commune = coalesce(nullif(v_keep_row.comuna, ''), guardian_commune),
         guardian_education_level = coalesce(v_keep_row.nivel_educacional, guardian_education_level),
         guardian_relationship = coalesce(v_keep_row.relationship_type, guardian_relationship)
   WHERE guardian_id = v_dup;

  -- 3. Cuotas 2026 --------------------------------------------------------------
  UPDATE public.fee
     SET guardian_id = v_keep,
         owner_id = coalesce(v_keep_row.owner_id, owner_id)
   WHERE guardian_id = v_dup;

  -- 4. Matrícula 2025 draft (la ficha conservada no tiene 2025) ------------------
  UPDATE public.enrollments
     SET guardian_id = v_keep
   WHERE id = v_draft_2025;

  -- 5. Matrícula 2026: fusionar la de Salvador (sin folio) en la de Matilda (folio ENR-2026-000394) ---
  DELETE FROM public.enrollment_students m
   WHERE m.enrollment_id = v_second
     AND EXISTS (
       SELECT 1 FROM public.enrollment_students k
        WHERE k.enrollment_id = v_master AND k.student_id = m.student_id
     );
  UPDATE public.enrollment_students SET enrollment_id = v_master WHERE enrollment_id = v_second;

  UPDATE public.enrollment_documents SET enrollment_id = v_master WHERE enrollment_id = v_second;
  UPDATE public.cheques SET enrollment_id = v_master WHERE enrollment_id = v_second;
  UPDATE public.student_academic_records SET enrollment_id = v_master WHERE enrollment_id = v_second;
  UPDATE public.fee SET enrollment_id = v_master WHERE enrollment_id = v_second;

  IF EXISTS (
    SELECT 1
      FROM public.enrollment_payment_plan_versions pv
      JOIN public.enrollment_payment_plan_versions kv
        ON kv.enrollment_id = v_master AND kv.version = pv.version
     WHERE pv.enrollment_id = v_second
  ) THEN
    RAISE EXCEPTION 'Las dos matrículas 2026 tienen plan aprobado en la misma versión; revisar manualmente';
  END IF;
  UPDATE public.enrollment_payment_plan_versions
     SET enrollment_id = v_master, guardian_id = v_keep
   WHERE enrollment_id = v_second;

  UPDATE public.enrollments k
     SET meta = (coalesce(m.meta, '{}'::jsonb) || coalesce(k.meta, '{}'::jsonb))
                || CASE WHEN coalesce(k.meta, '{}'::jsonb) ? 'per_student_plans'
                             OR coalesce(m.meta, '{}'::jsonb) ? 'per_student_plans'
                        THEN jsonb_build_object(
                               'per_student_plans',
                               coalesce(k.meta -> 'per_student_plans', '{}'::jsonb)
                               || coalesce(m.meta -> 'per_student_plans', '{}'::jsonb))
                        ELSE '{}'::jsonb END
                || CASE WHEN coalesce(k.meta, '{}'::jsonb) ? 'per_student_economic'
                             OR coalesce(m.meta, '{}'::jsonb) ? 'per_student_economic'
                        THEN jsonb_build_object(
                               'per_student_economic',
                               coalesce(k.meta -> 'per_student_economic', '{}'::jsonb)
                               || coalesce(m.meta -> 'per_student_economic', '{}'::jsonb))
                        ELSE '{}'::jsonb END
    FROM public.enrollments m
   WHERE k.id = v_master AND m.id = v_second;

  DELETE FROM public.enrollments WHERE id = v_second;

  -- Recién ahora (la duplicada ya no ocupa (v_keep, 2026)) se traspasa la 2026 fusionada.
  UPDATE public.enrollments SET guardian_id = v_keep WHERE id = v_master;

  -- 6. Restos que apunten al duplicado y eliminación de la ficha ------------------------
  UPDATE public.enrollment_payment_plan_versions SET guardian_id = v_keep WHERE guardian_id = v_dup;
  UPDATE public.guardian_claim_logs SET guardian_id = v_keep WHERE guardian_id = v_dup;

  DELETE FROM public.guardians WHERE id = v_dup;

  -- 7. Verificación final (cualquier falla revierte toda la transacción) -----------------
  IF EXISTS (SELECT 1 FROM public.guardians WHERE id = v_dup) THEN
    RAISE EXCEPTION 'La ficha duplicada sigue existiendo';
  END IF;

  SELECT count(*) INTO v_links FROM public.student_guardian WHERE guardian_id = v_keep;
  IF v_links <> 2 THEN RAISE EXCEPTION 'Se esperaban 2 vínculos y quedaron %', v_links; END IF;
  IF (SELECT count(*) FROM public.student_guardian WHERE guardian_id = v_keep AND is_primary) <> 2 THEN
    RAISE EXCEPTION 'Los vínculos no quedaron como principales';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.student_guardian
     WHERE guardian_id = v_keep AND student_id = 'b994c186-9b36-490b-a2df-027a168c9e1d' AND guardian_role = 'madre'
  ) THEN
    RAISE EXCEPTION 'Matilda quedó sin su rol (madre)';
  END IF;

  SELECT count(*) INTO v_fees FROM public.fee WHERE guardian_id = v_keep;
  IF v_fees <> 20 THEN RAISE EXCEPTION 'Se esperaban 20 cuotas en la ficha conservada y hay %', v_fees; END IF;
  IF EXISTS (SELECT 1 FROM public.fee WHERE guardian_id = v_dup) THEN
    RAISE EXCEPTION 'Quedaron cuotas apuntando al duplicado';
  END IF;
  IF (SELECT count(*) FROM public.fee WHERE guardian_id = v_keep AND student_id = '46045c21-4a42-4ab0-9089-f94bc14b2729' AND status = 'pending') <> 10
     OR (SELECT count(*) FROM public.fee WHERE guardian_id = v_keep AND student_id = 'b994c186-9b36-490b-a2df-027a168c9e1d' AND status = 'cancelled') <> 10 THEN
    RAISE EXCEPTION 'Los estados de las cuotas cambiaron inesperadamente';
  END IF;

  SELECT count(*) INTO v_enr FROM public.enrollments WHERE guardian_id = v_keep;
  IF v_enr <> 3 THEN RAISE EXCEPTION 'Se esperaban 3 matrículas en la ficha conservada y hay %', v_enr; END IF;
  IF (SELECT count(*) FROM public.enrollments WHERE guardian_id = v_keep AND year = 2026) <> 1 THEN
    RAISE EXCEPTION 'Las matrículas 2026 no quedaron fusionadas en una sola';
  END IF;

  SELECT count(*) INTO v_students FROM public.enrollment_students WHERE enrollment_id = v_master;
  IF v_students <> 2 THEN RAISE EXCEPTION 'La matrícula 2026 fusionada no quedó con 2 alumnos (%)', v_students; END IF;

  SELECT count(*) INTO v_docs FROM public.enrollment_documents WHERE enrollment_id = v_master;
  IF v_docs <> 6 THEN RAISE EXCEPTION 'La matrícula 2026 fusionada no quedó con 6 documentos (%)', v_docs; END IF;
  SELECT count(*) INTO v_docs
    FROM public.enrollment_documents d
    JOIN public.enrollments e ON e.id = d.enrollment_id
   WHERE e.guardian_id = v_keep;
  IF v_docs <> 10 THEN RAISE EXCEPTION 'Se esperaban 10 documentos en la ficha conservada y hay %', v_docs; END IF;

  SELECT meta INTO v_meta FROM public.enrollments WHERE id = v_master;
  IF (v_meta ->> 'folio') IS DISTINCT FROM 'ENR-2026-000394' THEN
    RAISE EXCEPTION 'La matrícula fusionada perdió el folio ENR-2026-000394';
  END IF;
  IF NOT (coalesce(v_meta -> 'per_student_plans', '{}'::jsonb) ? 'b994c186-9b36-490b-a2df-027a168c9e1d')
     OR NOT (coalesce(v_meta -> 'per_student_plans', '{}'::jsonb) ? '46045c21-4a42-4ab0-9089-f94bc14b2729') THEN
    RAISE EXCEPTION 'La matrícula fusionada perdió per_student_plans de algún alumno';
  END IF;
  IF NOT (coalesce(v_meta -> 'per_student_economic', '{}'::jsonb) ? 'b994c186-9b36-490b-a2df-027a168c9e1d')
     OR NOT (coalesce(v_meta -> 'per_student_economic', '{}'::jsonb) ? '46045c21-4a42-4ab0-9089-f94bc14b2729') THEN
    RAISE EXCEPTION 'La matrícula fusionada perdió per_student_economic de algún alumno';
  END IF;

  SELECT count(*) INTO v_surveys FROM public.guardian_intake_surveys WHERE guardian_id = v_keep;
  IF v_surveys <> 1 THEN RAISE EXCEPTION 'Se esperaba 1 encuesta en la ficha conservada y hay %', v_surveys; END IF;
  IF EXISTS (SELECT 1 FROM public.guardian_intake_surveys WHERE guardian_id = v_keep AND guardian_rut = '999.990-4') THEN
    RAISE EXCEPTION 'La encuesta conserva el RUT inválido';
  END IF;

  RAISE NOTICE 'Ficha duplicada fusionada en %: vínculos=%, cuotas=%, matrículas=%', v_keep, v_links, v_fees, v_enr;
END $$;
