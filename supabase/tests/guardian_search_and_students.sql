-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO authenticated;

CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text NOT NULL);
CREATE TABLE public.guardians (
  id uuid PRIMARY KEY,
  owner_id uuid,
  first_name text,
  last_name text,
  apellido_paterno text,
  apellido_materno text,
  run text,
  email text
);
CREATE TABLE public.cursos (id uuid PRIMARY KEY, nom_curso text);
CREATE TABLE public.students (
  id uuid PRIMARY KEY,
  whole_name text,
  first_name text,
  apellido_paterno text,
  apellido_materno text,
  run text,
  curso uuid REFERENCES public.cursos(id),
  estado_std text
);
CREATE TABLE public.student_guardian (student_id uuid, guardian_id uuid);
CREATE FUNCTION public.is_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'asist'))
$$;

\ir ../migrations/20261209160000_guardian_search_and_students.sql

INSERT INTO public.profiles VALUES
  ('90000000-0000-0000-0000-000000000009', 'admin'),
  ('10000000-0000-0000-0000-000000000001', 'guardian'),
  ('40000000-0000-0000-0000-000000000004', 'guardian');
INSERT INTO public.guardians VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
   'Juan', 'Pérez Soto', 'Pérez', 'Soto', '12.345.678-9', 'juan@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000004',
   'María', 'González Díaz', 'González', 'Díaz', '9.876.543-2', 'maria@example.test');
INSERT INTO public.cursos VALUES ('bbbbbbbb-0000-0000-0000-000000000001', '1° Básico A');
INSERT INTO public.students VALUES
  ('cccccccc-0000-0000-0000-000000000001', 'Ana Pérez González', 'Ana', 'Pérez', 'González',
   '11.111.111-1', 'bbbbbbbb-0000-0000-0000-000000000001', 'matriculado'),
  ('cccccccc-0000-0000-0000-000000000002', 'Luis Pérez González', 'Luis', 'Pérez', 'González',
   '22.222.222-2', NULL, NULL),
  ('cccccccc-0000-0000-0000-000000000003', 'Otro Alumno', 'Otro', 'Alumno', 'Ajeno',
   '33.333.333-3', NULL, NULL);
INSERT INTO public.student_guardian VALUES
  ('cccccccc-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('cccccccc-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('cccccccc-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000002');

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"90000000-0000-0000-0000-000000000009"}', false);

-- Staff finds the guardian with name+surname in either order, without accents, and by RUN.
DO $$
DECLARE n int;
BEGIN
  IF (SELECT count(*) FROM public.search_guardians('juan perez')) <> 1 THEN
    RAISE EXCEPTION 'nombre+apellido failed';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('perez juan')) <> 1 THEN
    RAISE EXCEPTION 'apellido+nombre failed';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('gonzalez')) <> 1 THEN
    RAISE EXCEPTION 'accent-insensitive search failed';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('12345678')) <> 1 THEN
    RAISE EXCEPTION 'RUN without separators failed';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('perez zzz')) <> 0 THEN
    RAISE EXCEPTION 'every token must match';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('  ,( )  ')) <> 0 THEN
    RAISE EXCEPTION 'punctuation-only term returned rows';
  END IF;
  IF (SELECT full_name FROM (SELECT concat(first_name, ' ', last_name) AS full_name
        FROM public.search_guardians('perez')) AS t) <> 'Juan Pérez Soto' THEN
    RAISE EXCEPTION 'unexpected first result';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('a', 1)) > 1 THEN
    RAISE EXCEPTION 'limit was not applied';
  END IF;
END $$;

-- Item 1: staff sees all linked students, including one without course.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.list_guardian_students('aaaaaaaa-0000-0000-0000-000000000001');
  IF n <> 2 THEN
    RAISE EXCEPTION 'staff saw % students instead of 2', n;
  END IF;
  IF (SELECT curso_nombre FROM public.list_guardian_students('aaaaaaaa-0000-0000-0000-000000000001')
        WHERE student_id = 'cccccccc-0000-0000-0000-000000000001') <> '1° Básico A' THEN
    RAISE EXCEPTION 'course name missing';
  END IF;
  IF (SELECT estado_std FROM public.list_guardian_students('aaaaaaaa-0000-0000-0000-000000000001')
        WHERE student_id = 'cccccccc-0000-0000-0000-000000000001') <> 'matriculado' THEN
    RAISE EXCEPTION 'enrollment status missing';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('gonzalez')) <> 1 THEN
    RAISE EXCEPTION 'staff should find the matching guardian only';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('example.test')) <> 2 THEN
    RAISE EXCEPTION 'staff should be able to search every guardian';
  END IF;
END $$;

-- Guardian scope: only its own records, even though the function is SECURITY DEFINER.
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.search_guardians('perez')) <> 1 THEN
    RAISE EXCEPTION 'guardian could not find its own record';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('gonzalez')) <> 0 THEN
    RAISE EXCEPTION 'guardian saw another family record';
  END IF;
  IF (SELECT count(*) FROM public.search_guardians('example.test')) <> 1 THEN
    RAISE EXCEPTION 'guardian saw records outside its own scope';
  END IF;
  IF (SELECT count(*) FROM public.list_guardian_students('aaaaaaaa-0000-0000-0000-000000000001')) <> 2 THEN
    RAISE EXCEPTION 'guardian could not read own students';
  END IF;
  BEGIN
    PERFORM public.list_guardian_students('aaaaaaaa-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'guardian read another family students' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"40000000-0000-0000-0000-000000000004"}', false);
DO $$ BEGIN
  BEGIN
    PERFORM public.list_guardian_students('aaaaaaaa-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'other guardian read a family it does not own' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Anonymous callers are rejected outright.
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"role":"authenticated"}', false);
DO $$ BEGIN
  BEGIN
    PERFORM public.search_guardians('juan');
    RAISE EXCEPTION 'anonymous search was allowed' USING ERRCODE = 'XX000';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
