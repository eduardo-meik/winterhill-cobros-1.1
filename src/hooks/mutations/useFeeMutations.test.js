import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFeeMutations } from './useFeeMutations';

const mockSelect = jest.fn();
const mockEq = jest.fn();
const mockUpdate = jest.fn();

jest.mock('../../services/supabase', () => ({
  supabase: { from: () => ({ update: mockUpdate }) },
}));

test('rejects a payment update when the fee status changed concurrently', async () => {
  const builder = { eq: mockEq, select: mockSelect };
  mockUpdate.mockReturnValue(builder);
  mockEq.mockReturnValue(builder);
  mockSelect.mockResolvedValue({ data: [], error: null });
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useFeeMutations(), { wrapper });

  await act(async () => {
    await expect(result.current.updateFee.mutateAsync({
      id: 'fee-1', expectedStatus: 'pending', data: { status: 'paid' },
    })).rejects.toThrow('La cuota cambió de estado');
  });
  expect(mockEq).toHaveBeenCalledWith('status', 'pending');
});
