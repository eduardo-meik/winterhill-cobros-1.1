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
 * Respaldo por REST si el RPC `get_fee_year` todavía no está aplicado en la base
 * (migración 20261217120000): filtra por año, pide el total una sola vez (página 1)
 * y trae el resto de las páginas en paralelo. El servidor limita cada respuesta (~1.000 filas).
 */
export async function fetchFeesByYear(year) {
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
}

function isMissingRpc(error) {
  const code = error?.code || '';
  const message = String(error?.message || '');
  return code === 'PGRST202' || /could not find the function/i.test(message);
}

/**
 * Hook específico para la pantalla de Aranceles.
 * Trae solo las cuotas del año seleccionado con las columnas que usa la UI.
 * Usa el RPC `get_fee_year` (una sola llamada, sin tope de filas ni costo de RLS por fila)
 * y cae al respaldo REST mientras el RPC no exista en la base.
 */
export function usePaymentsFeesQuery(year, options = {}) {
  return useQuery({
    queryKey: ['payments-fees', year],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_fee_year', { p_year: year });
      if (error) {
        if (isMissingRpc(error)) return fetchFeesByYear(year);
        throw error;
      }
      if (!Array.isArray(data)) {
        throw new Error('No se pudo cargar la lista de aranceles.');
      }
      return data;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    ...options,
  });
}