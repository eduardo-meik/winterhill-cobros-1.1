-- ============================================================================
-- set_student_prioritario: deja la condicion anual como unica fuente
-- Ademas de anular las cuotas impagas del año y actualizar el convenio, ahora
-- escribe la condicion en la matricula de ese año
-- (enrollments.meta.per_student_economic[<alumno>].prioritario), que es la
-- fuente que leen el plan de pago, los documentos y la vista de consistencia.
-- Asi la condicion no puede quedar marcada en una tabla y no en otra.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_student_prioritario(
  p_student_id uuid,
  p_year int,
  p_prioritario boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exempted int := 0;
  v_total numeric := 0;
  v_enrollments int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'RLS_DENIED: solo el equipo del colegio puede cambiar la condicion del alumno'
      USING ERRCODE = '42501';
  END IF;
  IF p_student_id IS NULL OR p_year IS NULL THEN
    RAISE EXCEPTION 'PARAMETROS_INVALIDOS: se requiere alumno y año';
  END IF;

  -- Condicion anual en la matricula del año (fuente unica).
  WITH objetivo AS (
    UPDATE public.enrollments e
       SET meta = jsonb_set(
             coalesce(e.meta, '{}'::jsonb),
             '{per_student_economic}',
             coalesce(e.meta->'per_student_economic', '{}'::jsonb) || jsonb_build_object(
               p_student_id::text,
               coalesce(e.meta->'per_student_economic'->(p_student_id::text), '{}'::jsonb)
                 || jsonb_build_object('prioritario', p_prioritario)
             ),
             true
           ),
           updated_at = now()
     WHERE e.year = p_year
       AND e.guardian_id IN (
         SELECT sg.guardian_id FROM public.student_guardian sg WHERE sg.student_id = p_student_id
       )
    RETURNING 1
  )
  SELECT count(*) INTO v_enrollments FROM objetivo;

  IF p_prioritario THEN
    UPDATE public.students
       SET categoria_social = 'PRIORITARIA',
           updated_at = now()
     WHERE id = p_student_id;

    WITH anuladas AS (
      UPDATE public.fee f
         SET status = 'cancelled',
             updated_at = now(),
             meta = coalesce(f.meta, '{}'::jsonb) || jsonb_build_object(
               'exencion', 'prioritario',
               'exencion_at', now(),
               'exencion_by', v_uid,
               'exencion_year', p_year
             )
       WHERE f.student_id = p_student_id
         AND coalesce(f.year_academico, extract(year from f.due_date)::int) = p_year
         AND f.status IN ('pending','overdue')
      RETURNING f.amount
    )
    SELECT count(*), coalesce(sum(amount), 0) INTO v_exempted, v_total FROM anuladas;
  END IF;

  RETURN jsonb_build_object(
    'student_id', p_student_id,
    'year', p_year,
    'prioritario', p_prioritario,
    'enrollments_updated', v_enrollments,
    'exempted_fees', v_exempted,
    'exempted_total', v_total
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.set_student_prioritario(uuid, int, boolean) TO authenticated;
