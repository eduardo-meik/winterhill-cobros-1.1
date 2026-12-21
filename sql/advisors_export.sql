-- ============================================================================
-- Exportación SOLO LECTURA para el plan de Advisors de Supabase (Fase 0).
-- Ejecutar cada consulta (Q1..Q7) en el SQL Editor de Supabase y descargar el
-- resultado como CSV (o pegarlo en el chat). Ninguna consulta modifica datos.
-- ============================================================================

-- Q1: Vistas marcadas como SECURITY DEFINER (definición, opciones, grants, quién las usa)
WITH flagged(nombre) AS (
  VALUES ('v_fee_summary'),('v_guardian_debt'),('v_enrollment_status'),
         ('v_intake_with_master'),('v_student_prioritario_consistencia')
)
SELECT c.relname AS vista,
       pg_get_userbyid(c.relowner) AS owner,
       c.reloptions,
       pg_get_viewdef(c.oid, true) AS definicion,
       (SELECT jsonb_agg(jsonb_build_object('rol', coalesce(r.rolname, 'PUBLIC'), 'privilegio', a.privilege_type))
          FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
          LEFT JOIN pg_roles r ON r.oid = a.grantee
         WHERE a.grantee <> c.relowner) AS grants,
       (SELECT jsonb_agg(DISTINCT pn.nspname || '.' || pc.relname)
          FROM pg_depend d
          JOIN pg_rewrite rw ON rw.oid = d.objid
          JOIN pg_class pc ON pc.oid = rw.ev_class
          JOIN pg_namespace pn ON pn.oid = pc.relnamespace
         WHERE d.classid = 'pg_rewrite'::regclass
           AND d.refclassid = 'pg_class'::regclass
           AND d.refobjid = c.oid
           AND pc.oid <> c.oid) AS referenciada_por
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN flagged f ON f.nombre = c.relname
 WHERE n.nspname = 'public';

-- Q2: Todas las políticas RLS activas (public y firma)
SELECT schemaname, tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check
  FROM pg_policies
 WHERE schemaname IN ('public', 'firma')
 ORDER BY schemaname, tablename, cmd, policyname;

-- Q3: Funciones de public y firma con firma exacta, SECURITY DEFINER, search_path y permisos
SELECT n.nspname AS esquema,
       p.proname AS funcion,
       pg_get_function_identity_arguments(p.oid) AS argumentos,
       pg_get_function_result(p.oid) AS retorno,
       p.prosecdef AS security_definer,
       p.proconfig AS config,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_puede,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_puede,
       p.proacl::text AS acl
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname IN ('public', 'firma')
   AND p.prokind = 'f'
 ORDER BY 1, 2, 3;

-- Q4: Definiciones completas de las funciones SECURITY DEFINER ejecutables por anon/authenticated
-- (resultado grande: descargar como CSV y adjuntar el archivo)
SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS firma,
       pg_get_functiondef(p.oid) AS definicion
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.prokind = 'f'
   AND p.prosecdef
   AND (has_function_privilege('anon', p.oid, 'EXECUTE')
        OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
 ORDER BY 1;

-- Q5: Índices con su constraint (si lo respalda), definición y scans
-- Sirve para duplicate_index, unused_index y unindexed_foreign_keys
SELECT n.nspname AS esquema,
       c.relname AS tabla,
       i.relname AS indice,
       am.amname AS metodo,
       ix.indisunique AS unico,
       ix.indisprimary AS es_pk,
       pg_get_expr(ix.indpred, ix.indrelid) AS predicado,
       pg_get_indexdef(ix.indexrelid) AS definicion,
       con.conname AS constraint,
       con.contype AS tipo_constraint,
       pg_stat_get_numscans(ix.indexrelid) AS scans
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  JOIN pg_class c ON c.oid = ix.indrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_am am ON am.oid = i.relam
  LEFT JOIN pg_constraint con ON con.conindid = ix.indexrelid
 WHERE n.nspname IN ('public', 'firma', 'staging')
   AND c.relkind IN ('r', 'm')
 ORDER BY 1, 2, 3;

-- Q6: Extensiones y esquema donde viven
SELECT e.extname, n.nspname AS esquema, e.extversion
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
 ORDER BY 1;

-- Q7: Versión y fecha de reset de estadísticas (para interpretar unused_index / query stats)
SELECT version() AS version, pg_postmaster_start_time() AS inicio;
SELECT datname, stats_reset FROM pg_stat_database WHERE datname = current_database();
