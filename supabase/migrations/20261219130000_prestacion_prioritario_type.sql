-- Contrato de Prestacion para los alumnos prioritarios (Ley SEP) en familias mixtas:
-- ademas del contrato de los alumnos que pagan (PRESTACION), se emite un contrato
-- exento aparte (PRESTACION_PRIORITARIO) solo con los alumnos prioritarios.
-- El CHECK de enrollment_documents.type debe aceptar el nuevo tipo.

BEGIN;

DO $$
DECLARE
  cons RECORD;
BEGIN
  BEGIN
    ALTER TABLE public.enrollment_documents DROP CONSTRAINT IF EXISTS enrollment_documents_type_check;
  EXCEPTION WHEN others THEN
    -- ignore
  END;

  FOR cons IN
    SELECT conname
    FROM   pg_constraint c
    JOIN   pg_class t ON t.oid = c.conrelid
    JOIN   pg_namespace n ON n.oid = t.relnamespace
    WHERE  n.nspname = 'public'
    AND    t.relname = 'enrollment_documents'
    AND    c.contype = 'c'
    AND    pg_get_constraintdef(c.oid) ILIKE '%CHECK%type%IN%'
  LOOP
    EXECUTE format('ALTER TABLE public.enrollment_documents DROP CONSTRAINT IF EXISTS %I;', cons.conname);
  END LOOP;
END$$;

ALTER TABLE public.enrollment_documents
  ADD CONSTRAINT enrollment_documents_type_check
  CHECK (type IN (
    'PRESTACION',
    'PRESTACION_PRIORITARIO',
    'PRIORITARIO',
    'PAGARE',
    'PAGARE_DEUDA',
    'PAGARE_REPACTACION',
    'DECLARACION',
    'OTRO'
  ));

COMMIT;
