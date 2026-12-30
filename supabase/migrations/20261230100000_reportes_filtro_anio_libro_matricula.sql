-- ============================================================================
-- Reportes (2026-12-30) - Filtro de año del Libro de Matrícula.
--
-- generate_libro_matricula_report filtraba p_year con
--   e.year = v_year OR cursos.year_academico = v_year
-- donde cursos es el curso ACTUAL del alumno (students.curso), no el del año de
-- la matrícula. Por eso p_year devolvía matrículas de otros años mezcladas:
--   p_year='2026' -> 554 filas (486 de 2026 + 68 de 2025/2024/2027)
--   p_year='2027' -> 722 filas (411 de 2027 + 311 de otros)
--   p_year='2025' ->  10 filas (9 de 2025 + 1 de otro)
-- Ahora se filtra por el mismo valor que expone la columna year_matricula:
--   COALESCE(e.year, EXTRACT(YEAR FROM e.created_at)::INTEGER)
-- Se mantienen las guardas de autorización (is_staff) y el search_path de la
-- Fase 1b; sólo cambia la condición del año. Resultado esperado:
--   2025 -> 9, 2026 -> 486, 2027 -> 411, NULL -> 907.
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
    (v_year IS NULL OR COALESCE(e.year, EXTRACT(YEAR FROM e.created_at)::INTEGER) = v_year)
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
    (
      v_year IS NULL
      OR COALESCE(e.year, EXTRACT(YEAR FROM e.created_at)::INTEGER) = v_year
    )
    AND (v_estado IS NULL OR s.estado_std = v_estado)
    AND (v_status IS NULL OR e.status = v_status)
  
  ORDER BY e.created_at ASC, c.nivel, c.nom_curso, s.apellido_paterno, s.apellido_materno, s.first_name;
END;
$function$;

-- Verificación estructural (los conteos por año se verifican en el script de
-- aplicación dentro de la misma transacción, con rol authenticated).
DO $$
DECLARE
  v int;
BEGIN
  SELECT count(*) INTO v
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'generate_libro_matricula_report'
    AND pg_get_functiondef(p.oid) LIKE '%c.year_academico% = v_year%';
  IF v <> 0 THEN
    RAISE EXCEPTION 'generate_libro_matricula_report sigue filtrando por el curso actual del alumno (% funciones)', v;
  END IF;

  SELECT count(*) INTO v
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'generate_libro_matricula_report'
    AND pg_get_functiondef(p.oid) LIKE '%COALESCE(e.year, EXTRACT(YEAR FROM e.created_at)::INTEGER) = v_year%'
    AND pg_get_functiondef(p.oid) LIKE '%Solo personal autorizado puede generar el libro de matricula%';
  IF v <> 2 THEN
    RAISE EXCEPTION 'Se esperaban 2 sobrecargas con el filtro y la guarda corregidos, hay %', v;
  END IF;

  RAISE NOTICE 'Filtro de año de generate_libro_matricula_report corregido en ambas sobrecargas.';
END $$;

COMMIT;
