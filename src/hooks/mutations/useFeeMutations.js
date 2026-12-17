import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../services/supabase';

/**
 * El estado que muestra la UI puede ser derivado: una cuota impaga con
 * vencimiento pasado se muestra "overdue" aunque en la base siga "pending"
 * (fee nunca cambia ese estado sola). Para el control de concurrencia ambos
 * estados significan lo mismo: la cuota sigue impaga.
 */
export function guardStatuses(status) {
  return status === 'overdue' ? ['overdue', 'pending'] : [status];
}

/**
 * Refresca las vistas que leen cuotas: Aranceles (['payments-fees']) y el
 * resumen del Dashboard. La lista guarda caché 5 min, así que sin esto sigue
 * mostrando el estado anterior y el siguiente guardado choca con el control
 * de estado ("La cuota cambió de estado").
 */
export function invalidateFeeQueries(queryClient) {
  queryClient.invalidateQueries({ queryKey: ['payments-fees'] });
  queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
}

/**
 * Shared React Query mutation hooks for fee (payment) operations.
 * Centralises cache invalidation and loading state.
 * Components handle toast messages (they vary per use case).
 * Use `mutateAsync` in components to await the result.
 */
export function useFeeMutations() {
  const queryClient = useQueryClient();

  const invalidateFees = () => invalidateFeeQueries(queryClient);

  const updateFee = useMutation({
    mutationFn: async ({ id, data, expectedStatus }) => {
      const { data: updated, error } = await supabase
        .from('fee')
        .update(data)
        .eq('id', id)
        .in('status', guardStatuses(expectedStatus))
        .select('id');
      if (error) throw error;
      if (!updated?.length) {
        throw new Error('La cuota cambió de estado. Actualice la información antes de modificarla.');
      }
    },
    onSuccess: (_result, variables) => {
      // La recarga de Aranceles tarda segundos: el cambio se refleja al instante
      // en la lista (de cualquier año en caché) y la invalidación solo reconcilia después.
      queryClient.setQueriesData({ queryKey: ['payments-fees'] }, (fees) =>
        Array.isArray(fees)
          ? fees.map((fee) => (fee.id === variables.id ? { ...fee, ...variables.data } : fee))
          : fees,
      );
    },
    onSettled: invalidateFees,
  });

  const deleteFee = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase
        .from('fee')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: (_result, id) => {
      queryClient.setQueriesData({ queryKey: ['payments-fees'] }, (fees) =>
        Array.isArray(fees) ? fees.filter((fee) => fee.id !== id) : fees,
      );
    },
    onSettled: invalidateFees,
  });

  return { updateFee, deleteFee };
}
