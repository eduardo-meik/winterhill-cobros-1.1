-- Clona los cursos 2026 → 2027 para el proceso de matrícula 2027.
-- Mismo patrón que TA-07 (2025 → 2026): mismas secciones, nuevo año y código SIGE.

-- `cursos.id` no tiene DEFAULT en la base, se genera explícitamente.
INSERT INTO public.cursos (
  id,
  year_academico,
  cod_curso,
  descripcion_curso,
  letra_curso,
  nom_curso,
  nivel,
  codigo_curso_matricula
)
SELECT
  gen_random_uuid(),
  2027,
  cod_curso,
  descripcion_curso,
  letra_curso,
  nom_curso,
  nivel,
  '2027-' || substr(codigo_curso_matricula, position('-' in codigo_curso_matricula) + 1)
FROM public.cursos
WHERE year_academico = 2026
ON CONFLICT (codigo_curso_matricula) DO NOTHING;
