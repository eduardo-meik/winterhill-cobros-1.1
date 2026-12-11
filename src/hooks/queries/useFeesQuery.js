import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../services/supabase';

// PostgREST corta cada respuesta en 1000 filas, así que hay que pedir por páginas.
const PAGE_SIZE = 1000;

// Solo las columnas que consumen el Dashboard y sus gráficos.
const FEE_SELECT = `
  id,
  student_id,
  amount,
  status,
  due_date,
  payment_date,
  year_academico,
  es_beca,
  student:students (
    id,
    first_name,
    apellido_paterno,
    whole_name,
    curso:cursos (
      id,
      nom_curso
    )
  )
`;

/**
 * Shared React Query hook for fees by academic year.
 * Uses a single "wide" select that covers all dashboard components,
 * so React Query can deduplicate 6+ parallel requests into 1.
 *
 * @param {number} academicYear
 * @param {object} [options] - extra useQuery options (enabled, select, etc.)
 */
export function useFeesQuery(academicYear, options = {}) {
  // Ignoramos academicYear en el key para cachear un solo listado global
  return useQuery({
    queryKey: ['fees'],
    queryFn: async () => {
      const first = await fetchPage(0, true);
      if (typeof first.count !== 'number') {
        return [...first.data, ...(await fetchRemainingSerially(first.data.length))];
      }

      const offsets = [];
      for (let start = PAGE_SIZE; start < first.count; start += PAGE_SIZE) {
        offsets.push(start);
      }
      const rest = await Promise.all(offsets.map(start => fetchPage(start)));
      return [...first.data, ...rest.flatMap(page => page.data)];
    },
    
    ...options,
  });
}

async function fetchPage(start, withCount = false) {
  const { data, error, count } = await supabase
    .from('fee')
    .select(FEE_SELECT, withCount ? { count: 'exact' } : undefined)
    .order('id', { ascending: true })
    .range(start, start + PAGE_SIZE - 1);

  if (error) {
    throw error;
  }
  return { data: data ?? [], count };
}

// Sin el total no se sabe cuántas páginas faltan: se piden una por una.
async function fetchRemainingSerially(start) {
  const fees = [];
  for (let offset = start; ; offset += PAGE_SIZE) {
    const { data } = await fetchPage(offset);
    fees.push(...data);
    if (data.length < PAGE_SIZE) {
      return fees;
    }
  }
}
