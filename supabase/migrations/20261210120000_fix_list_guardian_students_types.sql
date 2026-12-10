-- `list_guardian_students` fallaba en producción con
-- "structure of query does not match function result type": `cursos.nom_curso` es
-- varchar y `coalesce(varchar, text)` devuelve varchar, no el `text` que declara la
-- tabla de retorno. PL/pgSQL exige coincidencia exacta en RETURN QUERY.
CREATE OR REPLACE FUNCTION public.list_guardian_students(p_guardian_id uuid)
RETURNS TABLE (
  student_id uuid,
  whole_name text,
  first_name text,
  apellido_paterno text,
  apellido_materno text,
  run text,
  curso_id uuid,
  curso_nombre text,
  estado_std text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
         s.estado_std
    FROM public.student_guardian sg
    JOIN public.students s ON s.id = sg.student_id
    LEFT JOIN public.cursos c ON c.id = s.curso
   WHERE sg.guardian_id = p_guardian_id
   ORDER BY coalesce(s.apellido_paterno, ''), coalesce(s.first_name, ''), s.id;
END;
$$;

REVOKE ALL ON FUNCTION public.list_guardian_students(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_guardian_students(uuid) TO authenticated;
