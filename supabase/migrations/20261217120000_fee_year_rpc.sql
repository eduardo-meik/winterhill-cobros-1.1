-- ============================================================================
-- get_fee_year: cuotas de un anio para la pantalla de Aranceles en una sola llamada.
--
-- Fase 2 (rendimiento): hoy Aranceles lee `fee` por PostgREST con RLS aplicado fila
-- por fila y PostgREST corta cada respuesta en ~1.000 filas, asi que un anio necesita
-- varias peticiones. Esta funcion SECURITY DEFINER:
--   * valida una sola vez que quien llama sea personal (la pantalla es StaffRoute);
--   * devuelve todas las filas del anio como un unico arreglo jsonb (una peticion
--     HTTP, sin tope de filas) ordenado por created_at, id;
--   * incrusta solo los campos de alumno y curso que usa la UI.
-- El indice (year_academico, created_at, id) sirve el filtro y el orden sin sort.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_fee_year_created ON public.fee (year_academico, created_at, id);

CREATE OR REPLACE FUNCTION public.get_fee_year(p_year integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'RLS_DENIED: solo el personal puede ver los aranceles' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(row_obj ORDER BY f.created_at ASC, f.id ASC), '[]'::jsonb)
    INTO v_rows
    FROM public.fee f
    LEFT JOIN public.students s ON s.id = f.student_id
    LEFT JOIN public.cursos c ON c.id = s.curso
   CROSS JOIN LATERAL (
     SELECT jsonb_build_object(
       'id', f.id,
       'student_id', f.student_id,
       'year_academico', f.year_academico,
       'numero_cuota', f.numero_cuota,
       'amount', f.amount,
       'due_date', f.due_date,
       'payment_date', f.payment_date,
       'status', f.status,
       'payment_method', f.payment_method,
       'num_boleta', f.num_boleta,
       'mov_bancario', f.mov_bancario,
       'notes', f.notes,
       'created_at', f.created_at,
       'institucion_financiera', f.institucion_financiera,
       'student', jsonb_build_object(
         'id', s.id,
         'first_name', s.first_name,
         'apellido_paterno', s.apellido_paterno,
         'apellido_materno', s.apellido_materno,
         'whole_name', s.whole_name,
         'run', s.run,
         'curso', CASE WHEN c.id IS NULL THEN NULL
                       ELSE jsonb_build_object('id', c.id, 'nom_curso', c.nom_curso) END
       )
     ) AS row_obj
   ) AS r
   WHERE f.year_academico = p_year;

  RETURN v_rows;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_fee_year(integer) TO authenticated, service_role;