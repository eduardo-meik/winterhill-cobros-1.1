-- ============================================================================
-- Advisors Supabase (2026-12-20) - Fase 2: RLS (auth_rls_initplan y
-- multiple_permissive_policies).
--
-- 1. En todas las politicas de public y firma se envuelve auth.uid(),
--    auth.jwt(), auth.role() y los helpers (is_staff, is_admin_or_asist,
--    get_current_user_role) en (SELECT ...) para que Postgres los evalue una
--    vez por consulta (initplan) y no una vez por fila.
-- 2. Donde habia varias politicas PERMISSIVE solapadas para el mismo comando
--    (incluidas las de comando ALL) se consolidan en una sola con OR,
--    conservando las condiciones originales. Las politicas RESTRICTIVE de fee
--    se mantienen (solo se envuelven).
-- 3. Las politicas que estaban para el rol public (auth.uid() ya las dejaba
--    sin efecto para anon) pasan a TO authenticated.
-- 4. Los nombres nuevos llevan sufijo _authenticated_*. Los nombres viejos
--    aparecen en DROP POLICY para trazabilidad.
-- Sin cambios de permisos de tablas ni de datos.
-- ============================================================================

BEGIN;

-- public.asistencia_conciliacion: owner_all + staff_all -> asistencia_conciliacion_authenticated_all
DROP POLICY "asistencia_conciliacion_owner_all" ON "public"."asistencia_conciliacion";
DROP POLICY "asistencia_conciliacion_staff_all" ON "public"."asistencia_conciliacion";
CREATE POLICY "asistencia_conciliacion_authenticated_all" ON "public"."asistencia_conciliacion"
    FOR ALL
    TO authenticated
    USING (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    )
    WITH CHECK (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    );

-- public.asistencia_discrepancias: owner_all + staff_all -> asistencia_discrepancias_authenticated_all
DROP POLICY "asistencia_discrepancias_owner_all" ON "public"."asistencia_discrepancias";
DROP POLICY "asistencia_discrepancias_staff_all" ON "public"."asistencia_discrepancias";
CREATE POLICY "asistencia_discrepancias_authenticated_all" ON "public"."asistencia_discrepancias"
    FOR ALL
    TO authenticated
    USING (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    )
    WITH CHECK (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    );

-- public.asistencia_marcas: owner_all + staff_all -> asistencia_marcas_authenticated_all
DROP POLICY "asistencia_marcas_owner_all" ON "public"."asistencia_marcas";
DROP POLICY "asistencia_marcas_staff_all" ON "public"."asistencia_marcas";
CREATE POLICY "asistencia_marcas_authenticated_all" ON "public"."asistencia_marcas"
    FOR ALL
    TO authenticated
    USING (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    )
    WITH CHECK (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    );

-- public.docentes: owner_all + staff_all -> docentes_authenticated_all
DROP POLICY "docentes_owner_all" ON "public"."docentes";
DROP POLICY "docentes_staff_all" ON "public"."docentes";
CREATE POLICY "docentes_authenticated_all" ON "public"."docentes"
    FOR ALL
    TO authenticated
    USING (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    )
    WITH CHECK (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    );

-- public.docentes_horarios: owner_all + staff_all -> docentes_horarios_authenticated_all
DROP POLICY "docentes_horarios_owner_all" ON "public"."docentes_horarios";
DROP POLICY "docentes_horarios_staff_all" ON "public"."docentes_horarios";
CREATE POLICY "docentes_horarios_authenticated_all" ON "public"."docentes_horarios"
    FOR ALL
    TO authenticated
    USING (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    )
    WITH CHECK (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    );

-- public.docentes_horarios_plantilla: owner_all + staff_all -> docentes_horarios_plantilla_authenticated_all
DROP POLICY "docentes_horarios_plantilla_owner_all" ON "public"."docentes_horarios_plantilla";
DROP POLICY "docentes_horarios_plantilla_staff_all" ON "public"."docentes_horarios_plantilla";
CREATE POLICY "docentes_horarios_plantilla_authenticated_all" ON "public"."docentes_horarios_plantilla"
    FOR ALL
    TO authenticated
    USING (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    )
    WITH CHECK (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    );

