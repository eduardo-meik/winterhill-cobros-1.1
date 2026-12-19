-- ============================================================================
-- merge_guardians(p_keep, p_merge): fusiona una ficha duplicada de apoderado en
-- la ficha que se conserva y elimina la duplicada.
--
-- Motivo: el 2025-12-08 se cargaron apoderados con RUN de relleno (999.990-4,
-- 9.999.999-9, etc.) y después se creó otra ficha con el RUN real. Los alumnos
-- quedaron repartidos entre ambas fichas.
--
-- Qué traspasa de p_merge a p_keep:
--   * student_guardian: agrega los alumnos que no estén en p_keep (con su
--     is_primary y guardian_role) y completa los vínculos compartidos.
--   * guardian_intake_surveys: mueve las encuestas y sincroniza los datos del
--     apoderado con la ficha conservada. Si ambos tienen encuesta del mismo año
--     aborta (no se puede resolver automáticamente).
--   * fee: reasigna guardian_id y owner_id (montos, estados y fechas no cambian).
--   * enrollments: si p_keep no tiene matrícula de ese año, la mueve tal cual.
--     Si ambos tienen matrícula del mismo año (UNIQUE guardian_id, year), fusiona
--     la de p_merge en la de p_keep: mueve alumnos (sin duplicar), planes,
--     documentos, cheques, expediente académico, cuotas y el meta
--     (per_student_plans / per_student_economic). Si ambas matrículas tienen un
--     plan aprobado con la misma versión aborta para revisión manual.
--   * enrollment_payment_plan_versions y guardian_claim_logs que apunten a p_merge.
--   * Elimina la ficha p_merge.
--
-- Seguridad: solo un usuario con rol admin. Si la ficha duplicada pertenece a
-- una cuenta de apoderado (no staff) aborta: esa cuenta no debe quedar huérfana.
-- Toda la operación corre en la transacción del RPC: ante cualquier error no se
-- aplica nada. Probada en producción dentro de una transacción con rollback.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.merge_guardians(p_keep uuid, p_merge uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_keep public.guardians%ROWTYPE;
  v_merge public.guardians%ROWTYPE;
  v_keep_enr_id uuid;
  v_meta_keep jsonb;
  v_meta_merge jsonb;
  v_count int;
  r record;
  v_links_added int := 0;
  v_links_merged int := 0;
  v_fees int := 0;
  v_enrollments_moved int := 0;
  v_enrollments_merged int := 0;
  v_docs int := 0;
  v_students int := 0;
  v_plans int := 0;
  v_surveys int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para fusionar apoderados' USING ERRCODE = '42501';
  END IF;
  IF public.get_current_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador puede fusionar apoderados' USING ERRCODE = '42501';
  END IF;
  IF p_keep IS NULL OR p_merge IS NULL THEN
    RAISE EXCEPTION 'Debes indicar el apoderado que se conserva y el apoderado duplicado';
  END IF;
  IF p_keep = p_merge THEN
    RAISE EXCEPTION 'No puedes fusionar un apoderado consigo mismo';
  END IF;

  SELECT * INTO v_keep FROM public.guardians WHERE id = p_keep FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El apoderado que se conserva ya no existe';
  END IF;
  SELECT * INTO v_merge FROM public.guardians WHERE id = p_merge FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El apoderado duplicado ya no existe';
  END IF;

  IF v_merge.owner_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles p
        WHERE p.id = v_merge.owner_id AND p.role IN ('admin', 'asist')
     ) THEN
    RAISE EXCEPTION 'La ficha duplicada pertenece a una cuenta de apoderado; revísala manualmente antes de fusionar';
  END IF;

  -- 1. Vínculos con estudiantes -------------------------------------------------
  -- Primero se completan los vínculos que ya existen en la ficha conservada...
  UPDATE public.student_guardian k
     SET is_primary = coalesce(k.is_primary, false) OR coalesce(d.is_primary, false),
         guardian_role = coalesce(
           nullif(btrim(coalesce(k.guardian_role, '')), ''),
           nullif(btrim(coalesce(d.guardian_role, '')), ''),
           k.guardian_role
         )
    FROM public.student_guardian d
   WHERE d.guardian_id = p_merge
     AND k.guardian_id = p_keep
     AND k.student_id = d.student_id;
  GET DIAGNOSTICS v_links_merged = ROW_COUNT;

  -- ...y luego se agregan los alumnos que solo estaban en la ficha duplicada.
  INSERT INTO public.student_guardian (student_id, guardian_id, is_primary, guardian_role, created_at)
  SELECT sg.student_id, p_keep, coalesce(sg.is_primary, false), sg.guardian_role, sg.created_at
    FROM public.student_guardian sg
   WHERE sg.guardian_id = p_merge
     AND NOT EXISTS (
       SELECT 1 FROM public.student_guardian x
        WHERE x.guardian_id = p_keep AND x.student_id = sg.student_id
     );
  GET DIAGNOSTICS v_links_added = ROW_COUNT;

  DELETE FROM public.student_guardian WHERE guardian_id = p_merge;

  -- 2. Encuestas de ingreso -----------------------------------------------------
  FOR r IN SELECT id, year FROM public.guardian_intake_surveys WHERE guardian_id = p_merge LOOP
    IF EXISTS (
      SELECT 1 FROM public.guardian_intake_surveys
       WHERE guardian_id = p_keep AND year = r.year
    ) THEN
      RAISE EXCEPTION 'Los dos apoderados tienen encuesta de ingreso %; revísalas antes de fusionar', r.year;
    END IF;

    UPDATE public.guardian_intake_surveys
       SET guardian_id = p_keep,
           guardian_first_name = v_keep.first_name,
           guardian_last_name_paterno = coalesce(v_keep.apellido_paterno, v_keep.last_name),
           guardian_last_name_materno = v_keep.apellido_materno,
           guardian_rut = v_keep.run,
           guardian_email = coalesce(nullif(v_keep.email, ''), guardian_email),
           guardian_phone = coalesce(nullif(v_keep.phone, ''), guardian_phone),
           guardian_address = coalesce(nullif(v_keep.address, ''), guardian_address),
           guardian_commune = coalesce(nullif(v_keep.comuna, ''), guardian_commune),
           guardian_education_level = coalesce(v_keep.nivel_educacional, guardian_education_level),
           guardian_relationship = coalesce(v_keep.relationship_type, guardian_relationship)
     WHERE id = r.id;
    v_surveys := v_surveys + 1;
  END LOOP;

  -- 3. Cuotas -------------------------------------------------------------------
  UPDATE public.fee
     SET guardian_id = p_keep,
         owner_id = coalesce(v_keep.owner_id, owner_id)
   WHERE guardian_id = p_merge;
  GET DIAGNOSTICS v_fees = ROW_COUNT;

  -- 4. Matrículas ---------------------------------------------------------------
  FOR r IN
    SELECT id, year FROM public.enrollments
     WHERE guardian_id = p_merge
     ORDER BY created_at
  LOOP
    v_keep_enr_id := NULL;
    SELECT id INTO v_keep_enr_id
      FROM public.enrollments
     WHERE guardian_id = p_keep AND year = r.year;

    IF v_keep_enr_id IS NULL THEN
      UPDATE public.enrollments SET guardian_id = p_keep WHERE id = r.id;
      v_enrollments_moved := v_enrollments_moved + 1;
      CONTINUE;
    END IF;

    -- Planes aprobados: si chocan las versiones no hay forma segura de mezclarlos.
    IF EXISTS (
      SELECT 1
        FROM public.enrollment_payment_plan_versions pv
        JOIN public.enrollment_payment_plan_versions kv
          ON kv.enrollment_id = v_keep_enr_id AND kv.version = pv.version
       WHERE pv.enrollment_id = r.id
    ) THEN
      RAISE EXCEPTION 'Las matrículas % de ambos apoderados tienen un plan aprobado en la misma versión; revísalas antes de fusionar', r.year;
    END IF;

    UPDATE public.enrollment_payment_plan_versions
       SET enrollment_id = v_keep_enr_id, guardian_id = p_keep
     WHERE enrollment_id = r.id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_plans := v_plans + v_count;

    UPDATE public.enrollment_documents SET enrollment_id = v_keep_enr_id WHERE enrollment_id = r.id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_docs := v_docs + v_count;

    UPDATE public.cheques SET enrollment_id = v_keep_enr_id WHERE enrollment_id = r.id;
    UPDATE public.student_academic_records SET enrollment_id = v_keep_enr_id WHERE enrollment_id = r.id;
    UPDATE public.fee SET enrollment_id = v_keep_enr_id WHERE enrollment_id = r.id;

    DELETE FROM public.enrollment_students m
     WHERE m.enrollment_id = r.id
       AND EXISTS (
         SELECT 1 FROM public.enrollment_students k
          WHERE k.enrollment_id = v_keep_enr_id AND k.student_id = m.student_id
       );
    UPDATE public.enrollment_students SET enrollment_id = v_keep_enr_id WHERE enrollment_id = r.id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_students := v_students + v_count;

    SELECT meta INTO v_meta_keep FROM public.enrollments WHERE id = v_keep_enr_id;
    SELECT meta INTO v_meta_merge FROM public.enrollments WHERE id = r.id;

    UPDATE public.enrollments
       SET meta = (coalesce(v_meta_merge, '{}'::jsonb) || coalesce(v_meta_keep, '{}'::jsonb))
                  || CASE WHEN coalesce(v_meta_keep, '{}'::jsonb) ? 'per_student_plans'
                               OR coalesce(v_meta_merge, '{}'::jsonb) ? 'per_student_plans'
                          THEN jsonb_build_object(
                                 'per_student_plans',
                                 coalesce(v_meta_keep -> 'per_student_plans', '{}'::jsonb)
                                 || coalesce(v_meta_merge -> 'per_student_plans', '{}'::jsonb))
                          ELSE '{}'::jsonb END
                  || CASE WHEN coalesce(v_meta_keep, '{}'::jsonb) ? 'per_student_economic'
                               OR coalesce(v_meta_merge, '{}'::jsonb) ? 'per_student_economic'
                          THEN jsonb_build_object(
                                 'per_student_economic',
                                 coalesce(v_meta_keep -> 'per_student_economic', '{}'::jsonb)
                                 || coalesce(v_meta_merge -> 'per_student_economic', '{}'::jsonb))
                          ELSE '{}'::jsonb END
     WHERE id = v_keep_enr_id;

    DELETE FROM public.enrollments WHERE id = r.id;
    v_enrollments_merged := v_enrollments_merged + 1;
  END LOOP;

  -- 5. Restos que apunten a la ficha duplicada -------------------------------------
  UPDATE public.enrollment_payment_plan_versions
     SET guardian_id = p_keep
   WHERE guardian_id = p_merge;
  UPDATE public.guardian_claim_logs
     SET guardian_id = p_keep
   WHERE guardian_id = p_merge;

  -- 6. Eliminar la ficha duplicada ---------------------------------------------------
  DELETE FROM public.guardians WHERE id = p_merge;
  IF EXISTS (SELECT 1 FROM public.guardians WHERE id = p_merge) THEN
    RAISE EXCEPTION 'No se pudo eliminar la ficha duplicada; puede tener registros asociados';
  END IF;

  RETURN jsonb_build_object(
    'kept_guardian_id', p_keep,
    'deleted_guardian_id', p_merge,
    'students_linked', v_links_added,
    'students_updated', v_links_merged,
    'fees_moved', v_fees,
    'enrollments_moved', v_enrollments_moved,
    'enrollments_merged', v_enrollments_merged,
    'documents_moved', v_docs,
    'students_in_merged_enrollments', v_students,
    'plan_versions_moved', v_plans,
    'surveys_moved', v_surveys
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_guardians(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_guardians(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.merge_guardians(uuid, uuid) IS
  'Fusiona la ficha duplicada p_merge en p_keep (vínculos, cuotas, matrículas, encuestas) y elimina la duplicada. Solo admin.';
