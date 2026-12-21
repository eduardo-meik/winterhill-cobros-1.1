-- ============================================================================
-- Advisors Supabase (2026-12-20) - Fase 1b: guardas de autorizacion dentro de
-- las funciones SECURITY DEFINER que usa el frontend.
--
-- Tras la Fase 1 estas funciones quedaron ejecutables por authenticated porque
-- el frontend las usa, pero no verificaban quien llama:
--   * generate_libro_matricula_report (2 sobrecargas): solo staff.
--   * get_student_promotion_suggestion: solo staff.
--   * get_user_profile: el propio usuario o staff.
--   * get_guardian_outstanding_debt: staff o el apoderado dueno de la ficha.
-- El cuerpo se mantiene identico al de produccion (exportado con
-- pg_get_functiondef); solo se agrega la guarda al inicio y, en
-- get_guardian_outstanding_debt, se pasa de LANGUAGE sql a plpgsql para poder
-- lanzar el error.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.generate_libro_matricula_report(p_year integer DEFAULT NULL::integer, p_estado character varying DEFAULT NULL::character varying, p_status character varying DEFAULT NULL::character varying)
 RETURNS TABLE(numero_correlativo bigint, year_matricula integer, fecha_matricula timestamp with time zone, nivel text, curso text, nombres text, apellido_paterno text, apellido_materno text, run_estudiante text, fecha_nac_estudiante text, nacionalidad text, genero_estudiante text, con_quien_vive text, direccion_estudiante text, comuna_estudiante text, repite_curso text, institucion_procedencia text, nombre_apoderado text, apellido_paterno_apoderado text, apellido_materno_apoderado text, relacion_apoderado text, fecha_nac_apoderado text, run_apoderado text, nivel_educacional_apoderado text, direccion_apoderado text, comuna_apoderado text, email_apoderado text, telefono_apoderado text, nombre_apoderado_secundario text, run_apoderado_secundario text, fecha_nac_apoderado_secundario text, telefono_apoderado_secundario text, email_apoderado_secundario text, fecha_retiro text, motivo_retiro text, condicion text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_year INTEGER;
  v_estado VARCHAR;
  v_status VARCHAR;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Solo personal autorizado puede generar el libro de matricula' USING ERRCODE = '42501';
  END IF;
  -- Sanitize parameters
  v_year := NULLIF(p_year, 0);
  v_estado := NULLIF(TRIM(p_estado), '');
  v_status := NULLIF(TRIM(p_status), '');

  RETURN QUERY
  SELECT
    -- Numeración y fecha de matrícula
    ROW_NUMBER() OVER (ORDER BY e.created_at ASC)::BIGINT,
    COALESCE(
      CASE WHEN e.year IS NOT NULL AND e.year > 0 THEN e.year 
           ELSE EXTRACT(YEAR FROM e.created_at)::INTEGER 
      END,
      EXTRACT(YEAR FROM CURRENT_DATE)::INTEGER
    ),
    e.created_at,
    
    -- Curso info
    COALESCE(c.nivel, '')::TEXT,
    COALESCE(c.nom_curso, '')::TEXT,
    
    -- Estudiante
    COALESCE(s.first_name, '')::TEXT AS nombres,
    COALESCE(s.apellido_paterno, '')::TEXT,
    COALESCE(s.apellido_materno, '')::TEXT,
    COALESCE(s.run, '')::TEXT,
    COALESCE(TO_CHAR(s.date_of_birth, 'DD/MM/YYYY'), '')::TEXT,
    UPPER(COALESCE(s.nacionalidad, 'CHILENA'))::TEXT,
    COALESCE(s.genero, '')::TEXT,
    COALESCE(s.con_quien_vive, '')::TEXT,
    COALESCE(s.direccion, '')::TEXT,
    COALESCE(s.comuna, '')::TEXT,
    CASE WHEN COALESCE(s.repite_curso_actual, 'No') ILIKE 'si%' THEN 'Sí' ELSE 'No' END::TEXT,
    COALESCE(s.institucion_procedencia, '')::TEXT,
    
    -- Apoderado principal
    COALESCE(g1.first_name, '')::TEXT,
    COALESCE(g1.apellido_paterno, '')::TEXT,
    COALESCE(g1.apellido_materno, '')::TEXT,
    COALESCE(g1.relationship_type, '')::TEXT,
    COALESCE(TO_CHAR(g1.date_of_birth, 'DD/MM/YYYY'), '')::TEXT,
    COALESCE(g1.run, '')::TEXT,
    COALESCE(g1.nivel_educacional, '')::TEXT,
    COALESCE(g1.address, '')::TEXT,
    COALESCE(g1.comuna, '')::TEXT,
    COALESCE(g1.email, '')::TEXT,
    COALESCE(g1.phone, '')::TEXT,
    
    -- Apoderado secundario
    COALESCE(g2.first_name || ' ' || COALESCE(g2.apellido_paterno, '') || ' ' || COALESCE(g2.apellido_materno, ''), '')::TEXT,
    COALESCE(g2.run, '')::TEXT,
    COALESCE(TO_CHAR(g2.date_of_birth, 'DD/MM/YYYY'), '')::TEXT,
    COALESCE(g2.phone, '')::TEXT,
    COALESCE(g2.email, '')::TEXT,
    
    -- Retiro
    COALESCE(TO_CHAR(s.fecha_retiro, 'DD/MM/YYYY'), '')::TEXT,
    COALESCE(s.motivo_retiro, '')::TEXT,
    
    -- Condición
    CASE 
      WHEN s.estado_std = 'PRE_MATRICULADO' THEN 'Matrícula en proceso'
      WHEN s.estado_std = 'MATRICULADO' THEN 'Confirmado para año escolar'
      WHEN s.estado_std = 'ACTIVO' THEN 'Cursando'
      WHEN s.estado_std = 'RETIRADO' THEN 'Retirado'
      ELSE COALESCE(s.estado_std, '')
    END::TEXT
    
  FROM public.students s
  
  -- Vincular con enrollment para filtrar por fecha de matrícula
  INNER JOIN public.enrollment_students es ON s.id = es.student_id
  INNER JOIN public.enrollments e ON es.enrollment_id = e.id
  
  LEFT JOIN public.cursos c ON s.curso = c.id
  
  -- Apoderado principal (titular o primary)
  LEFT JOIN LATERAL (
    SELECT g.*, sg.guardian_role
    FROM public.student_guardian sg
    JOIN public.guardians g ON sg.guardian_id = g.id
    WHERE sg.student_id = s.id
      AND (sg.is_primary = true OR sg.guardian_role = 'titular')
    ORDER BY sg.is_primary DESC NULLS LAST, sg.created_at ASC
    LIMIT 1
  ) g1 ON true
  
  -- Apoderado secundario (suplente)
  LEFT JOIN LATERAL (
    SELECT g.*, sg.guardian_role
    FROM public.student_guardian sg
    JOIN public.guardians g ON sg.guardian_id = g.id
    WHERE sg.student_id = s.id
      AND sg.is_primary = false
      AND (sg.guardian_role = 'suplente' OR sg.guardian_role IS NULL)
    ORDER BY sg.created_at ASC
    LIMIT 1
  ) g2 ON true
  
  WHERE 
    (v_year IS NULL OR e.year = v_year OR (c.year_academico IS NOT NULL AND c.year_academico = v_year))
    AND (v_estado IS NULL OR s.estado_std = v_estado)
    AND (v_status IS NULL OR e.status = v_status)
  
  ORDER BY e.created_at ASC, c.nivel, c.nom_curso, s.apellido_paterno, s.apellido_materno, s.first_name;
END;
$function$;

CREATE OR REPLACE FUNCTION public.generate_libro_matricula_report(p_year text DEFAULT NULL::text, p_estado character varying DEFAULT NULL::character varying, p_enrollment_status character varying DEFAULT NULL::character varying)
 RETURNS TABLE(numero_correlativo bigint, year_matricula integer, fecha_matricula timestamp with time zone, nivel text, curso text, nombres text, apellido_paterno text, apellido_materno text, run_estudiante text, fecha_nac_estudiante text, nacionalidad text, genero_estudiante text, con_quien_vive text, direccion_estudiante text, comuna_estudiante text, repite_curso text, institucion_procedencia text, nombre_apoderado text, apellido_paterno_apoderado text, apellido_materno_apoderado text, relacion_apoderado text, fecha_nac_apoderado text, run_apoderado text, nivel_educacional_apoderado text, direccion_apoderado text, comuna_apoderado text, email_apoderado text, telefono_apoderado text, nombre_apoderado_secundario text, run_apoderado_secundario text, fecha_nac_apoderado_secundario text, telefono_apoderado_secundario text, email_apoderado_secundario text, fecha_retiro text, motivo_retiro text, condicion text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_year INTEGER;
  v_estado VARCHAR;
  v_status VARCHAR;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Solo personal autorizado puede generar el libro de matricula' USING ERRCODE = '42501';
  END IF;
  -- p_year llega como texto: convertir solo si es año válido YYYY
  v_year := CASE
    WHEN p_year IS NULL THEN NULL
    WHEN btrim(p_year) ~ '^[0-9]{4}$' THEN btrim(p_year)::int
    ELSE NULL
  END;

  v_estado := NULLIF(TRIM(COALESCE(p_estado, '')), '');
  v_status := NULLIF(TRIM(COALESCE(p_enrollment_status, '')), '');

  RETURN QUERY
  SELECT
    -- Numeración correlativa por orden de matrícula
    ROW_NUMBER() OVER (ORDER BY e.created_at ASC)::BIGINT,
    COALESCE(e.year, EXTRACT(YEAR FROM e.created_at)::INTEGER)::INTEGER,
    e.created_at,
    
    -- Curso (nivel convertido a texto descriptivo para separar Básica/Media)
    CASE 
      WHEN c.nivel BETWEEN 100 AND 199 THEN 'Enseñanza Básica'
      WHEN c.nivel BETWEEN 300 AND 399 THEN 'Enseñanza Media'
      ELSE COALESCE(c.nivel::text, '')
    END::TEXT AS nivel,
    COALESCE(c.nom_curso, '')::TEXT,

    -- Estudiante
    COALESCE(s.first_name, '')::TEXT AS nombres,
    COALESCE(s.apellido_paterno, '')::TEXT,
    COALESCE(s.apellido_materno, '')::TEXT,
    COALESCE(s.run, '')::TEXT,
    COALESCE(TO_CHAR(s.date_of_birth, 'DD/MM/YYYY'), '')::TEXT,
    UPPER(COALESCE(s.nacionalidad, 'CHILENA'))::TEXT,
    COALESCE(s.genero, '')::TEXT,
    COALESCE(s.con_quien_vive, '')::TEXT,
    COALESCE(s.direccion, '')::TEXT,
    COALESCE(s.comuna, '')::TEXT,
    CASE WHEN COALESCE(s.repite_curso_actual, 'No') ILIKE 'si%' THEN 'Sí' ELSE 'No' END::TEXT,
    COALESCE(s.institucion_procedencia, '')::TEXT,

    -- Apoderado principal
    COALESCE(g1.first_name, '')::TEXT,
    COALESCE(g1.apellido_paterno, '')::TEXT,
    COALESCE(g1.apellido_materno, '')::TEXT,
    COALESCE(g1.relationship_type, '')::TEXT,
    COALESCE(TO_CHAR(g1.date_of_birth, 'DD/MM/YYYY'), '')::TEXT,
    COALESCE(g1.run, '')::TEXT,
    COALESCE(g1.nivel_educacional, '')::TEXT,
    COALESCE(g1.address, '')::TEXT,
    COALESCE(g1.comuna, '')::TEXT,
    COALESCE(g1.email, '')::TEXT,
    COALESCE(g1.phone, '')::TEXT,

    -- Apoderado secundario
    COALESCE(g2.first_name || ' ' || COALESCE(g2.apellido_paterno, '') || ' ' || COALESCE(g2.apellido_materno, ''), '')::TEXT,
    COALESCE(g2.run, '')::TEXT,
    COALESCE(TO_CHAR(g2.date_of_birth, 'DD/MM/YYYY'), '')::TEXT,
    COALESCE(g2.phone, '')::TEXT,
    COALESCE(g2.email, '')::TEXT,

    -- Retiro
    COALESCE(TO_CHAR(s.fecha_retiro, 'DD/MM/YYYY'), '')::TEXT,
    COALESCE(s.motivo_retiro, '')::TEXT,

    -- Condición/Estado
    CASE
      WHEN s.estado_std = 'PRE_MATRICULADO' THEN 'Matrícula en proceso'
      WHEN s.estado_std = 'MATRICULADO' THEN 'Confirmado para año escolar'
      WHEN s.estado_std = 'ACTIVO' THEN 'Cursando'
      WHEN s.estado_std = 'RETIRADO' THEN 'Retirado'
      ELSE COALESCE(s.estado_std, '')
    END::TEXT

  FROM public.students s
  INNER JOIN public.enrollment_students es ON s.id = es.student_id
  INNER JOIN public.enrollments e ON es.enrollment_id = e.id
  LEFT JOIN public.cursos c ON s.curso = c.id
  
  -- Apoderado principal (titular o primary)
  LEFT JOIN LATERAL (
    SELECT 
      g.first_name,
      g.last_name AS apellido_paterno,
      ''::text AS apellido_materno,
      g.relationship_type,
      g.date_of_birth,
      g.run,
      g.nivel_educacional,
      g.address,
      g.comuna,
      g.email,
      g.phone,
      sg.guardian_role
    FROM public.student_guardian sg
    JOIN public.guardians g ON sg.guardian_id = g.id
    WHERE sg.student_id = s.id
      AND (sg.is_primary = true OR sg.guardian_role = 'titular')
    ORDER BY sg.is_primary DESC NULLS LAST, sg.created_at ASC
    LIMIT 1
  ) g1 ON true
  
  -- Apoderado secundario (suplente)
  LEFT JOIN LATERAL (
    SELECT 
      g.first_name,
      g.last_name AS apellido_paterno,
      ''::text AS apellido_materno,
      g.date_of_birth,
      g.run,
      g.phone,
      g.email,
      sg.guardian_role
    FROM public.student_guardian sg
    JOIN public.guardians g ON sg.guardian_id = g.id
    WHERE sg.student_id = s.id
      AND sg.is_primary = false
      AND (sg.guardian_role = 'suplente' OR sg.guardian_role IS NULL)
    ORDER BY sg.created_at ASC
    LIMIT 1
  ) g2 ON true
  
  WHERE
    -- FIX CRÍTICO: comparar year_academico como TEXT (sin cast a int)
    -- para evitar 22P02 con valores vacíos o inválidos
    (
      v_year IS NULL
      OR e.year = v_year
      OR NULLIF(btrim(c.year_academico::text), '') = v_year::text
    )
    AND (v_estado IS NULL OR s.estado_std = v_estado)
    AND (v_status IS NULL OR e.status = v_status)
  
  ORDER BY e.created_at ASC, c.nivel, c.nom_curso, s.apellido_paterno, s.apellido_materno, s.first_name;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_student_promotion_suggestion(p_student_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_current_curso RECORD;
  v_next_curso RECORD;
  v_current_year int;
  v_next_year int;
  v_next_nom_curso text;
  v_grade int;
  v_category text;  -- BASICO or MEDIO
  v_letra text;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Solo personal autorizado puede consultar sugerencias de promocion' USING ERRCODE = '42501';
  END IF;
  v_current_year := EXTRACT(YEAR FROM CURRENT_DATE)::int;
  v_next_year := v_current_year + 1;

  -- Get the student's current curso
  SELECT c.id, c.nom_curso, c.nivel, c.letra_curso, c.year_academico
    INTO v_current_curso
    FROM public.students s
    JOIN public.cursos c ON c.id = s.curso
   WHERE s.id = p_student_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'student_id', p_student_id,
      'suggestion', NULL,
      'reason', 'Student has no current curso assigned'
    );
  END IF;

  -- Parse nom_curso: e.g. "3° BASICO A" → grade=3, category=BASICO, letra=A
  v_grade    := (regexp_match(v_current_curso.nom_curso, '^(\d+)°'))[1]::int;
  v_category := (regexp_match(v_current_curso.nom_curso, '° (\w+)'))[1];
  v_letra    := COALESCE(v_current_curso.letra_curso,
                  (regexp_match(v_current_curso.nom_curso, '\s([A-Z])$'))[1]);

  IF v_grade IS NULL OR v_category IS NULL THEN
    RETURN jsonb_build_object(
      'student_id', p_student_id,
      'current_curso', jsonb_build_object(
        'id', v_current_curso.id,
        'nom_curso', v_current_curso.nom_curso,
        'nivel', v_current_curso.nivel,
        'year', v_current_curso.year_academico
      ),
      'suggestion', NULL,
      'reason', format('Cannot parse nom_curso: %s', v_current_curso.nom_curso)
    );
  END IF;

  -- Determine next course name
  IF v_category = 'BASICO' AND v_grade < 8 THEN
    v_next_nom_curso := format('%s° BASICO %s', v_grade + 1, v_letra);
  ELSIF v_category = 'BASICO' AND v_grade = 8 THEN
    v_next_nom_curso := format('1° MEDIO %s', v_letra);
  ELSIF v_category = 'MEDIO' AND v_grade < 4 THEN
    v_next_nom_curso := format('%s° MEDIO %s', v_grade + 1, v_letra);
  ELSIF v_category = 'MEDIO' AND v_grade = 4 THEN
    RETURN jsonb_build_object(
      'student_id', p_student_id,
      'current_curso', jsonb_build_object(
        'id', v_current_curso.id,
        'nom_curso', v_current_curso.nom_curso,
        'nivel', v_current_curso.nivel,
        'year', v_current_curso.year_academico
      ),
      'suggestion', NULL,
      'reason', 'Student is in final year (4° MEDIO) — graduating'
    );
  ELSE
    RETURN jsonb_build_object(
      'student_id', p_student_id,
      'current_curso', jsonb_build_object(
        'id', v_current_curso.id,
        'nom_curso', v_current_curso.nom_curso,
        'nivel', v_current_curso.nivel,
        'year', v_current_curso.year_academico
      ),
      'suggestion', NULL,
      'reason', format('Unrecognized course pattern: %s', v_current_curso.nom_curso)
    );
  END IF;

  -- Find the next curso in the next academic year
  SELECT c.id, c.nom_curso, c.nivel, c.year_academico
    INTO v_next_curso
    FROM public.cursos c
   WHERE c.year_academico = v_next_year
     AND c.nom_curso = v_next_nom_curso
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'student_id', p_student_id,
      'current_curso', jsonb_build_object(
        'id', v_current_curso.id,
        'nom_curso', v_current_curso.nom_curso,
        'nivel', v_current_curso.nivel,
        'year', v_current_curso.year_academico
      ),
      'suggestion', NULL,
      'reason', format('No curso found for %s in year %s', v_next_nom_curso, v_next_year)
    );
  END IF;

  RETURN jsonb_build_object(
    'student_id', p_student_id,
    'current_curso', jsonb_build_object(
      'id', v_current_curso.id,
      'nom_curso', v_current_curso.nom_curso,
      'nivel', v_current_curso.nivel,
      'year', v_current_curso.year_academico
    ),
    'suggestion', jsonb_build_object(
      'id', v_next_curso.id,
      'nom_curso', v_next_curso.nom_curso,
      'nivel', v_next_curso.nivel,
      'year', v_next_curso.year_academico
    ),
    'reason', 'Promotion suggested based on level sequence'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_profile(user_id uuid)
 RETURNS TABLE(id uuid, email text, full_name text, role text, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF user_id IS DISTINCT FROM auth.uid() AND NOT public.is_staff() THEN
    RAISE EXCEPTION 'No autorizado para consultar el perfil de otro usuario' USING ERRCODE = '42501';
  END IF;
    RETURN QUERY
    SELECT 
        p.id,
        p.email,
        p.full_name,
        p.role,
        p.created_at,
        p.updated_at
    FROM profiles p
    WHERE p.id = user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_guardian_outstanding_debt(guardian_id uuid, p_year integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT (
    public.is_staff()
    OR EXISTS (
      SELECT 1 FROM public.guardians g
       WHERE g.id = get_guardian_outstanding_debt.guardian_id
         AND g.owner_id = auth.uid()
    )
  ) THEN
    RAISE EXCEPTION 'No autorizado para consultar la deuda de este apoderado' USING ERRCODE = '42501';
  END IF;

  RETURN (
    with direct as (
      select id, student_id, guardian_id, amount, due_date, status, year_academico, numero_cuota
      from fee
      where guardian_id = get_guardian_outstanding_debt.guardian_id
        and status in ('pending','overdue')
        and coalesce(es_beca, false) = false
    ),
    sg as (
      select student_id
      from student_guardian
      where guardian_id = get_guardian_outstanding_debt.guardian_id
    ),
    candidates as (
      select * from direct
      union
      select f.id, f.student_id, f.guardian_id, f.amount, f.due_date, f.status, f.year_academico, f.numero_cuota
      from fee f
      join sg on sg.student_id = f.student_id
      where f.status in ('pending','overdue')
        and coalesce(f.es_beca, false) = false
    ),
    all_fees as (
      select c.*
      from candidates c
      where not (c.due_date is not null and c.due_date > current_date)
        and not (
          p_year is not null
          and coalesce(c.year_academico, extract(year from c.due_date)::int) = p_year
        )
        and not exists (
          select 1
          from enrollment_students es
          join enrollments e on e.id = es.enrollment_id
          where es.student_id = c.student_id
            and e.year = coalesce(c.year_academico, extract(year from c.due_date)::int)
            and e.status in ('completed','approved')
            and (
              coalesce(nullif(e.meta->'per_student_economic'->es.student_id::text->>'cantidad_cuotas', '')::numeric, -1) = 0
              or (
                coalesce((e.meta->>'prioritario')::boolean, false)
                and coalesce(nullif(e.meta->>'cantidad_cuotas', '')::numeric, -1) = 0
              )
            )
        )
    )
    select jsonb_build_object(
      'total', coalesce(sum(a.amount), 0),
      'items', coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', a.id,
            'student_id', a.student_id,
            'student_name', coalesce(
              nullif(trim(st.whole_name), ''),
              nullif(trim(concat_ws(' ', st.first_name, st.apellido_paterno, st.apellido_materno)), '')
            ),
            'guardian_id', a.guardian_id,
            'amount', a.amount,
            'due_date', a.due_date,
            'status', a.status,
            'year_academico', a.year_academico,
            'numero_cuota', a.numero_cuota
          )
          order by a.student_id, a.year_academico, a.numero_cuota
        ),
        '[]'::jsonb
      )
    )
    from all_fees a
    left join students st on st.id = a.student_id
  );
END;
$function$;

COMMIT;
