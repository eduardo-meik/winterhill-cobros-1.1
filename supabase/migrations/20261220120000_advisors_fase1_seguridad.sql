-- ============================================================================
-- Advisors Supabase (2026-12-20) - Fase 1 SEGURIDAD.
--
-- Basado en la exportacion de solo lectura de produccion (Q1-Q8, ver
-- sql/advisors_export.sql):
--   1. Las 5 vistas SECURITY DEFINER pasan a security_invoker y pierden los
--      privilegios de escritura/anon que Supabase concede por defecto.
--   2. auth_logs_insert_all se elimina; auth_logs_insert_own ya cubre al
--      logger del frontend (user_id NULL o auth.uid()).
--   3. function_search_path_mutable: search_path fijo en todas las sobrecargas
--      de las funciones marcadas por el advisor. El hardening de 20260222 se
--      perdio al recrearlas con CREATE OR REPLACE FUNCTION.
--   4. Funciones SECURITY DEFINER ejecutables por anon (56) o por
--      authenticated (65): se revoca PUBLIC y anon en las 65. Se revoca tambien
--      de authenticated en las 25 que son trigger o mantenimiento interno sin
--      uso en la aplicacion (verificado en src/, api/, pdf-service/ y
--      supabase/functions/).
--
-- Pendiente Fase 1b (requiere agregar chequeo de rol dentro del cuerpo):
--   generate_libro_matricula_report (2 sobrecargas), get_student_promotion_suggestion,
--   get_user_profile y get_guardian_outstanding_debt. Por ahora conservan
--   EXECUTE para authenticated porque el frontend las usa.
-- Pendiente Fase 2/3: RLS (initplan + politicas permisivas), extensiones
--   pg_trgm/btree_gist fuera de public, indices.
-- ============================================================================

BEGIN;

-- 1. Vistas: ejecutar con los permisos del usuario que consulta y restringir acceso.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.oid, c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind = 'v'
       AND c.relname IN (
         'v_fee_summary',
         'v_guardian_debt',
         'v_enrollment_status',
         'v_intake_with_master',
         'v_student_prioritario_consistencia'
       )
  LOOP
    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', r.relname);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', r.relname);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', r.relname);
  END LOOP;
END $$;

-- 2. Policy de INSERT abierta en auth_logs (auth_logs_insert_own la reemplaza).
DROP POLICY IF EXISTS auth_logs_insert_all ON public.auth_logs;

-- 3. search_path fijo en todas las sobrecargas de las funciones marcadas.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'f'
       AND p.proname IN (
         'actualizar_estado_std',
         'es_admin_o_equipo',
         'generate_libro_matricula_report',
         'get_current_user_role',
         'normalize_search_text',
         'rut_dv',
         'rut_valido',
         'validate_student_run'
       )
  LOOP
    EXECUTE format('ALTER FUNCTION public.%I(%s) SET search_path = pg_catalog, public', r.proname, r.args);
  END LOOP;
END $$;

-- 4. Revocar EXECUTE de anon en las 65 funciones SECURITY DEFINER marcadas.
--    interno = true: trigger o mantenimiento interno; se revoca tambien de authenticated.
DO $$
DECLARE
  v record;
  v_oid oid;