-- public.salas: owner_all + staff_all -> salas_authenticated_all
DROP POLICY "salas_owner_all" ON "public"."salas";
DROP POLICY "salas_staff_all" ON "public"."salas";
CREATE POLICY "salas_authenticated_all" ON "public"."salas"
    FOR ALL
    TO authenticated
    USING (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    )
    WITH CHECK (
      ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_staff()))
    );

-- public.enrollment_documents: staff ALL + guardian ALL -> enrollment_documents_authenticated_all
DROP POLICY "enrollment_documents_admin_asist_access" ON "public"."enrollment_documents";
DROP POLICY "enrollment_documents_guardian_access" ON "public"."enrollment_documents";
CREATE POLICY "enrollment_documents_authenticated_all" ON "public"."enrollment_documents"
    FOR ALL
    TO authenticated
    USING (
      ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM (enrollments e
     JOIN guardians g ON ((g.id = e.guardian_id)))
  WHERE ((e.id = enrollment_documents.enrollment_id) AND (g.owner_id = (SELECT auth.uid()))))))
    )
    WITH CHECK (
      ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM (enrollments e
     JOIN guardians g ON ((g.id = e.guardian_id)))
  WHERE ((e.id = enrollment_documents.enrollment_id) AND (g.owner_id = (SELECT auth.uid()))))))
    );

-- public.enrollment_students: staff ALL + guardian ALL -> enrollment_students_authenticated_all
DROP POLICY "enrollment_students_admin_asist_access" ON "public"."enrollment_students";
DROP POLICY "enrollment_students_guardian_access" ON "public"."enrollment_students";
CREATE POLICY "enrollment_students_authenticated_all" ON "public"."enrollment_students"
    FOR ALL
    TO authenticated
    USING (
      ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM (enrollments e
     JOIN guardians g ON ((g.id = e.guardian_id)))
  WHERE ((e.id = enrollment_students.enrollment_id) AND (g.owner_id = (SELECT auth.uid()))))))
    )
    WITH CHECK (
      ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM (enrollments e
     JOIN guardians g ON ((g.id = e.guardian_id)))
  WHERE ((e.id = enrollment_students.enrollment_id) AND (g.owner_id = (SELECT auth.uid()))))))
    );

-- public.enrollments: staff ALL + guardian ALL -> enrollments_authenticated_all
DROP POLICY "enrollments_admin_asist_access" ON "public"."enrollments";
DROP POLICY "enrollments_guardian_access" ON "public"."enrollments";
CREATE POLICY "enrollments_authenticated_all" ON "public"."enrollments"
    FOR ALL
    TO authenticated
    USING (
      ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM guardians g
  WHERE ((g.id = enrollments.guardian_id) AND (g.owner_id = (SELECT auth.uid()))))))
    )
    WITH CHECK (
      ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM guardians g
  WHERE ((g.id = enrollments.guardian_id) AND (g.owner_id = (SELECT auth.uid()))))))
    );

-- public.audit_logs: envolver audit_logs_staff_read
ALTER POLICY "audit_logs_staff_read" ON "public"."audit_logs"
    TO authenticated
    USING (
      (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text])))))
    );

-- public.email_logs: envolver email_logs_select_admin_asist
ALTER POLICY "email_logs_select_admin_asist" ON "public"."email_logs"
    TO authenticated
    USING (
      (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (lower(p.role) = ANY (ARRAY['admin'::text, 'asist'::text])))))
    );

-- public.enrollment_document_receipts: envolver enrollment_document_receipts_staff_policy
ALTER POLICY "enrollment_document_receipts_staff_policy" ON "public"."enrollment_document_receipts"
    TO authenticated
    USING (
      (SELECT public.is_staff())
    )
    WITH CHECK (
      (SELECT public.is_staff())
    );

-- public.enrollment_payment_plan_versions: envolver enrollment_payment_plan_versions_read
ALTER POLICY "enrollment_payment_plan_versions_read" ON "public"."enrollment_payment_plan_versions"
    TO authenticated
    USING (
      ((SELECT public.is_staff()) OR (EXISTS ( SELECT 1
   FROM (enrollments e
     JOIN guardians g ON ((g.id = e.guardian_id)))
  WHERE ((e.id = enrollment_payment_plan_versions.enrollment_id) AND (e.guardian_id = enrollment_payment_plan_versions.guardian_id) AND (g.owner_id = (SELECT auth.uid()))))))
    );

