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
 * Shared React Query mutation hooks for fee (payment) operations.
 * Centralises cache invalidation and loading state.
 * Components handle toast messages (they vary per use case).
 * Use `mutateAsync` in components to await the result.
 */
export function useFeeMutations() {
  const queryClient = useQueryClient();

  const invalidateFees = () =>
    queryClient.invalidateQueries({ queryKey: ['fees'] });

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
    onSuccess: () => invalidateFees(),
  });

  const deleteFee = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase
        .from('fee')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => invalidateFees(),
  });

  return { updateFee, deleteFee };
}
