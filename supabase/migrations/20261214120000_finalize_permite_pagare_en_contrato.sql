-- El wizard de matricula ya no crea un documento PAGARE separado: cuando la forma
-- de pago es Pagare, el pagare va como anexo dentro del contrato PRESTACION
-- (renderPrestacionWithAnnex ... annex: 'pagare'). La validacion exigia un
-- documento PAGARE% vinculado a la version del plan, cosa que ningun flujo
-- escribe, asi que toda matricula con forma de pago PAGARE fallaba al finalizar
-- con DOCUMENTS_MISSING.
--
-- Se conserva la exigencia del contrato PRESTACION vinculado a la version aprobada.
---- ============================================================================
-- finalize_enrollment: curso esperado cuando no se envia curso explicito
--   Si el alumno no trae curso en p_options.student_courses, se aplica el
--   curso esperado en el ano destino conservando la seccion anterior. El
--   wizard de staff sigue validando el curso que envia.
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

  -- ── Curso por alumno: validación de promoción/repitencia y actualización ──
  -- p_options->'student_courses' = { "<student_id>": "<curso_id>" } (wizard de matrícula).
  -- El curso previo sale de students.curso: student_academic_records tiene filas
  -- inconsistentes y no sirve como fuente de verdad.
  DECLARE
    r_course RECORD;
    v_prior RECORD;
    v_chosen RECORD;
    v_chosen_id uuid;
    v_exp jsonb;
    v_exp_nivel int;
    v_exp_cod int;
    v_exp_reason text;
  BEGIN
    FOR r_course IN
      SELECT es.student_id, s.curso AS current_curso_id
        FROM public.enrollment_students es
        JOIN public.students s ON s.id = es.student_id
       WHERE es.enrollment_id = p_enrollment_id
       ORDER BY es.student_id
    LOOP
      v_chosen_id := NULLIF(p_options->'student_courses'->>r_course.student_id::text, '')::uuid;

      v_prior := NULL;
      SELECT c.year_academico, c.letra_curso INTO v_prior
        FROM public.cursos c
       WHERE c.id = r_course.current_curso_id;

      -- Sin curso previo (ingreso nuevo) o ya movido al año destino: nada que validar.
      IF v_prior IS NULL THEN
        CONTINUE;
      END IF;
      IF v_prior.year_academico = v_enrollment.year THEN
        CONTINUE;
      END IF;

      -- Sin curso explicito (portal del apoderado) se aplica el curso esperado,
      -- conservando la seccion anterior cuando existe en el ano destino.
      IF v_chosen_id IS NULL THEN
        v_exp := public.get_student_expected_course(r_course.student_id, v_enrollment.year);
        SELECT c.id INTO v_chosen_id
          FROM public.cursos c
         WHERE c.year_academico = v_enrollment.year
           AND c.nivel = (v_exp->'expected'->>'nivel')::int
           AND c.cod_curso = (v_exp->'expected'->>'cod_curso')::int
         ORDER BY (c.letra_curso IS NOT DISTINCT FROM v_prior.letra_curso) DESC, c.letra_curso
         LIMIT 1;
        IF v_chosen_id IS NULL THEN
          RAISE EXCEPTION 'CURSO_FALTANTE: el estudiante % no tiene curso seleccionado para %',
            r_course.student_id, v_enrollment.year;
        END IF;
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
      v_exp_reason := v_exp->>'reason';
      v_exp_nivel := (v_exp->'expected'->>'nivel')::int;
      v_exp_cod := (v_exp->'expected'->>'cod_curso')::int;

      IF v_exp_nivel IS NULL OR v_exp_cod IS NULL THEN
        IF v_exp_reason = 'graduated' THEN
          RAISE EXCEPTION 'ALUMNO_EGRESADO: el estudiante % egresó y no puede matricularse en %',
            r_course.student_id, v_enrollment.year;
        END IF;
      ELSIF v_chosen.nivel IS DISTINCT FROM v_exp_nivel
         OR v_chosen.cod_curso IS DISTINCT FROM v_exp_cod THEN
        RAISE EXCEPTION 'CURSO_INVALIDO: el estudiante % debe matricularse en nivel % curso % (%, repite=%) y no en nivel % curso %',
          r_course.student_id, v_exp_nivel, v_exp_cod, v_exp_reason, (v_exp->>'repite'),
          v_chosen.nivel, v_chosen.cod_curso;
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
         SET estado_std = 'MATRICULADO', updated_at = now()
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

GRANT EXECUTE ON FUNCTION public.finalize_enrollment(uuid, jsonb) TO authenticated;
