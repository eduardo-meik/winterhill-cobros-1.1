BEGIN;

-- Shared normalization: lower case plus accent folding without relying on literal
-- accented characters (E'\uXXXX' keeps the migration encoding-proof).
CREATE OR REPLACE FUNCTION public.normalize_search_text(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT lower(translate(
    coalesce(p_value, ''),
    E'\u00e1\u00e9\u00ed\u00f3\u00fa\u00fc\u00f1\u00c1\u00c9\u00cd\u00d3\u00da\u00dc\u00d1',
    'aeiouunAEIOUUN'
  ))
$$;

COMMENT ON FUNCTION public.normalize_search_text(text) IS
  'Lower case and accent-free text used by the guardian search.';

-- Item 1: the guardian card was empty because `students` RLS only allows staff or
-- owner_id = auth.uid(), so the embedded join returned null for guardians.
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
         coalesce(s.whole_name, concat_ws(' ', s.first_name, s.apellido_paterno, s.apellido_materno)),
         s.first_name,
         s.apellido_paterno,
         s.apellido_materno,
         s.run,
         s.curso,
         coalesce(c.nom_curso, s.curso::text),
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

-- Item 2: token search over name, both surnames, RUN and email.
-- ILIKE is accent-sensitive and "%juan perez%" never matches first_name + last_name,
-- so the term is normalized and every token must appear in one haystack.
CREATE OR REPLACE FUNCTION public.search_guardians(p_term text, p_limit integer DEFAULT 10)
RETURNS TABLE (id uuid, first_name text, last_name text, run text, email text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_staff boolean;
  v_terms text[];
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 50);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  v_staff := public.is_staff();

  SELECT array_agg(token) INTO v_terms
  FROM regexp_split_to_table(
         btrim(regexp_replace(public.normalize_search_text(p_term), '[(),]', ' ', 'g')),
         '\s+') AS token
  WHERE token <> '';

  IF v_terms IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT g.id, g.first_name, g.last_name, g.run, g.email
    FROM public.guardians g
   WHERE (v_staff OR g.owner_id = auth.uid())
     AND NOT EXISTS (
       SELECT 1
         FROM unnest(v_terms) AS t(token)
        WHERE position(
          t.token IN
          public.normalize_search_text(
            concat_ws(' ',
              coalesce(g.first_name, ''), coalesce(g.last_name, ''),
              coalesce(g.apellido_paterno, ''), coalesce(g.apellido_materno, ''),
              coalesce(g.run, ''), regexp_replace(coalesce(g.run, ''), '[^0-9kK]', '', 'g'),
              coalesce(g.email, '')
            )
          )
        ) = 0
     )
   ORDER BY coalesce(g.last_name, ''), coalesce(g.first_name, ''), g.id
   LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.search_guardians(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_guardians(text, integer) TO authenticated;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.search_guardians(text,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.list_guardian_students(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Search helpers have unsafe inherited privileges';
  END IF;
END;
$$;

COMMIT;
