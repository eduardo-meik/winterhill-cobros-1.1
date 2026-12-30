-- ============================================================================
-- set_student_prioritario: no eximir un año que ya tiene cuotas pagadas sin
-- confirmacion explicita.
--
-- Contexto: el 11-dic-2026 la migracion 20261211240000 eximio 2026 a 10 alumnos
-- usando students.categoria_social = 'PRIORITARIA' (Convenio, 335 alumnos) en
-- vez del listado oficial de 74; 6 de ellos estaban pagando (hasta 9 cuotas).
-- La regla del colegio es que las cuotas pagadas no se tocan, asi que marcar
-- prioritario a un alumno que ya pago en el año casi siempre es un error.
--
-- Ahora el RPC devuelve PAGOS_EN_EL_ANIO sin tocar nada; el wizard muestra el
-- detalle y solo reintenta con p_permitir_con_pagos = true tras confirmar.
-- Los llamados existentes con 3 argumentos siguen funcionando (default false).
--
-- La condicion anual sigue siendo la de la matricula del año
-- (enrollments.meta.per_student_economic[alumno].prioritario), nunca
-- students.categoria_social.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.set_student_prioritario(uuid, integer, boolean);

CREATE FUNCTION public.set_student_prioritario(
  p_student_id uuid,
  p_year integer,
  p_prioritario boolean,
  p_permitir_con_pagos boolean DEFAULT false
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
  v_pagadas int := 0;
  v_nombre text;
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

  -- Guarda: eximir un año con cuotas ya pagadas exige confirmarlo.
  IF p_prioritario AND NOT coalesce(p_permitir_con_pagos, false) THEN
    SELECT count(*) INTO v_pagadas
      FROM public.fee f
     WHERE f.student_id = p_student_id
       AND coalesce(f.year_academico, extract(year from f.due_date)::int) = p_year
       AND f.status = 'paid';
    IF v_pagadas > 0 THEN
      SELECT whole_name INTO v_nombre FROM public.students WHERE id = p_student_id;
      RAISE EXCEPTION 'PAGOS_EN_EL_ANIO: % ya tiene % cuota(s) pagada(s) en %; eximir el año anula solo lo impago y las pagadas se mantienen. Si es correcto, reintente con p_permitir_con_pagos = true',
        coalesce(v_nombre, p_student_id::text), v_pagadas, p_year
        USING ERRCODE = '22023';
    END IF;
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

REVOKE ALL ON FUNCTION public.set_student_prioritario(uuid, integer, boolean, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_student_prioritario(uuid, integer, boolean, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.set_student_prioritario(uuid, integer, boolean, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_student_prioritario(uuid, integer, boolean, boolean) TO service_role;

COMMIT;
