-- Revierte solo las cuotas que la conciliación de prioritarios (20261211170000) anuló
-- a alumnos que NO están en el listado de 74 del colegio (20261211200000).
-- Los 61 alumnos del listado conservan su exención.
-- Deja marca en meta para poder auditar o revertir después:
--   exencion_revertida = true, exencion_revertida_at = <fecha>
WITH lista(run) AS (VALUES
    ('22838698-7'),
    ('23017446-6'),
    ('23820993-5'),
    ('23774788-7'),
    ('23858726-3'),
    ('23800510-8'),
    ('23839626-3'),
    ('23671192-7'),
    ('23808283-8'),
    ('23669732-0'),
    ('23578484-K'),
    ('23886325-2'),
    ('23804714-5'),
    ('23877976-6'),
    ('23802098-0'),
    ('23703645-K'),
    ('23622725-1'),
    ('23694069-1'),
    ('23779248-3'),
    ('23580837-4'),
    ('27126104-7'),
    ('27120870-7'),
    ('27249739-7'),
    ('27167338-8'),
    ('27016431-5'),
    ('26888603-6'),
    ('26845290-7'),
    ('26895736-7'),
    ('27184747-5'),
    ('26746827-3'),
    ('23140755-3'),
    ('23423284-3'),
    ('26777995-3'),
    ('26538327-0'),
    ('26609352-7'),
    ('23051150-0'),
    ('23157963-K'),
    ('23251961-4'),
    ('23277432-0'),
    ('25872208-6'),
    ('26170268-1'),
    ('25847846-0'),
    ('25813764-7'),
    ('25951422-3'),
    ('25471552-2'),
    ('26129705-1'),
    ('26057653-4'),
    ('22353864-9'),
    ('22527377-4'),
    ('23590182-K'),
    ('22599890-6'),
    ('22823463-K'),
    ('22903897-4'),
    ('25372029-8'),
    ('25420647-4'),
    ('25551683-3'),
    ('25441930-3'),
    ('25673719-1'),
    ('25605450-7'),
    ('25354011-7'),
    ('25720765-K'),
    ('25600459-3'),
    ('25509001-1'),
    ('25313893-9'),
    ('25230505-K'),
    ('25121759-9'),
    ('24940204-4'),
    ('24545271-3'),
    ('24626874-6'),
    ('24663905-1'),
    ('24265772-1'),
    ('24237064-3'),
    ('24257000-6'),
    ('23795147-6')
),
objetivo AS (
  SELECT f.id
    FROM public.fee f
    JOIN public.students s ON s.id = f.student_id
   WHERE f.status = 'cancelled'
     AND f.meta->>'exencion' = 'prioritario'
     AND coalesce(f.meta->>'exencion_origen', '') = 'conciliacion'
     AND replace(upper(trim(s.run)), '.', '') NOT IN (SELECT run FROM lista)
)
UPDATE public.fee f
   SET status = 'pending',
       updated_at = now(),
       meta = (f.meta - 'exencion' - 'exencion_origen' - 'exencion_year')
              || jsonb_build_object('exencion_revertida', true, 'exencion_revertida_at', now())
  FROM objetivo o
 WHERE f.id = o.id;