BEGIN
  FOR v IN
    SELECT nombre, argumentos, interno
      FROM (VALUES
        ('accept_guardian_invite', 'p_token text', false),
        ('actualizar_estado_std', 'p_student_id uuid, p_new_status text', true),
        ('admin_submit_guardian_intake', 'p_guardian_id uuid, p_year integer', false),
        ('admin_upsert_guardian_intake', 'p_guardian_id uuid, p_payload jsonb, p_year integer', false),
        ('api_update_guardian', 'guardian_id uuid, data json', true),
        ('approve_enrollment_payment_plans', 'p_enrollment_id uuid, p_plans jsonb', false),
        ('assign_enrollment_folio', 'p_enrollment_id uuid', false),
        ('audit_log_change', '', true),
        ('batch_promote_students', 'p_student_ids uuid[], p_target_year integer', false),
        ('calculate_enrollment_payment_plan', 'p_enrollment_id uuid', true),
        ('claim_guardian_by_run', 'input_run text', false),
        ('create_guardian_invite', 'p_guardian_id uuid, p_expires_in_minutes integer', true),
        ('current_approved_enrollment_payment_plan', 'p_enrollment_id uuid', false),
        ('ensure_guardian_for_user', 'p_user_id uuid', false),
        ('ensure_profile_for_current_user', 'p_role text', false),
        ('es_admin_o_equipo', '', false),
        ('es_admin_o_equipo', 'user_uuid uuid', false),
        ('finalize_enrollment', 'p_enrollment_id uuid, p_options jsonb', false),
        ('generate_libro_matricula_report', 'p_year integer, p_estado character varying, p_status character varying', false),
        ('generate_libro_matricula_report', 'p_year text, p_estado character varying, p_enrollment_status character varying', false),
        ('get_current_user_role', '', false),
        ('get_current_year_cursos', '', false),
        ('get_dashboard_summary', 'p_year integer, p_top integer', false),
        ('get_enrollment_document_url', 'document_id uuid', true),
        ('get_fee_year', 'p_year integer', false),
        ('get_fees_with_students', '', true),
        ('get_guardian_outstanding_debt', 'guardian_id uuid, p_year integer', false),
        ('get_guardians_by_student_ids', 'student_ids uuid[]', true),
        ('get_my_students_ids', '', false),
        ('get_student_balance', 'p_student_id uuid', true),
        ('get_student_course', 'p_student_id uuid, p_year integer', true),
        ('get_student_expected_course', 'p_student_id uuid, p_target_year integer', true),
        ('get_student_promotion_suggestion', 'p_student_id uuid', false),
        ('get_students_by_guardian_ids', 'guardian_ids uuid[]', true),
        ('get_table_metadata', 'table_name text', true),
        ('get_user_profile', 'user_id uuid', false),
        ('guardian_add_student', 'p_whole_name text, p_run text, p_extra jsonb', false),
        ('guardian_portal_bootstrap', 'p_user_id uuid', false),
        ('handle_new_user', '', true),
        ('is_admin_or_asist', '', false),
        ('is_current_user_guardian_of_student', 'student_id uuid', false),
        ('is_staff', '', false),
        ('list_guardian_students', 'p_guardian_id uuid, p_year integer', false),
        ('mark_overdue_fees', 'p_as_of_date date', true),
        ('merge_enrollment_meta', 'p_enrollment_id uuid, p_patch jsonb', false),
        ('merge_guardians', 'p_keep uuid, p_merge uuid', false),
        ('promote_and_enroll_batch', 'p_student_ids uuid[], p_target_year integer, p_payment_plan jsonb, p_dry_run boolean', false),
        ('protect_profile_role', '', true),
        ('record_document_receipt', 'p_document_id uuid, p_options jsonb', false),
        ('register_fee_payment', 'p_fee_id uuid, p_payment_date date, p_payment_method text, p_num_boleta text, p_mov_bancario text, p_notes text', false),
        ('register_fee_payments_batch', 'p_fee_ids uuid[], p_payment_date date, p_payment_method text, p_num_boleta text, p_mov_bancario text, p_notes text', false),
        ('search_guardians', 'p_term text, p_limit integer', false),
        ('set_fee_owner_default', '', true),
        ('set_student_prioritario', 'p_student_id uuid, p_year integer, p_prioritario boolean', false),
        ('submit_guardian_intake_survey', '', false),
        ('suggest_cheques_for_enrollment', 'p_enrollment_id uuid', true),
        ('sync_fee_guardian_id_from_student_guardian', '', true),
        ('sync_fee_human_readable_snapshot', '', true),
        ('sync_student_current_curso', '', true),
        ('trg_auto_create_guardian', '', true),
        ('update_guardian', 'p_guardian_id uuid, p_data json', false),
        ('update_pre_matriculado_students', '', true),
        ('update_student_academic_records_updated_at', '', true),
        ('upsert_guardian_intake_survey', 'payload jsonb', false),
        ('validate_intake_course_year', '', true)
      ) AS t(nombre, argumentos, interno)
  LOOP
    SELECT p.oid INTO v_oid
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = v.nombre
       AND pg_get_function_identity_arguments(p.oid) = v.argumentos
     LIMIT 1;

    IF v_oid IS NULL THEN
      RAISE NOTICE 'Advisors Fase 1: no existe public.%(%)', v.nombre, v.argumentos;
      CONTINUE;
    END IF;

    IF v.interno THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_oid::regprocedure);
    ELSE
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_oid::regprocedure);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_oid::regprocedure);
    END IF;
  END LOOP;
END $$;

-- Verificacion: avisa si alguna funcion SECURITY DEFINER de public sigue abierta a anon.
DO $$
DECLARE
  v_restantes text;
BEGIN
  SELECT string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
    INTO v_restantes
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.prokind = 'f'
     AND p.prosecdef
     AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF v_restantes IS NOT NULL THEN
    RAISE NOTICE 'Advisors Fase 1: SECURITY DEFINER aun ejecutables por anon: %', v_restantes;
  END IF;
END $$;

COMMIT;
