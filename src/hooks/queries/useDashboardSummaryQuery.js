import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../services/supabase';

/**
 * Resumen del Dashboard calculado en Postgres (get_dashboard_summary).
 * Reemplaza la descarga de las 6.316 cuotas que hacía useFeesQuery.
 */
export function useDashboardSummaryQuery(academicYear, options = {}) {
  return useQuery({
    queryKey: ['dashboard-summary', academicYear],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_dashboard_summary', { p_year: academicYear });
      if (error) {
        throw error;
      }
      return data;
    },
    ...options,
  });
}
