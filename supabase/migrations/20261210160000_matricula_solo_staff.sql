-- ============================================================================
-- Matricula solo staff: revierte los campos de año del portal del apoderado.
-- guardian_portal_bootstrap vuelve a entregar solo la ultima matricula; el
-- portal no ofrece años futuros ni permite iniciar la matricula de 2027.
-- (finalize_enrollment conserva el curso esperado: ver 20261210150000)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guardian_portal_bootstrap(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_guardian guardians%rowtype;
  v_enrollment enrollments%rowtype;
  v_payload jsonb := '{}'::jsonb;
  v_current_year int := extract(year from now());
  v_guardian_id uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('guardian', null);
  END IF;

  IF auth.role() IS DISTINCT FROM 'service_role' AND p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Cannot access another user''s guardian portal'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_guardian
  FROM guardians
  WHERE owner_id = p_user_id
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1;

  IF FOUND THEN
    v_payload := v_payload || jsonb_build_object('guardian', to_jsonb(v_guardian));
  ELSE
    BEGIN
      v_guardian_id := public.ensure_guardian_for_user(p_user_id);
    EXCEPTION
      WHEN undefined_function THEN
        v_guardian_id := null;
      WHEN others THEN
        v_guardian_id := null;
    END;

    IF v_guardian_id IS NOT NULL THEN
      SELECT * INTO v_guardian FROM guardians WHERE id = v_guardian_id LIMIT 1;
    ELSE
      SELECT * INTO v_guardian
      FROM guardians
      WHERE owner_id = p_user_id
      ORDER BY updated_at DESC NULLS LAST
      LIMIT 1;
    END IF;

    IF FOUND THEN
      v_payload := v_payload || jsonb_build_object('guardian', to_jsonb(v_guardian));
    ELSE
      RETURN jsonb_build_object('guardian', null);
    END IF;
  END IF;

  v_payload := v_payload || jsonb_build_object(
    'students',
    coalesce(
      (
        SELECT jsonb_agg(row_to_json(s.*))
        FROM (
          SELECT
            sg.student_id AS id,
            st.whole_name,
            st.first_name,
            concat_ws(' ', st.apellido_paterno, st.apellido_materno) AS last_name,
            st.run,
            st.date_of_birth,
            st.genero,
            st.nombre_social,
            st.nacionalidad,
            st.direccion,
            st.comuna,
            NULL::text AS convive_con,
            st.curso AS curso_id,
            coalesce(c.nom_curso, st.curso::text) AS curso_label
          FROM student_guardian sg
          JOIN students st ON st.id = sg.student_id
          LEFT JOIN cursos c ON c.id = st.curso
          WHERE sg.guardian_id = v_guardian.id
        ) AS s
      ),
      '[]'::jsonb
    )
  );

  v_payload := v_payload || jsonb_build_object(
    'intake',
    (
      SELECT to_jsonb(gi)
      FROM guardian_intake_surveys gi
      WHERE gi.guardian_id = v_guardian.id
      ORDER BY gi.updated_at DESC NULLS LAST
      LIMIT 1
    )
  );

  SELECT * INTO v_enrollment
  FROM enrollments e
  WHERE e.guardian_id = v_guardian.id
  ORDER BY e.updated_at DESC NULLS LAST
  LIMIT 1;

  IF FOUND THEN
    v_payload := v_payload || jsonb_build_object('enrollment', to_jsonb(v_enrollment));
    v_payload := v_payload || jsonb_build_object(
      'enrollment_student_ids',
      coalesce(
        (SELECT jsonb_agg(es.student_id) FROM enrollment_students es WHERE es.enrollment_id = v_enrollment.id),
        '[]'::jsonb
      )
    );
    v_payload := v_payload || jsonb_build_object(
      'enrollment_documents',
      coalesce(
        (SELECT jsonb_agg(row_to_json(ed.*)) FROM enrollment_documents ed WHERE ed.enrollment_id = v_enrollment.id),
        '[]'::jsonb
      )
    );
  ELSE
    v_payload := v_payload || jsonb_build_object('enrollment', null, 'enrollment_student_ids', '[]'::jsonb, 'enrollment_documents', '[]'::jsonb);
  END IF;

  v_payload := v_payload || jsonb_build_object(
    'fees',
    coalesce(
      (
        SELECT jsonb_agg(row_to_json(f.*))
        FROM fee f
        WHERE f.student_id IN (
          SELECT sg.student_id FROM student_guardian sg WHERE sg.guardian_id = v_guardian.id
        )
        AND coalesce(f.year_academico, cast(extract(year from f.due_date) AS int), v_current_year) >= v_current_year - 2
      ),
      '[]'::jsonb
    )
  );

  RETURN v_payload;
END;
$function$;