-- public.guardian_claim_logs: envolver guardian_claim_logs_staff_read
ALTER POLICY "guardian_claim_logs_staff_read" ON "public"."guardian_claim_logs"
    TO authenticated
    USING (
      (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text])))))
    );

-- public.guardian_intake_surveys: envolver insert_own_intake
ALTER POLICY "insert_own_intake" ON "public"."guardian_intake_surveys"
    TO authenticated
    WITH CHECK (
      (guardian_id IN ( SELECT g.id
   FROM guardians g
  WHERE (g.owner_id = (SELECT auth.uid()))))
    );

-- public.guardian_intake_surveys: envolver select_own_intake
ALTER POLICY "select_own_intake" ON "public"."guardian_intake_surveys"
    TO authenticated
    USING (
      (guardian_id IN ( SELECT g.id
   FROM guardians g
  WHERE (g.owner_id = (SELECT auth.uid()))))
    );

-- public.guardian_intake_surveys: envolver update_own_intake
ALTER POLICY "update_own_intake" ON "public"."guardian_intake_surveys"
    TO authenticated
    USING (
      (guardian_id IN ( SELECT g.id
   FROM guardians g
  WHERE (g.owner_id = (SELECT auth.uid()))))
    );

-- public.signatures: envolver signatures_insert_guardian
ALTER POLICY "signatures_insert_guardian" ON "public"."signatures"
    TO authenticated
    WITH CHECK (
      (EXISTS ( SELECT 1
   FROM ((enrollment_documents d
     JOIN enrollments e ON ((e.id = d.enrollment_id)))
     JOIN guardians g ON ((g.id = e.guardian_id)))
  WHERE ((d.id = signatures.enrollment_document_id) AND (g.owner_id = (SELECT auth.uid())))))
    );

-- public.signatures: envolver signatures_guardian_access
ALTER POLICY "signatures_guardian_access" ON "public"."signatures"
    TO authenticated
    USING (
      (EXISTS ( SELECT 1
   FROM ((enrollment_documents d
     JOIN enrollments e ON ((e.id = d.enrollment_id)))
     JOIN guardians g ON ((g.id = e.guardian_id)))
  WHERE ((d.id = signatures.enrollment_document_id) AND (g.owner_id = (SELECT auth.uid())))))
    );

-- firma.audit_logs: envolver Users can insert their own audit logs
ALTER POLICY "Users can insert their own audit logs" ON "firma"."audit_logs"
    TO authenticated
    WITH CHECK (
      (user_id = (SELECT auth.uid()))
    );

-- firma.audit_logs: envolver Signers can view audit logs
ALTER POLICY "Signers can view audit logs" ON "firma"."audit_logs"
    TO authenticated
    USING (
      (EXISTS ( SELECT 1
   FROM firma.documents d
  WHERE ((d.id = audit_logs.document_id) AND (d.organization_id = ((((SELECT auth.jwt()) -> 'app_metadata'::text) ->> 'org_id'::text))::uuid))))
    );

-- firma.documents: envolver Uploaders can insert documents
ALTER POLICY "Uploaders can insert documents" ON "firma"."documents"
    TO authenticated
    WITH CHECK (
      (((((SELECT auth.jwt()) -> 'app_metadata'::text) ->> 'firma_role'::text) = ANY (ARRAY['uploader'::text, 'signer'::text])) AND (organization_id = ((((SELECT auth.jwt()) -> 'app_metadata'::text) ->> 'org_id'::text))::uuid))
    );

-- firma.documents: envolver Users can view documents in their org
ALTER POLICY "Users can view documents in their org" ON "firma"."documents"
    TO authenticated
    USING (
      (organization_id = ((((SELECT auth.jwt()) -> 'app_metadata'::text) ->> 'org_id'::text))::uuid)
    );

-- firma.documents: envolver Signers can update document status
ALTER POLICY "Signers can update document status" ON "firma"."documents"
    TO authenticated
    USING (
      (((((SELECT auth.jwt()) -> 'app_metadata'::text) ->> 'firma_role'::text) = 'signer'::text) AND (organization_id = ((((SELECT auth.jwt()) -> 'app_metadata'::text) ->> 'org_id'::text))::uuid))
    );

-- firma.organizations: envolver Users can view their organization
ALTER POLICY "Users can view their organization" ON "firma"."organizations"
    TO authenticated
    USING (
      (id = ((((SELECT auth.jwt()) -> 'app_metadata'::text) ->> 'org_id'::text))::uuid)
    );

