-- ============================================================================
-- Matricula por alumno (caso excepcional: cheques/contratos separados entre hermanos)
--
-- Hoy enrollments tiene UNIQUE (guardian_id, year): una sola matricula por
-- apoderado y anio. Se permite mas de una (p. ej. una por alumno) manteniendo
-- un unico borrador por apoderado y anio.
-- Ademas: politica DELETE en cheques para que "reemplazar cheques" del wizard
-- borre de verdad (la fase 2 RLS solo dejo SELECT/INSERT/UPDATE y el DELETE no
-- hacia nada, por lo que los cheques se acumulaban en cada vista previa).
--
-- No cambia ninguna RPC ni dato existente.
-- ============================================================================

BEGIN;

-- a) Permitir mas de una matricula por apoderado y anio
DO $$ DECLARE r record; BEGIN
  FOR r IN
    SELECT c.conname FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public' AND t.relname = 'enrollments' AND c.contype = 'u'
       AND pg_get_constraintdef(c.oid) = 'UNIQUE (guardian_id, year)'
  LOOP
    EXECUTE format('ALTER TABLE public.enrollments DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

-- b) Un solo borrador (draft) por apoderado y anio; las finalizadas no se limitan
CREATE UNIQUE INDEX IF NOT EXISTS enrollments_one_draft_per_guardian_year
  ON public.enrollments (guardian_id, year) WHERE status = 'draft';

-- c) Que "reemplazar cheques" del wizard borre de verdad
DROP POLICY IF EXISTS cheques_delete_staff ON public.cheques;
CREATE POLICY cheques_delete_staff ON public.cheques FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p
                  WHERE p.id = (SELECT auth.uid()) AND p.role IN ('admin', 'asist')));

COMMIT;
