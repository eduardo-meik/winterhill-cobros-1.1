-- ============================================================================
-- Anti doble matricula
--
-- Caso detectado (FACUNDO AQUEVEQUE SOLANO, 2027): el alumno quedo en dos
-- matriculas del mismo anio, de dos apoderados distintos (una completed y una
-- draft). Nada impedia finalizar la segunda: las cuotas se omiten en silencio
-- (ON CONFLICT DO NOTHING), los alumnos prioritarios/exentos no generan cuotas
-- y student_academic_records se reasigna a la ultima matricula finalizada.
--
-- 1. finalize_enrollment: si algun alumno de la matricula ya esta en otra
--    matricula completed/approved del mismo anio, aborta con
--    ALUMNO_YA_MATRICULADO (nombre, RUN, folio y apoderado de la otra).
--    Se evalua tambien en dry_run. Advisory lock por alumno+anio para
--    serializar dos finalizaciones simultaneas.
-- 2. list_guardian_students(p_guardian_id, p_year): agrega
--    other_enrollment_id / other_enrollment_folio / other_guardian_name cuando
--    el alumno ya tiene matricula completed/approved de ese anio con OTRO
--    apoderado (el wizard lo muestra y bloquea "Agregar").
-- ============================================================================

CREATE OR REPLACE FUNCTION public.finalize_enrollment(p_enrollment_id uuid, p_options jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_staff boolean;
  v_enrollment RECORD;
  v_approved public.enrollment_payment_plan_versions%ROWTYPE;
  v_has_approved boolean := false;
  v_plans jsonb;
  v_global_plan jsonb;
  v_cuotas jsonb;
  v_synthetic jsonb;
  v_dry_run boolean := coalesce((p_options->>'dry_run')::boolean, false);
  v_created int := 0;
  v_skipped int := 0;
  v_students int := 0;
  v_summary jsonb := '[]'::jsonb;
  v_folio text;
  v_source text;
  r_student RECORD;
  r_cuota RECORD;
  v_student_plan jsonb;
  v_student_cuotas jsonb;
  v_method text;
  v_student_created int;
  v_student_skipped int;
  i int;
  v_n int;
  v_first date;
  v_amount numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  v_is_staff := public.is_staff();

  SELECT e.id, e.year, e.status, e.guardian_id, g.owner_id AS guardian_owner
    INTO v_enrollment
    FROM public.enrollments e
    JOIN public.guardians g ON g.id = e.guardian_id
   WHERE e.id = p_enrollment_id
   FOR UPDATE OF e, g;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Enrollment % not found', p_enrollment_id;
  END IF;
  IF NOT (v_is_staff OR v_enrollment.guardian_owner = v_uid) THEN
    RAISE EXCEPTION 'RLS_DENIED: you are not allowed to finalize this enrollment' USING ERRCODE = '42501';
  END IF;
  IF v_enrollment.status = 'completed' AND NOT v_dry_run THEN
    RAISE EXCEPTION 'ENROLLMENT_COMPLETED: enrollment % is already completed', p_enrollment_id;
  END IF;

  -- Anti doble matricula: un alumno no puede quedar en dos matriculas del mismo anio.
  -- Se evalua tambien en dry_run para que el wizard muestre el aviso antes de confirmar.
  -- El advisory lock por alumno+anio serializa dos finalizaciones simultaneas.
  DECLARE
    r_dup RECORD;
  BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(d.student_id::text || ':' || v_enrollment.year::text)::bigint)
      FROM (SELECT DISTINCT es.student_id
              FROM public.enrollment_students es
             WHERE es.enrollment_id = p_enrollment_id
             ORDER BY 1) d;

    SELECT s.id AS student_id,
           coalesce(nullif(trim(s.whole_name), ''),
                    nullif(trim(concat_ws(' ', s.first_name, s.apellido_paterno, s.apellido_materno)), ''),
                    s.id::text) AS student_name,
           s.run AS student_run,
           e.id AS other_enrollment_id,
           coalesce(nullif(trim(e.meta->>'folio'), ''), e.id::text) AS other_folio,
           coalesce(nullif(trim(concat_ws(' ', og.first_name, og.last_name)), ''), og.run, 'otro apoderado') AS other_guardian
      INTO r_dup
      FROM public.enrollment_students es
      JOIN public.students s ON s.id = es.student_id
      JOIN public.enrollment_students es2 ON es2.student_id = es.student_id
      JOIN public.enrollments e ON e.id = es2.enrollment_id
      LEFT JOIN public.guardians og ON og.id = e.guardian_id
     WHERE es.enrollment_id = p_enrollment_id
       AND e.id <> p_enrollment_id
       AND e.year = v_enrollment.year
       AND e.status IN ('completed', 'approved')
     ORDER BY s.id
     LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'ALUMNO_YA_MATRICULADO: el estudiante % (RUN %) ya tiene la matricula % completada con % (folio %)',
        r_dup.student_name, coalesce(r_dup.student_run, 's/r'), v_enrollment.year, r_dup.other_guardian, r_dup.other_folio;
    END IF;
  END;

  SELECT * INTO v_approved
  FROM public.enrollment_payment_plan_versions
  WHERE enrollment_id = p_enrollment_id
  ORDER BY version DESC
  LIMIT 1;
  v_has_approved := FOUND;

  IF v_has_approved THEN
    IF v_approved.guardian_id <> v_enrollment.guardian_id OR v_approved.enrollment_year <> v_enrollment.year THEN
      RAISE EXCEPTION 'PLAN_STALE: enrollment changed since plan approval';
    END IF;
    v_source := 'approved:' || v_approved.id::text;
  ELSE
    -- Guardians must never provide amounts; only staff can use the transitional path.
    IF NOT v_is_staff THEN
      RAISE EXCEPTION 'PLAN_MISSING: enrollment has no approved payment plan';
    END IF;

    v_plans := p_options->'per_student_plans';
    IF jsonb_typeof(v_plans) IS DISTINCT FROM 'object' THEN
      SELECT e.meta->'per_student_plans' INTO v_plans FROM public.enrollments e WHERE e.id = p_enrollment_id;
    END IF;

    IF jsonb_typeof(v_plans) IS DISTINCT FROM 'object' THEN
      v_global_plan := p_options->'payment_plan';
      IF v_global_plan IS NULL THEN
        SELECT e.meta->'payment_plan' INTO v_global_plan FROM public.enrollments e WHERE e.id = p_enrollment_id;
      END IF;
      IF v_global_plan IS NULL THEN
        SELECT ed.generated_payload INTO v_global_plan
          FROM public.enrollment_documents ed
         WHERE ed.enrollment_id = p_enrollment_id
           AND (ed.type = 'PRESTACION' OR ed.type LIKE 'PAGARE%')
           AND ed.generated_payload IS NOT NULL
         ORDER BY CASE WHEN ed.type = 'PRESTACION' THEN 0 ELSE 1 END, ed.created_at DESC
         LIMIT 1;
      END IF;
      IF jsonb_typeof(v_global_plan) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'PLAN_MISSING: no payment plan found in options, enrollment.meta or documents';
      END IF;

      v_cuotas := v_global_plan->'cuotas';
      IF jsonb_typeof(v_cuotas) IS DISTINCT FROM 'array' THEN
        v_n := coalesce((v_global_plan->>'n_cuotas')::int, 0);
        v_first := coalesce((v_global_plan->>'primer_vencimiento')::date, NULL);
        v_amount := coalesce((v_global_plan->>'monto_por_cuota')::numeric,
                             NULLIF((v_global_plan->>'monto_total')::numeric, 0) / NULLIF(v_n, 0));
        IF v_n <= 0 OR v_first IS NULL OR v_amount IS NULL THEN
          RAISE EXCEPTION 'PLAN_INVALID: unable to compute cuotas from plan';
        END IF;
        v_synthetic := '[]'::jsonb;
        i := 1;
        WHILE i <= v_n LOOP
          v_synthetic := v_synthetic || jsonb_build_object(
            'numero', i,
            'amount', v_amount,
            'due_date', (v_first + make_interval(months => i - 1))::date
          );
          i := i + 1;
        END LOOP;
        v_cuotas := v_synthetic;
      END IF;
      v_plans := '{}'::jsonb;
    END IF;
    v_source := 'staff_fallback';
  END IF;

  -- Curso por alumno: lo elige secretaría (sin promoción automática).
  -- p_options->'student_courses' = { "<student_id>": "<curso_id>" }.
  -- Solo se valida que el curso exista y sea del año de la matrícula: el grado
  -- lo decide el staff en "Datos Económicos". Si falta el curso se aborta;
  -- no se promociona solo. Se mantiene el bloqueo de egresados de 4° Medio.
  DECLARE
    r_course RECORD;
    v_chosen RECORD;
    v_chosen_id uuid;
    v_exp jsonb;
  BEGIN
    FOR r_course IN
      SELECT es.student_id
        FROM public.enrollment_students es
       WHERE es.enrollment_id = p_enrollment_id
       ORDER BY es.student_id
    LOOP
      v_chosen_id := NULLIF(p_options->'student_courses'->>r_course.student_id::text, '')::uuid;
      IF v_chosen_id IS NULL THEN
        RAISE EXCEPTION 'CURSO_FALTANTE: el estudiante % no tiene curso seleccionado para %',
          r_course.student_id, v_enrollment.year;
      END IF;

      v_chosen := NULL;
      SELECT c.nivel, c.cod_curso, c.year_academico INTO v_chosen
        FROM public.cursos c
       WHERE c.id = v_chosen_id;
      IF v_chosen IS NULL THEN
        RAISE EXCEPTION 'CURSO_FALTANTE: el curso % no existe', v_chosen_id;
      END IF;
      IF v_chosen.year_academico <> v_enrollment.year THEN
        RAISE EXCEPTION 'CURSO_INVALIDO: el curso % no pertenece al año %', v_chosen_id, v_enrollment.year;
      END IF;

      v_exp := public.get_student_expected_course(r_course.student_id, v_enrollment.year);
      IF v_exp->>'reason' = 'graduated' THEN
        RAISE EXCEPTION 'ALUMNO_EGRESADO: el estudiante % egresó y no puede matricularse en %',
          r_course.student_id, v_enrollment.year;
      END IF;

      IF NOT v_dry_run THEN
        UPDATE public.students
           SET curso = v_chosen_id,
               nivel = v_chosen.nivel::text,
               updated_at = now()
         WHERE id = r_course.student_id;
      END IF;
    END LOOP;
  END;

  FOR r_student IN
    SELECT es.student_id, s.curso
      FROM public.enrollment_students es
      LEFT JOIN public.students s ON s.id = es.student_id
     WHERE es.enrollment_id = p_enrollment_id
     ORDER BY es.student_id
  LOOP
    v_students := v_students + 1;

    IF v_has_approved THEN
      v_student_plan := v_approved.plans -> r_student.student_id::text;
      IF jsonb_typeof(v_student_plan) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'PLAN_STALE: student % is missing from the approved plan', r_student.student_id;
      END IF;
      v_student_cuotas := v_student_plan->'cuotas';
    ELSE
      v_student_plan := v_plans -> r_student.student_id::text;
      IF jsonb_typeof(v_student_plan) = 'object' THEN
        v_student_cuotas := v_student_plan->'cuotas';
      ELSIF v_cuotas IS NOT NULL THEN
        v_student_cuotas := v_cuotas;
      ELSE
        RAISE EXCEPTION 'PLAN_MISSING: no cuotas found for student %', r_student.student_id;
      END IF;
      IF jsonb_typeof(v_student_cuotas) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'PLAN_MISSING: no cuotas found for student %', r_student.student_id;
      END IF;
    END IF;

    PERFORM 1 FROM public.student_guardian sg
      WHERE sg.student_id = r_student.student_id AND sg.guardian_id = v_enrollment.guardian_id;
    IF NOT FOUND THEN
      IF v_is_staff THEN
        INSERT INTO public.student_guardian(student_id, guardian_id, is_primary)
        VALUES (r_student.student_id, v_enrollment.guardian_id, false)
        ON CONFLICT DO NOTHING;
      ELSE
        RAISE EXCEPTION 'MISSING_RELATION: student % is not linked with this guardian', r_student.student_id;
      END IF;
    END IF;

    v_method := v_student_plan->>'payment_method';
    v_student_created := 0;
    v_student_skipped := 0;

    IF v_dry_run THEN
      v_summary := v_summary || jsonb_build_object(
        'student_id', r_student.student_id,
        'items', (
          SELECT coalesce(jsonb_agg(jsonb_build_object(
            'numero_cuota', (c->>'numero')::int,
            'due_date', c->>'due_date',
            'amount', (c->>'amount')::numeric,
            'existed', false
          ) ORDER BY (c->>'numero')::int), '[]'::jsonb)
          FROM jsonb_array_elements(v_student_cuotas) AS c
        )
      );
    ELSE
      FOR r_cuota IN
        SELECT (c->>'numero')::int AS numero,
               (c->>'amount')::numeric AS amount,
               (c->>'due_date')::date AS due_date
          FROM jsonb_array_elements(v_student_cuotas) AS c
         ORDER BY (c->>'numero')::int
      LOOP
        INSERT INTO public.fee(
          student_id, guardian_id, amount, due_date, status, payment_method,
          owner_id, year_academico, numero_cuota, enrollment_id, meta, year
        ) VALUES (
          r_student.student_id, v_enrollment.guardian_id, r_cuota.amount, r_cuota.due_date, 'pending', v_method,
          v_enrollment.guardian_owner, v_enrollment.year, r_cuota.numero, p_enrollment_id,
          jsonb_build_object('source', 'finalize_enrollment', 'plan_source', v_source), v_enrollment.year
        )
        ON CONFLICT (student_id, year_academico, numero_cuota) DO NOTHING;

        IF FOUND THEN
          v_student_created := v_student_created + 1;
        ELSE
          v_student_skipped := v_student_skipped + 1;
        END IF;
      END LOOP;

      v_created := v_created + v_student_created;
      v_skipped := v_skipped + v_student_skipped;
      v_summary := v_summary || jsonb_build_object(
        'student_id', r_student.student_id,
        'created', v_student_created,
        'skipped', v_student_skipped
      );
    END IF;
  END LOOP;

  IF v_students = 0 THEN
    RAISE EXCEPTION 'NO_STUDENTS: enrollment has no students';
  END IF;
  IF v_has_approved AND (SELECT count(*) FROM jsonb_object_keys(v_approved.plans)) <> v_students THEN
    RAISE EXCEPTION 'PLAN_STALE: approved plan covers a different set of students';
  END IF;

  IF v_has_approved THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.enrollment_documents d
      WHERE d.enrollment_id = p_enrollment_id
        AND d.type = 'PRESTACION'
        AND d.plan_version_id = v_approved.id
    ) THEN
      RAISE EXCEPTION 'DOCUMENTS_MISSING: no contract document for the approved plan version';
    END IF;
  END IF;

  IF NOT v_dry_run THEN
    v_folio := 'ENR-' || v_enrollment.year || '-' || to_char(now(), 'YYYYMMDDHH24MISS')
      || '-' || substring(p_enrollment_id::text, 1, 8);

    UPDATE public.enrollments
       SET status = 'completed',
           updated_at = now(),
           meta = coalesce(meta, '{}'::jsonb)
             || jsonb_build_object('folio', v_folio, 'plan_source', v_source)
             || CASE WHEN v_has_approved
                     THEN jsonb_build_object('plan_version_id', v_approved.id, 'plan_version', v_approved.version)
                     ELSE '{}'::jsonb END
     WHERE id = p_enrollment_id;

    FOR r_student IN
      SELECT es.student_id, s.curso
        FROM public.enrollment_students es
        JOIN public.students s ON s.id = es.student_id
       WHERE es.enrollment_id = p_enrollment_id
    LOOP
      IF r_student.curso IS NOT NULL THEN
        INSERT INTO public.student_academic_records (
          student_id, curso_id, year_academico, fecha_inicio, estado, enrollment_id, created_by
        ) VALUES (
          r_student.student_id, r_student.curso, v_enrollment.year, current_date, 'activo', p_enrollment_id, v_uid
        )
        ON CONFLICT (student_id, year_academico) DO UPDATE
          SET curso_id = excluded.curso_id,
              enrollment_id = excluded.enrollment_id,
              updated_at = now(),
              updated_by = v_uid;
      END IF;
      UPDATE public.students
         SET estado_std = 'MATRICULADO',
             fecha_retiro = NULL,
             updated_at = now()
       WHERE id = r_student.student_id;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'confirmed', NOT v_dry_run,
    'created_charges', v_created,
    'skipped_duplicates', v_skipped,
    'students_count', v_students,
    'details', v_summary,
    'folio', v_folio,
    'year', v_enrollment.year,
    'plan_version_id', v_approved.id,
    'plan_version', v_approved.version,
    'plan_source', v_source
  );