-- public.auth_logs: envolver auth_logs_insert_own
ALTER POLICY "auth_logs_insert_own" ON "public"."auth_logs"
    TO authenticated
    WITH CHECK (
      ((user_id IS NULL) OR (user_id = ((SELECT auth.uid()))::text))
    );

-- public.auth_logs: unir admin_read + asist_read en auth_logs_staff_read
DROP POLICY "auth_logs_admin_read" ON "public"."auth_logs";
DROP POLICY "auth_logs_asist_read" ON "public"."auth_logs";
CREATE POLICY "auth_logs_staff_read" ON "public"."auth_logs"
    FOR SELECT
    TO authenticated
    USING (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR (((SELECT public.get_current_user_role()) = 'asist'::text))
    );

-- public.cheques: unir INSERT
DROP POLICY "ADMIN and ASIST can insert cheques" ON "public"."cheques";
DROP POLICY "Guardians can insert cheques for own enrollments" ON "public"."cheques";
CREATE POLICY "cheques_insert_authenticated" ON "public"."cheques"
    FOR INSERT
    TO authenticated
    WITH CHECK (
      ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM (enrollments
     JOIN guardians ON ((enrollments.guardian_id = guardians.id)))
  WHERE ((enrollments.id = cheques.enrollment_id) AND (guardians.owner_id = (SELECT auth.uid()))))))
    );

-- public.cheques: unir SELECT
DROP POLICY "ADMIN and ASIST can view all cheques" ON "public"."cheques";
DROP POLICY "Guardians can view their own cheques" ON "public"."cheques";
CREATE POLICY "cheques_select_authenticated" ON "public"."cheques"
    FOR SELECT
    TO authenticated
    USING (
      ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM (enrollments
     JOIN guardians ON ((enrollments.guardian_id = guardians.id)))
  WHERE ((enrollments.id = cheques.enrollment_id) AND (guardians.owner_id = (SELECT auth.uid()))))))
    );

-- public.cheques: envolver UPDATE
ALTER POLICY "ADMIN and ASIST can update cheques" ON "public"."cheques"
    TO authenticated
    USING (
      (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'asist'::text])))))
    );

-- public.cursos: consolidar 5 permisivas en una por comando
DROP POLICY "Admins can manage cursos" ON "public"."cursos";
DROP POLICY "cursos_admin_full_access" ON "public"."cursos";
DROP POLICY "cursos_asist_full_access" ON "public"."cursos";
DROP POLICY "All authenticated users can read cursos" ON "public"."cursos";
DROP POLICY "Users can view all courses" ON "public"."cursos";
CREATE POLICY "cursos_select_authenticated" ON "public"."cursos"
    FOR SELECT
    TO authenticated
    USING (
      (true)
      OR (((SELECT auth.role()) = 'authenticated'::text))
      OR (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ADMIN'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ASIST'::text))
    );
CREATE POLICY "cursos_insert_authenticated" ON "public"."cursos"
    FOR INSERT
    TO authenticated
    WITH CHECK (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ADMIN'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ASIST'::text))
    );
CREATE POLICY "cursos_update_authenticated" ON "public"."cursos"
    FOR UPDATE
    TO authenticated
    USING (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ADMIN'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ASIST'::text))
    )
    WITH CHECK (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ADMIN'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ASIST'::text))
    );
CREATE POLICY "cursos_delete_authenticated" ON "public"."cursos"
    FOR DELETE
    TO authenticated
    USING (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ADMIN'::text))
      OR ((( SELECT upper(profiles.role) AS upper
   FROM profiles
  WHERE (profiles.id = ( SELECT (SELECT auth.uid()) AS uid))) = 'ASIST'::text))
    );

-- public.document_templates: consolidar en una por comando
DROP POLICY "document_templates_admin_write" ON "public"."document_templates";
DROP POLICY "document_templates_read" ON "public"."document_templates";
CREATE POLICY "document_templates_select_authenticated" ON "public"."document_templates"
    FOR SELECT
    TO authenticated
    USING (
      (true)
      OR ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = 'admin'::text)))))
    );
CREATE POLICY "document_templates_insert_authenticated" ON "public"."document_templates"
    FOR INSERT
    TO authenticated
    WITH CHECK (
      (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = 'admin'::text))))
    );
