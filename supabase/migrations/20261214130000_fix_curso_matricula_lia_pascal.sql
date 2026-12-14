-- LIA PASCAL MELVILLE SALAS (RUN 27.330.217-4) es ingreso nuevo a 1° basico 2027.
-- Al registrarla desde el wizard de matricula, el formulario de estudiante le
-- mostraba los cursos del ano calendario (2026) y quedo con students.curso =
-- "1° BASICO A" 2026. Con eso get_student_expected_course la ve como si hubiera
-- cursado 1° basico en 2026 y la promueve a 2° basico para 2027.
--
-- Se le asigna el curso que cursa en 2027 (1° BASICO A, id 684879e8-...) y se
-- corrige su borrador de matricula para que el selector muestre y preseleccione
-- 1° basico.

UPDATE public.students
   SET curso = '684879e8-16bb-4551-a2d8-94c05fb7cfde',
       nivel = '110',
       updated_at = now()
 WHERE id = '033cb7fc-949a-4773-8c6e-f99c2f92c1a1';

UPDATE public.enrollments e
   SET meta = jsonb_set(
         e.meta,
         '{per_student_economic,033cb7fc-949a-4773-8c6e-f99c2f92c1a1}',
         coalesce(e.meta->'per_student_economic'->'033cb7fc-949a-4773-8c6e-f99c2f92c1a1', '{}'::jsonb)
           || jsonb_build_object(
                'expected_year', 2027,
                'expected_grade', null,
                'expected_reason', 'no_prior_course',
                'repite', false,
                'curso_sugerido', '684879e8-16bb-4551-a2d8-94c05fb7cfde'
              ),
         true
       ),
       updated_at = now()
 WHERE e.id = '669fb4a8-2e21-4033-983c-9bbf982ffc71'
   AND e.year = 2027;
