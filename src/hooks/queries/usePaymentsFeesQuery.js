import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../services/supabase';

/**
 * Hook de la pantalla de Aranceles: cuotas del año seleccionado con las columnas que usa la UI.
 * Usa el RPC `get_fee_year` (migración 20261217120000): una sola llamada, sin tope de filas
 * ni costo de RLS por fila, y solo para personal (`is_staff()`).
 */
export function usePaymentsFeesQuery(year, options = {}) {
  return useQuery({
    queryKey: ['payments-fees', year],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_fee_year', { p_year: year });
      if (error) throw error;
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