CREATE POLICY "document_templates_update_authenticated" ON "public"."document_templates"
    FOR UPDATE
    TO authenticated
    USING (
      (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = 'admin'::text))))
    )
    WITH CHECK (
      (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = 'admin'::text))))
    );
CREATE POLICY "document_templates_delete_authenticated" ON "public"."document_templates"
    FOR DELETE
    TO authenticated
    USING (
      (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = 'admin'::text))))
    );

-- public.fee: consolidar permisivas en una por comando
DROP POLICY "fee_admin_access" ON "public"."fee";
DROP POLICY "fee_owner_policy" ON "public"."fee";
DROP POLICY "fee_asist_insert_specific" ON "public"."fee";
DROP POLICY "fee_asist_select" ON "public"."fee";
DROP POLICY "fee_guardian_read" ON "public"."fee";
DROP POLICY "fee_guardian_read_by_owner" ON "public"."fee";
DROP POLICY "fee_asist_update_mark_paid" ON "public"."fee";
CREATE POLICY "fee_select_authenticated" ON "public"."fee"
    FOR SELECT
    TO authenticated
    USING (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((owner_id = (SELECT auth.uid())))
      OR (((SELECT public.get_current_user_role()) = 'asist'::text))
      OR ((EXISTS ( SELECT 1
   FROM student_guardian sg
  WHERE ((sg.guardian_id = (SELECT auth.uid())) AND (sg.student_id = fee.student_id)))))
      OR ((EXISTS ( SELECT 1
   FROM (student_guardian sg
     JOIN guardians g ON ((g.id = sg.guardian_id)))
  WHERE ((sg.student_id = fee.student_id) AND (g.owner_id = (SELECT auth.uid()))))))
    );
CREATE POLICY "fee_insert_authenticated" ON "public"."fee"
    FOR INSERT
    TO authenticated
    WITH CHECK (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((owner_id = (SELECT auth.uid())))
      OR ((((SELECT public.get_current_user_role()) = 'asist'::text) AND (numero_cuota IS NOT NULL) AND (student_id IS NOT NULL) AND ((owner_id IS NULL) OR (owner_id = (SELECT auth.uid())))))
    );
CREATE POLICY "fee_update_authenticated" ON "public"."fee"
    FOR UPDATE
    TO authenticated
    USING (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((owner_id = (SELECT auth.uid())))
      OR ((((SELECT public.get_current_user_role()) = 'asist'::text) AND (numero_cuota IS NOT NULL) AND (student_id IS NOT NULL) AND (status IS DISTINCT FROM 'paid'::text)))
    )
    WITH CHECK (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((owner_id = (SELECT auth.uid())))
      OR ((((SELECT public.get_current_user_role()) = 'asist'::text) AND (numero_cuota IS NOT NULL) AND (student_id IS NOT NULL) AND (status = 'paid'::text) AND (payment_date IS NOT NULL) AND (amount IS NOT NULL)))
    );
CREATE POLICY "fee_delete_authenticated" ON "public"."fee"
    FOR DELETE
    TO authenticated
    USING (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR ((owner_id = (SELECT auth.uid())))
    );

-- public.fee: envolver restrictiva fee_staff_delete_only
ALTER POLICY "fee_staff_delete_only" ON "public"."fee"
    TO authenticated
    USING (
      ((SELECT public.get_current_user_role()) = ANY (ARRAY['admin'::text, 'asist'::text]))
    );

-- public.fee: envolver restrictiva fee_staff_insert_only
ALTER POLICY "fee_staff_insert_only" ON "public"."fee"
    TO authenticated
    WITH CHECK (
      ((SELECT public.get_current_user_role()) = ANY (ARRAY['admin'::text, 'asist'::text]))
    );

-- public.fee: envolver restrictiva fee_staff_update_only
ALTER POLICY "fee_staff_update_only" ON "public"."fee"
    TO authenticated
    USING (
      ((SELECT public.get_current_user_role()) = ANY (ARRAY['admin'::text, 'asist'::text]))
    )
    WITH CHECK (
      ((SELECT public.get_current_user_role()) = ANY (ARRAY['admin'::text, 'asist'::text]))
    );

