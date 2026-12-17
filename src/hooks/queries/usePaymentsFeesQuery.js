import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../services/supabase';

/**
 * Columnas de `fee` que usa la pantalla de Aranceles (tabla, filtros, detalle y export).
 * `created_at` se ordena en servidor; `institucion_financiera` la muestra el detalle de pago.
 */
export const PAYMENTS_FEES_SELECT = `
  id,
  student_id,
  year_academico,
  numero_cuota,
  amount,
  due_date,
  payment_date,
  status,
  payment_method,
  num_boleta,
  mov_bancario,
  notes,
  created_at,
  institucion_financiera,
  student:students (
    id,
    first_name,
    apellido_paterno,
    apellido_materno,
    whole_name,
    run,
    curso:cursos (
      id,
      nom_curso
    )
  )
`;

const PAGE_SIZE = 2000;

function fetchPage(year, start, withCount) {
  return supabase
    .from('fee')
    .select(PAYMENTS_FEES_SELECT, withCount ? { count: 'exact' } : undefined)
    .eq('year_academico', year)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(start, start + PAGE_SIZE - 1);
}

/**
 * Hook específico para la pantalla de Aranceles.
 * Trae solo las cuotas del año seleccionado, con las columnas que usa la UI.
 * Pide el total una sola vez (página 1) y el resto de las páginas en paralelo;
 * el servidor limita cada respuesta (~1.000 filas), así que se pagina hasta el total.
 */
export function usePaymentsFeesQuery(year, options = {}) {
  return useQuery({
    queryKey: ['payments-fees', year],
    queryFn: async () => {
      const first = await fetchPage(year, 0, true);
      if (first.error) throw first.error;

      const firstRows = first.data;
      const total = first.count;
      if (typeof total !== 'number' || !Array.isArray(firstRows)) {
        throw new Error('No se pudo verificar el total de aranceles.');
      }

      const seenIds = new Set();
      const allFees = [];
      const collect = (data) => {
        for (const fee of data) {
          if (!fee.id || seenIds.has(fee.id)) {
            throw new Error('Se detectaron aranceles duplicados durante la carga. Intente nuevamente.');
          }
          seenIds.add(fee.id);
        }
        allFees.push(...data);
      };
      collect(firstRows);

      if (allFees.length > total) {
        throw new Error('La carga de aranceles está incompleta. Intente nuevamente.');
      }
      if (allFees.length < total) {
        if (firstRows.length === 0) {
          throw new Error('La carga de aranceles está incompleta. Intente nuevamente.');
        }
        const step = firstRows.length;
        const starts = [];
        for (let start = step; start < total; start += step) starts.push(start);
        const pages = await Promise.all(starts.map((start) => fetchPage(year, start, false)));
        for (const page of pages) {
          if (page.error) throw page.error;
          if (!Array.isArray(page.data)) {
            throw new Error('La carga de aranceles está incompleta. Intente nuevamente.');
          }
          collect(page.data);
        }
      }

      if (allFees.length > total) {
        throw new Error('Los aranceles cambiaron durante la carga. Intente nuevamente.');
      }
      if (allFees.length !== total) {
        throw new Error('La carga de aranceles está incompleta. Intente nuevamente.');
      }
      return allFees;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    ...options,
  });
}