END;
$function$;

DROP FUNCTION IF EXISTS public.list_guardian_students(uuid);

CREATE OR REPLACE FUNCTION public.list_guardian_students(p_guardian_id uuid, p_year integer DEFAULT NULL)
 RETURNS TABLE(student_id uuid, whole_name text, first_name text, apellido_paterno text, apellido_materno text, run text, curso_id uuid, curso_nombre text, estado_std text, other_enrollment_id uuid, other_enrollment_folio text, other_guardian_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_guardian_id IS NULL THEN
    RAISE EXCEPTION 'Guardian ID is required';
  END IF;
  IF NOT (
    public.is_staff()
    OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.id = p_guardian_id AND g.owner_id = auth.uid())
  ) THEN
    RAISE EXCEPTION 'Enrollment not accessible' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT s.id,
         coalesce(s.whole_name, concat_ws(' ', s.first_name, s.apellido_paterno, s.apellido_materno))::text,
         s.first_name,
         s.apellido_paterno,
         s.apellido_materno,
         s.run,
         s.curso,
         coalesce(c.nom_curso, s.curso::text)::text,
         s.estado_std,
         oe.id,
         coalesce(nullif(trim(oe.meta->>'folio'), ''), oe.id::text),
         coalesce(nullif(trim(concat_ws(' ', og.first_name, og.last_name)), ''), og.run)
    FROM public.student_guardian sg
    JOIN public.students s ON s.id = sg.student_id
    LEFT JOIN public.cursos c ON c.id = s.curso
    LEFT JOIN LATERAL (
      SELECT e.id, e.meta, e.guardian_id
        FROM public.enrollment_students es2
        JOIN public.enrollments e ON e.id = es2.enrollment_id
       WHERE es2.student_id = s.id
         AND p_year IS NOT NULL
         AND e.year = p_year
         AND e.status IN ('completed', 'approved')
         AND e.guardian_id <> p_guardian_id
       ORDER BY e.updated_at DESC
       LIMIT 1
    ) oe ON true
    LEFT JOIN public.guardians og ON og.id = oe.guardian_id
   WHERE sg.guardian_id = p_guardian_id
     AND coalesce(s.estado_std, 'ACTIVO') NOT IN ('RETIRADO', 'EGRESADO')
   ORDER BY coalesce(s.apellido_paterno, ''), coalesce(s.first_name, ''), s.id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.list_guardian_students(uuid, integer) TO authenticated, service_role;
