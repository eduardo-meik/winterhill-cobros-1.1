import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../services/supabase';

/**
 * Hook específico para la pantalla de Aranceles.
 * Carga la tabla fee completa en lotes para evitar truncamiento por límite de filas.
 */
export function usePaymentsFeesQuery(options = {}) {
  return useQuery({
    queryKey: ['payments-fees'],
    queryFn: async () => {
      const pageSize = 2000;
      const allFees = [];
      const seenIds = new Set();
      let start = 0;
      let total = null;

      while (true) {
        const { data, error, count } = await supabase
          .from('fee')
          .select(`
            *,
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
          `, { count: 'exact' })
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(start, start + pageSize - 1);

        if (error) {
          throw error;
        }

        if (typeof count !== 'number' || !Array.isArray(data)) {
          throw new Error('No se pudo verificar el total de aranceles.');
        }
        if (total !== null && count !== total) {
          throw new Error('Los aranceles cambiaron durante la carga. Intente nuevamente.');
        }
        total = count;
        for (const fee of data) {
          if (!fee.id || seenIds.has(fee.id)) {
            throw new Error('Se detectaron aranceles duplicados durante la carga. Intente nuevamente.');
          }
          seenIds.add(fee.id);
        }
        allFees.push(...data);
        if (allFees.length === total) {
          break;
        }
        if (data.length === 0 || allFees.length > total) {
          throw new Error('La carga de aranceles está incompleta. Intente nuevamente.');
        }
        start += data.length;
      }

      return allFees;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    ...options,
  });
}