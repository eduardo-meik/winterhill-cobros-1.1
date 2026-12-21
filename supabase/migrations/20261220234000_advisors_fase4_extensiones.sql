-- ============================================================================
-- Advisors Supabase (2026-12-20) - Fase 4: extensiones fuera de public.
--
-- pg_trgm y btree_gist estaban instaladas en public (Advisor
-- extension_in_public). Se mueven al esquema extensions, donde ya viven
-- pgcrypto, uuid-ossp, pgjwt, hypopg, index_advisor y pg_stat_statements.
-- Mover una extension de esquema es solo metadatos: los indices GIN (trgm) y
-- GiST (exclusiones de horarios) y las restricciones apuntan a los objetos por
-- OID y siguen funcionando. El esquema extensions ya tiene USAGE para
-- anon/authenticated/service_role.
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;

ALTER EXTENSION pg_trgm SET SCHEMA extensions;
ALTER EXTENSION btree_gist SET SCHEMA extensions;

DO $$
DECLARE
  v int;
BEGIN
  SELECT count(*) INTO v
  FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname IN ('pg_trgm', 'btree_gist') AND n.nspname = 'extensions';
  IF v <> 2 THEN RAISE EXCEPTION 'pg_trgm y btree_gist deberian estar en extensions (% de 2)', v; END IF;

  SELECT count(*) INTO v
  FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname IN ('pg_trgm', 'btree_gist') AND n.nspname = 'public';
  IF v <> 0 THEN RAISE EXCEPTION 'Quedan % extensiones en public', v; END IF;

  RAISE NOTICE 'Fase 4 extensiones verificada: pg_trgm y btree_gist en extensions.';
END $$;

COMMIT;