-- public.guardians: unir 3 ALL en guardians_authenticated_all
DROP POLICY "Guardians can manage their own data" ON "public"."guardians";
DROP POLICY "guardians_owner_policy" ON "public"."guardians";
DROP POLICY "guardians_staff_all" ON "public"."guardians";
CREATE POLICY "guardians_authenticated_all" ON "public"."guardians"
    FOR ALL
    TO authenticated
    USING (
      (((SELECT auth.uid()) = owner_id))
      OR ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_admin_or_asist()))
    )
    WITH CHECK (
      (((SELECT auth.uid()) = owner_id))
      OR ((owner_id = (SELECT auth.uid())))
      OR ((SELECT public.is_admin_or_asist()))
    );

-- public.profiles: unir 3 ALL en profiles_authenticated_all
DROP POLICY "profiles_admin_access" ON "public"."profiles";
DROP POLICY "profiles_asist_access" ON "public"."profiles";
DROP POLICY "profiles_owner_policy" ON "public"."profiles";
CREATE POLICY "profiles_authenticated_all" ON "public"."profiles"
    FOR ALL
    TO authenticated
    USING (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR (((SELECT public.get_current_user_role()) = 'asist'::text))
      OR ((id = (SELECT auth.uid())))
    )
    WITH CHECK (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR (((SELECT public.get_current_user_role()) = 'asist'::text))
      OR ((id = (SELECT auth.uid())))
    );

-- public.student_guardian: unir 3 ALL en student_guardian_authenticated_all
DROP POLICY "student_guardian_admin_access" ON "public"."student_guardian";
DROP POLICY "student_guardian_asist_access" ON "public"."student_guardian";
DROP POLICY "student_guardian_owner_policy" ON "public"."student_guardian";
CREATE POLICY "student_guardian_authenticated_all" ON "public"."student_guardian"
    FOR ALL
    TO authenticated
    USING (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR (((SELECT public.get_current_user_role()) = 'asist'::text))
      OR ((EXISTS ( SELECT 1
   FROM guardians g
  WHERE ((g.id = student_guardian.guardian_id) AND (g.owner_id = (SELECT auth.uid()))))))
    )
    WITH CHECK (
      (((SELECT public.get_current_user_role()) = 'admin'::text))
      OR (((SELECT public.get_current_user_role()) = 'asist'::text))
      OR ((EXISTS ( SELECT 1
   FROM guardians g
  WHERE ((g.id = student_guardian.guardian_id) AND (g.owner_id = (SELECT auth.uid()))))))
    );

-- public.students: unir 2 ALL en students_authenticated_all
DROP POLICY "students_admin_asist_full_access" ON "public"."students";
DROP POLICY "students_owner_policy" ON "public"."students";
CREATE POLICY "students_authenticated_all" ON "public"."students"
    FOR ALL
    TO authenticated
    USING (
      ((SELECT public.is_admin_or_asist()))
      OR ((owner_id = (SELECT auth.uid())))
    )
    WITH CHECK (
      ((SELECT public.is_admin_or_asist()))
      OR ((owner_id = (SELECT auth.uid())))
    );

-- public.student_academic_records: consolidar 5 permisivas en una por comando
DROP POLICY "sar_staff_all" ON "public"."student_academic_records";
DROP POLICY "sar_staff_write" ON "public"."student_academic_records";
DROP POLICY "sar_guardian_read" ON "public"."student_academic_records";
DROP POLICY "sar_staff_read" ON "public"."student_academic_records";
DROP POLICY "sar_student_read" ON "public"."student_academic_records";
CREATE POLICY "sar_select_authenticated" ON "public"."student_academic_records"
    FOR SELECT
    TO authenticated
    USING (
      ((SELECT public.is_staff()))
      OR ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'teacher'::text, 'director'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM (student_guardian sg
     JOIN guardians g ON ((g.id = sg.guardian_id)))
  WHERE ((sg.student_id = student_academic_records.student_id) AND (g.owner_id = (SELECT auth.uid()))))))
      OR ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'teacher'::text, 'director'::text, 'secretary'::text]))))))
      OR ((EXISTS ( SELECT 1
   FROM students s
  WHERE ((s.id = student_academic_records.student_id) AND (s.owner_id = (SELECT auth.uid()))))))
    );
CREATE POLICY "sar_insert_authenticated" ON "public"."student_academic_records"
    FOR INSERT
    TO authenticated
    WITH CHECK (
      ((SELECT public.is_staff()))
      OR ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'teacher'::text, 'director'::text]))))))
    );
