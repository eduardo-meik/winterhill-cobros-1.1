import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../services/supabase';

/**
 * Shared React Query hook for guardians.
 * The server caps responses (1.000 rows), so it pages until the reported
 * total is reached and fails instead of returning a truncated list.
 *
 * @param {object} [options] - extra useQuery options (enabled, select, etc.)
 */
export function useGuardiansQuery(options = {}) {
  return useQuery({
    queryKey: ['guardians'],
    queryFn: async () => {
      const pageSize = 1000;
      const rows = [];
      const seen = new Set();
      let total = null;
      let start = 0;

      while (true) {
        const { data, error, count } = await supabase
          .from('guardians')
          .select('*', { count: 'exact' })
          .order('last_name', { ascending: true })
          .order('id', { ascending: true })
          .range(start, start + pageSize - 1);

        if (error) throw error;
        if (typeof count !== 'number' || !Array.isArray(data)) {
          throw new Error('No se pudo verificar el total de apoderados');
        }
        if (total !== null && count !== total) {
          throw new Error('Los apoderados cambiaron durante la carga');
        }
        total = count;
        for (const guardian of data) {
          if (!guardian.id || seen.has(guardian.id)) {
            throw new Error('Se detectaron apoderados duplicados durante la carga');
          }
          seen.add(guardian.id);
        }
        rows.push(...data);
        if (rows.length === total) break;
        if (data.length === 0 || rows.length > total) {
          throw new Error('La carga de apoderados está incompleta');
        }
        start += data.length;
      }

      return rows;
    },

    ...options,
  });
}
