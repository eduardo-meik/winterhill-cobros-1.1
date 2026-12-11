-- ============================================================================
-- Correccion de nombres/comunas importados con '?' literal (0x3F)
-- Solo casos deducibles. "ORT?Z DE-FERARI" se corrige a ORTIZ y el segundo
-- apellido queda pendiente de confirmar con secretaria.
-- ============================================================================

UPDATE public.guardians g
   SET last_name = CASE g.id
         WHEN 'c10d8613-0cad-4293-bf05-1ceffecba0c4' THEN 'DURÁN MARTÍNEZ'
         WHEN '6eebb804-e955-422f-a1d5-a389c31d2b5d' THEN 'JELDES RAMÍREZ'
         WHEN '04453887-d3e0-403f-894a-c0e182b3b4d8' THEN 'ORTÍZ DE-FERARI'
         ELSE g.last_name END,
       comuna = CASE g.id
         WHEN 'c10d8613-0cad-4293-bf05-1ceffecba0c4' THEN 'VIÑA DEL MAR'
         WHEN 'a79ffc55-8ddd-4ddd-85b7-b7f9706af1a1' THEN 'VIÑA DEL MAR'
         WHEN '04453887-d3e0-403f-894a-c0e182b3b4d8' THEN 'VIÑA DEL MAR'
         WHEN '6eebb804-e955-422f-a1d5-a389c31d2b5d' THEN 'VALPARAÍSO'
         ELSE g.comuna END
 WHERE g.id IN (
         'c10d8613-0cad-4293-bf05-1ceffecba0c4',
         'a79ffc55-8ddd-4ddd-85b7-b7f9706af1a1',
         '6eebb804-e955-422f-a1d5-a389c31d2b5d',
         '04453887-d3e0-403f-894a-c0e182b3b4d8')
   AND (g.last_name LIKE '%?%' OR g.comuna LIKE '%?%');

UPDATE public.students s
   SET first_name = CASE s.id
         WHEN '81ebfb6b-6dab-4ad2-b599-6b6544ced63d' THEN 'LUKAS ANDRÉS'
         WHEN '8c26d36c-0aed-4759-8f95-2362af40c629' THEN 'MÁXIMO AUGUSTO'
         ELSE s.first_name END,
       apellido_paterno = CASE s.id
         WHEN '8c26d36c-0aed-4759-8f95-2362af40c629' THEN 'LÓPEZ'
         ELSE s.apellido_paterno END,
       apellido_materno = CASE s.id
         WHEN '8c26d36c-0aed-4759-8f95-2362af40c629' THEN 'ORTÍZ'
         ELSE s.apellido_materno END,
       whole_name = CASE s.id
         WHEN '81ebfb6b-6dab-4ad2-b599-6b6544ced63d' THEN 'LUKAS ANDRÉS CANELO GAETE'
         WHEN '8c26d36c-0aed-4759-8f95-2362af40c629' THEN 'MÁXIMO AUGUSTO LÓPEZ ORTÍZ'
         ELSE s.whole_name END,
       comuna = CASE s.id
         WHEN '81ebfb6b-6dab-4ad2-b599-6b6544ced63d' THEN 'VIÑA DEL MAR'
         WHEN '8c26d36c-0aed-4759-8f95-2362af40c629' THEN 'VIÑA DEL MAR'
         WHEN 'dd915436-401e-479e-8b40-9f3b42d3effa' THEN 'VIÑA DEL MAR'
         ELSE s.comuna END,
       direccion = CASE s.id
         WHEN '41dbd4ad-d9f5-494f-9688-ca004e5e21a4'
           THEN 'PASAJE TINEO BLOCK 15 DEPTO 11 EL RAULÍ MIRAFLORES'
         ELSE s.direccion END
 WHERE s.id IN (
         '81ebfb6b-6dab-4ad2-b599-6b6544ced63d',
         '8c26d36c-0aed-4759-8f95-2362af40c629',
         'dd915436-401e-479e-8b40-9f3b42d3effa',
         '41dbd4ad-d9f5-494f-9688-ca004e5e21a4')
   AND (s.first_name LIKE '%?%'
        OR s.apellido_materno LIKE '%?%'
        OR s.whole_name LIKE '%?%'
        OR s.comuna LIKE '%?%'
        OR s.direccion LIKE '%?%');