CREATE POLICY "sar_update_authenticated" ON "public"."student_academic_records"
    FOR UPDATE
    TO authenticated
    USING (
      ((SELECT public.is_staff()))
      OR ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'teacher'::text, 'director'::text]))))))
    )
    WITH CHECK (
      ((SELECT public.is_staff()))
      OR ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'teacher'::text, 'director'::text]))))))
    );
CREATE POLICY "sar_delete_authenticated" ON "public"."student_academic_records"
    FOR DELETE
    TO authenticated
    USING (
      ((SELECT public.is_staff()))
      OR ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = (SELECT auth.uid())) AND (p.role = ANY (ARRAY['admin'::text, 'teacher'::text, 'director'::text]))))))
    );

DO $$
DECLARE
  v int;
  r record;
BEGIN
  -- 1. Toda llamada a auth.* o helpers dentro de politicas queda envuelta en (SELECT ...)
  SELECT count(*) INTO v FROM pg_policies
   WHERE schemaname IN ('public', 'firma')
     AND (
       regexp_replace(coalesce(qual, ''), 'SELECT\s+auth\.(uid|jwt|role)\(\)', '', 'g') ~ 'auth\.(uid|jwt|role)\(\)'
       OR regexp_replace(coalesce(qual, ''), 'SELECT\s+(public\.)?(is_staff|is_admin_or_asist|get_current_user_role)\(\)', '', 'g') ~ '(is_staff|is_admin_or_asist|get_current_user_role)\(\)'
       OR regexp_replace(coalesce(with_check, ''), 'SELECT\s+auth\.(uid|jwt|role)\(\)', '', 'g') ~ 'auth\.(uid|jwt|role)\(\)'
       OR regexp_replace(coalesce(with_check, ''), 'SELECT\s+(public\.)?(is_staff|is_admin_or_asist|get_current_user_role)\(\)', '', 'g') ~ '(is_staff|is_admin_or_asist|get_current_user_role)\(\)'
     );
  IF v <> 0 THEN RAISE EXCEPTION 'Quedan % llamadas sin envolver en (SELECT ...)', v; END IF;

  -- 2. Ninguna politica permisiva queda para el rol public
  SELECT count(*) INTO v FROM pg_policies
   WHERE schemaname IN ('public', 'firma') AND roles @> ARRAY['public'::name];
  IF v <> 0 THEN RAISE EXCEPTION 'Quedan % politicas con rol public', v; END IF;

  -- 3. Una sola politica permisiva por tabla y comando (considerando ALL)
  FOR r IN
    WITH cmds(c) AS (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')),
    p AS (
      SELECT tablename, unnest(roles) AS rol, cmd FROM pg_policies
       WHERE schemaname = 'public' AND permissive = 'PERMISSIVE'
    )
    SELECT p.tablename, p.rol, cmds.c, count(*) AS n
      FROM p JOIN cmds ON p.cmd IN (cmds.c, 'ALL')
     GROUP BY 1, 2, 3 HAVING count(*) > 1
  LOOP
    RAISE EXCEPTION 'multiple_permissive_policies persiste en public.% rol % cmd % (% politicas)', r.tablename, r.rol, r.c, r.n;
  END LOOP;

  -- 4. Las 28 tablas public con RLS siguen teniendo al menos una politica
  FOR r IN
    SELECT t AS tabla FROM unnest(ARRAY[
      'asistencia_conciliacion','asistencia_discrepancias','asistencia_marcas','audit_logs','auth_logs','cheques','cursos',
      'docentes','docentes_horarios','docentes_horarios_plantilla','document_templates','email_logs','enrollment_document_receipts',
      'enrollment_documents','enrollment_payment_plan_versions','enrollment_students','enrollments','fee','guardian_claim_logs',
      'guardian_intake_surveys','guardians','profiles','rate_limit_counters','salas','signatures','student_academic_records',
      'student_guardian','students']) AS t
  LOOP
    SELECT count(*) INTO v FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tabla;
    IF v = 0 THEN RAISE EXCEPTION 'La tabla public.% quedo sin politicas RLS', r.tabla; END IF;
  END LOOP;

  RAISE NOTICE 'Fase 2 RLS verificada: sin llamadas sin envolver, sin roles public, sin multiple_permissive_policies en public.';
END $$;


COMMIT;
