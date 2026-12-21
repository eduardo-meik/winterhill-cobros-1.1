-- ============================================================================
-- Advisors Supabase (2026-12-20) - Fase 3: indices.
--
-- A. Crear indices para las FK de public y firma que no tenian indice de
--    soporte (Advisor unindexed_foreign_keys).
-- B. Reemplazar por indices completos los indices parciales sobre columnas FK
--    (fee.fee_curso y student_academic_records.enrollment_id): un indice
--    parcial no sirve para validar la FK.
-- C. Eliminar la restriccion UNIQUE duplicada cursos_id_key (misma columna que
--    cursos_pkey). Las 5 FK que apuntaban a cursos_id_key se re-crean para que
--    pasen a depender de cursos_pkey.
-- D. Eliminar indices sin uso (0 scans en pg_stat_user_indexes; la base nunca
--    ha reiniciado estadisticas). Se excluyen los que respaldan restricciones
--    (UNIQUE, PK, EXCLUSION como docentes_horarios_no_solape_*) y los que
--    respaldan FK. De staging.* solo se quitan indices secundarios; las tablas
--    y sus PK se conservan.
-- ============================================================================

BEGIN;

-- A. Indices de soporte para FK -------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_audit_logs_document_id ON firma.audit_logs (document_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON firma.audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_documents_organization_id ON firma.documents (organization_id);
CREATE INDEX IF NOT EXISTS idx_documents_signed_by ON firma.documents (signed_by);
CREATE INDEX IF NOT EXISTS idx_documents_uploaded_by ON firma.documents (uploaded_by);

CREATE INDEX IF NOT EXISTS idx_asistencia_discrepancias_conciliacion_id ON public.asistencia_discrepancias (conciliacion_id);
CREATE INDEX IF NOT EXISTS idx_cheques_created_by ON public.cheques (created_by);
CREATE INDEX IF NOT EXISTS idx_docentes_horarios_curso_id ON public.docentes_horarios (curso_id);
CREATE INDEX IF NOT EXISTS idx_docentes_horarios_sala_id ON public.docentes_horarios (sala_id);
CREATE INDEX IF NOT EXISTS idx_docentes_horarios_plantilla_docente_id ON public.docentes_horarios_plantilla (docente_id);
CREATE INDEX IF NOT EXISTS idx_enrollment_documents_plan_version_id ON public.enrollment_documents (plan_version_id);
CREATE INDEX IF NOT EXISTS idx_enrollment_payment_plan_versions_approved_by ON public.enrollment_payment_plan_versions (approved_by);
CREATE INDEX IF NOT EXISTS idx_enrollment_payment_plan_versions_guardian_id ON public.enrollment_payment_plan_versions (guardian_id);
CREATE INDEX IF NOT EXISTS idx_fee_enrollment_id ON public.fee (enrollment_id);
CREATE INDEX IF NOT EXISTS idx_guardian_claim_logs_guardian_id ON public.guardian_claim_logs (guardian_id);
CREATE INDEX IF NOT EXISTS idx_guardian_claim_logs_user_id ON public.guardian_claim_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_student_academic_records_created_by ON public.student_academic_records (created_by);
CREATE INDEX IF NOT EXISTS idx_student_academic_records_updated_by ON public.student_academic_records (updated_by);

-- B. Indices parciales sobre columnas FK -> indices completos ------------------
DROP INDEX IF EXISTS public.idx_fee_fee_curso;
CREATE INDEX idx_fee_fee_curso ON public.fee (fee_curso);

DROP INDEX IF EXISTS public.idx_sar_enrollment;
CREATE INDEX idx_sar_enrollment ON public.student_academic_records (enrollment_id);

-- C. cursos_id_key duplicado de cursos_pkey ------------------------------------
ALTER TABLE public.fee DROP CONSTRAINT IF EXISTS fee_fee_curso_fkey;
ALTER TABLE public.students DROP CONSTRAINT IF EXISTS students_curso_fkey;
ALTER TABLE public.student_academic_records DROP CONSTRAINT IF EXISTS student_academic_records_curso_id_fkey;
ALTER TABLE public.guardian_intake_surveys DROP CONSTRAINT IF EXISTS guardian_intake_surveys_student_course_id_fkey;
ALTER TABLE public.docentes_horarios DROP CONSTRAINT IF EXISTS docentes_horarios_curso_id_fkey;

ALTER TABLE public.cursos DROP CONSTRAINT IF EXISTS cursos_id_key;

ALTER TABLE public.fee
  ADD CONSTRAINT fee_fee_curso_fkey FOREIGN KEY (fee_curso) REFERENCES public.cursos(id);
ALTER TABLE public.students
  ADD CONSTRAINT students_curso_fkey FOREIGN KEY (curso) REFERENCES public.cursos(id);
ALTER TABLE public.student_academic_records
  ADD CONSTRAINT student_academic_records_curso_id_fkey FOREIGN KEY (curso_id) REFERENCES public.cursos(id) ON DELETE RESTRICT;
ALTER TABLE public.guardian_intake_surveys
  ADD CONSTRAINT guardian_intake_surveys_student_course_id_fkey FOREIGN KEY (student_course_id) REFERENCES public.cursos(id);
ALTER TABLE public.docentes_horarios
  ADD CONSTRAINT docentes_horarios_curso_id_fkey FOREIGN KEY (curso_id) REFERENCES public.cursos(id) ON DELETE SET NULL;

-- D. Indices sin uso -------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_auth_logs_user_id;
DROP INDEX IF EXISTS public.idx_cheques_estado;
DROP INDEX IF EXISTS public.idx_cheques_fecha_emision;
DROP INDEX IF EXISTS public.idx_cheques_folio_number;
DROP INDEX IF EXISTS public.idx_docentes_horarios_owner_fecha;
DROP INDEX IF EXISTS public.idx_docentes_horarios_owner_rut_fecha;
DROP INDEX IF EXISTS public.idx_docentes_horarios_plantilla_owner_dia;
DROP INDEX IF EXISTS public.idx_docentes_horarios_plantilla_owner_docente;
DROP INDEX IF EXISTS public.email_logs_created_at_idx;
DROP INDEX IF EXISTS public.email_logs_related_id_idx;
DROP INDEX IF EXISTS public.email_logs_to_email_idx;
DROP INDEX IF EXISTS public.guardian_claim_logs_norm_idx;
DROP INDEX IF EXISTS public.rate_limit_counters_window_idx;
DROP INDEX IF EXISTS public.idx_sar_estado;

DROP INDEX IF EXISTS staging.idx_staging_m14923_estudiantes_run;
DROP INDEX IF EXISTS staging.idx_staging_m14923_estudiantes_curso_anio;
DROP INDEX IF EXISTS staging.idx_staging_m14923_apoderados_student_run;
DROP INDEX IF EXISTS staging.idx_staging_m14923_apoderados_guardian_run;

-- Verificacion ---------------------------------------------------------------
DO $$
DECLARE
  v int;
BEGIN
  -- 1. Toda FK de public/firma tiene indice valido no parcial que la soporta
  SELECT count(*) INTO v
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE c.contype = 'f' AND n.nspname IN ('public', 'firma')
    AND NOT EXISTS (
      SELECT 1 FROM pg_index i
      WHERE i.indrelid = c.conrelid AND i.indisvalid AND i.indpred IS NULL
        AND (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] @> c.conkey
    );
  IF v <> 0 THEN RAISE EXCEPTION 'Quedan % FK sin indice de soporte', v; END IF;

  -- 2. cursos solo tiene un indice unico sobre (id): el de la PK
  SELECT count(*) INTO v
  FROM pg_index i
  WHERE i.indrelid = 'public.cursos'::regclass
    AND i.indisunique
    AND i.indnkeyatts = 1
    AND i.indkey::text = (SELECT attnum::text FROM pg_attribute WHERE attrelid = 'public.cursos'::regclass AND attname = 'id');
  IF v <> 1 THEN RAISE EXCEPTION 'cursos tiene % indices unicos sobre (id); se esperaba 1', v; END IF;

  -- 3. Las 5 FK hacia cursos siguen existiendo y dependen de cursos_pkey
  SELECT count(*) INTO v FROM pg_constraint
   WHERE contype = 'f' AND confrelid = 'public.cursos'::regclass
     AND conname IN ('fee_fee_curso_fkey', 'students_curso_fkey', 'student_academic_records_curso_id_fkey',
                     'guardian_intake_surveys_student_course_id_fkey', 'docentes_horarios_curso_id_fkey');
  IF v <> 5 THEN RAISE EXCEPTION 'Se esperaban 5 FK hacia cursos y hay %', v; END IF;

  SELECT count(*) INTO v FROM pg_constraint c
  JOIN pg_index i ON i.indexrelid = c.conindid
  WHERE c.contype = 'f' AND c.confrelid = 'public.cursos'::regclass
    AND i.indexrelid <> 'public.cursos_pkey'::regclass;
  IF v <> 0 THEN RAISE EXCEPTION 'Hay % FK hacia cursos que aun no dependen de cursos_pkey', v; END IF;

  -- 4. Los indices eliminados ya no existen
  SELECT count(*) INTO v FROM unnest(ARRAY[
    'public.idx_auth_logs_user_id', 'public.idx_cheques_estado', 'public.idx_cheques_fecha_emision',
    'public.idx_cheques_folio_number', 'public.idx_docentes_horarios_owner_fecha', 'public.idx_docentes_horarios_owner_rut_fecha',
    'public.idx_docentes_horarios_plantilla_owner_dia', 'public.idx_docentes_horarios_plantilla_owner_docente',
    'public.email_logs_created_at_idx', 'public.email_logs_related_id_idx', 'public.email_logs_to_email_idx',
    'public.guardian_claim_logs_norm_idx', 'public.rate_limit_counters_window_idx', 'public.idx_sar_estado',
    'staging.idx_staging_m14923_estudiantes_run', 'staging.idx_staging_m14923_estudiantes_curso_anio',
    'staging.idx_staging_m14923_apoderados_student_run', 'staging.idx_staging_m14923_apoderados_guardian_run'
  ]) AS x(nombre)
  WHERE to_regclass(nombre) IS NOT NULL;
  IF v <> 0 THEN RAISE EXCEPTION 'Quedan % indices que debian eliminarse', v; END IF;

  -- 5. Los indices de soporte existen
  SELECT count(*) INTO v FROM unnest(ARRAY[
    'firma.idx_audit_logs_document_id', 'firma.idx_audit_logs_user_id', 'firma.idx_documents_organization_id',
    'firma.idx_documents_signed_by', 'firma.idx_documents_uploaded_by',
    'public.idx_asistencia_discrepancias_conciliacion_id', 'public.idx_cheques_created_by', 'public.idx_docentes_horarios_curso_id',
    'public.idx_docentes_horarios_sala_id', 'public.idx_docentes_horarios_plantilla_docente_id',
    'public.idx_enrollment_documents_plan_version_id', 'public.idx_enrollment_payment_plan_versions_approved_by',
    'public.idx_enrollment_payment_plan_versions_guardian_id', 'public.idx_fee_enrollment_id', 'public.idx_fee_fee_curso',
    'public.idx_guardian_claim_logs_guardian_id', 'public.idx_guardian_claim_logs_user_id', 'public.idx_sar_enrollment',
    'public.idx_student_academic_records_created_by', 'public.idx_student_academic_records_updated_by'
  ]) AS x(nombre)
  WHERE to_regclass(nombre) IS NULL;
  IF v <> 0 THEN RAISE EXCEPTION 'Faltan % indices de soporte de FK', v; END IF;

  RAISE NOTICE 'Fase 3 indices verificada: FK con indice, cursos_id_key eliminado, % indices sin uso eliminados.', 18;
END $$;

COMMIT;
