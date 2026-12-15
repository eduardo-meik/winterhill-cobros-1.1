-- Matrícula 2027: dos guardias en la base para lo que se escapó durante la matrícula.
--   1. RUN de alumno con dígito verificador inválido (ej. 270.985-2 en vez de 27.409.985-2):
--      el formulario solo validaba formato. Ahora cualquier INSERT o cambio de `run`
--      en students debe tener DV correcto. No se valida lo ya guardado (hay 9 RUN
--      históricos con DV malo): el trigger solo corre al insertar o tocar `run`.
--   2. Curso de la encuesta de ingreso de un año anterior (el selector listaba
--      "1° BASICO A" de 2024, 2025, 2026 y 2027 con la misma etiqueta y se guardó
--      el de 2024). Al enviar la encuesta (status = 'submitted') el curso debe ser
--      del año mayor del catálogo, que es el año de matrícula vigente.
-- Los borradores pueden guardar cualquier cosa para no romper encuestas antiguas.

CREATE OR REPLACE FUNCTION public.rut_dv(p_body text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_sum int := 0;
  v_mult int := 2;
  v_i int;
  v_r int;
BEGIN
  FOR v_i IN REVERSE length(p_body)..1 LOOP
    v_sum := v_sum + substr(p_body, v_i, 1)::int * v_mult;
    v_mult := CASE WHEN v_mult = 7 THEN 2 ELSE v_mult + 1 END;
  END LOOP;
  v_r := 11 - (v_sum % 11);
  RETURN CASE WHEN v_r = 11 THEN '0' WHEN v_r = 10 THEN 'K' ELSE v_r::text END;
END;
$$;

CREATE OR REPLACE FUNCTION public.rut_valido(p_run text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean text := upper(regexp_replace(coalesce(p_run, ''), '[^0-9kK]', '', 'g'));
  v_body text;
  v_dv text;
BEGIN
  IF length(v_clean) < 2 THEN
    RETURN false;
  END IF;
  v_body := left(v_clean, length(v_clean) - 1);
  v_dv := right(v_clean, 1);
  IF v_body !~ '^[0-9]+$' THEN
    RETURN false;
  END IF;
  RETURN v_dv = public.rut_dv(v_body);
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_student_run()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Editar otros campos de una ficha antigua no debe obligar a corregir su RUN.
  IF TG_OP = 'UPDATE' AND NEW.run IS NOT DISTINCT FROM OLD.run THEN
    RETURN NEW;
  END IF;
  IF NEW.run IS NOT NULL AND btrim(NEW.run) <> '' AND NOT public.rut_valido(NEW.run) THEN
    RAISE EXCEPTION 'RUN_INVALIDO: % no es un RUN válido (el dígito verificador no coincide)', NEW.run
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_students_run_valido ON public.students;
CREATE TRIGGER trg_students_run_valido
  BEFORE INSERT OR UPDATE OF run ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.validate_student_run();

CREATE OR REPLACE FUNCTION public.validate_intake_course_year()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_year int;
  v_latest int;
BEGIN
  IF NEW.status <> 'submitted' OR NEW.student_course_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT year_academico INTO v_year FROM public.cursos WHERE id = NEW.student_course_id;
  IF v_year IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT max(year_academico) INTO v_latest FROM public.cursos;
  IF v_latest IS NOT NULL AND v_year <> v_latest THEN
    RAISE EXCEPTION 'CURSO_ANIO_INVALIDO: el curso elegido es de % y la matrícula vigente es %', v_year, v_latest
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_intake_course_year ON public.guardian_intake_surveys;
CREATE TRIGGER trg_intake_course_year
  BEFORE INSERT OR UPDATE OF student_course_id, status ON public.guardian_intake_surveys
  FOR EACH ROW EXECUTE FUNCTION public.validate_intake_course_year();
