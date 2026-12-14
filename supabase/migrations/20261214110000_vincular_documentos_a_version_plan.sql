-- finalize_enrollment exige un documento PRESTACION (y el PAGARE si aplica) con
-- plan_version_id igual a la version aprobada, pero ese campo nunca se llenaba:
-- el trigger original solo corre al INSERTAR o al cambiar enrollment_id, y el
-- frontend actualiza el contenido de un documento existente sin tocar ese campo.
-- Resultado: DOCUMENTS_MISSING en la primera matricula 2027 que intenta finalizar.
--
-- Ahora, al aprobar una version del plan, los documentos del expediente quedan
-- vinculados a esa version. Despues, ensureEnrollmentDocuments actualiza el
-- contenido y el vinculo se conserva.

CREATE OR REPLACE FUNCTION public.e1_bind_documents_to_plan_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.enrollment_documents
     SET plan_version_id = NEW.id
   WHERE enrollment_id = NEW.enrollment_id
     AND plan_version_id IS DISTINCT FROM NEW.id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.e1_bind_documents_to_plan_version() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS e1_bind_documents_to_plan_version ON public.enrollment_payment_plan_versions;
CREATE TRIGGER e1_bind_documents_to_plan_version
  AFTER INSERT ON public.enrollment_payment_plan_versions
  FOR EACH ROW EXECUTE FUNCTION public.e1_bind_documents_to_plan_version();

-- Reparacion: expedientes en curso con plan aprobado cuyos documentos quedaron sin vinculo.
UPDATE public.enrollment_documents d
   SET plan_version_id = v.id
  FROM (
    SELECT DISTINCT ON (enrollment_id) id, enrollment_id
      FROM public.enrollment_payment_plan_versions
     ORDER BY enrollment_id, version DESC
  ) v
 WHERE d.enrollment_id = v.enrollment_id
   AND d.plan_version_id IS DISTINCT FROM v.id;
