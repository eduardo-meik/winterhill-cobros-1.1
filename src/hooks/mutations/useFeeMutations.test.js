import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFeeMutations, guardStatuses } from './useFeeMutations';

const mockSelect = jest.fn();
const mockIn = jest.fn();
const mockEq = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();

jest.mock('../../services/supabase', () => ({
  supabase: { from: () => ({ update: mockUpdate, delete: mockDelete }) },
}));

function renderMutations() {
  const builder = { eq: mockEq, in: mockIn, select: mockSelect };
  mockUpdate.mockReturnValue(builder);
  mockEq.mockReturnValue(builder);
  mockIn.mockReturnValue(builder);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(() => useFeeMutations(), { wrapper });
  return { ...hook, client };
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('rechaza la actualizacion cuando la cuota cambio de estado', async () => {
  const { result } = renderMutations();
  mockSelect.mockResolvedValue({ data: [], error: null });

  await act(async () => {
    await expect(result.current.updateFee.mutateAsync({
      id: 'fee-1', expectedStatus: 'pending', data: { status: 'paid' },
    })).rejects.toThrow('La cuota cambió de estado');
  });
  expect(mockIn).toHaveBeenCalledWith('status', ['pending']);
});

test('acepta cuotas impagas vencidas que en la base siguen pending', async () => {
  const { result } = renderMutations();
  mockSelect.mockResolvedValue({ data: [{ id: 'fee-1' }], error: null });

  await act(async () => {
    await result.current.updateFee.mutateAsync({
      id: 'fee-1', expectedStatus: 'overdue', data: { status: 'paid' },
    });
  });
  expect(mockIn).toHaveBeenCalledWith('status', ['overdue', 'pending']);
});

test('guardStatuses equipara el estado derivado con el guardado', () => {
  expect(guardStatuses('overdue')).toEqual(['overdue', 'pending']);
  expect(guardStatuses('pending')).toEqual(['pending']);
  expect(guardStatuses('paid')).toEqual(['paid']);
  expect(guardStatuses('cancelled')).toEqual(['cancelled']);
});

test('al guardar refresca la lista de Aranceles y el Dashboard, no una clave inexistente', async () => {
  const { result, client } = renderMutations();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  mockSelect.mockResolvedValue({ data: [{ id: 'fee-1' }], error: null });

  await act(async () => {
    await result.current.updateFee.mutateAsync({
      id: 'fee-1', expectedStatus: 'pending', data: { status: 'paid' },
    });
  });

  const keys = invalidate.mock.calls.map(([arg]) => arg.queryKey);
  expect(keys).toContainEqual(['payments-fees']);
  expect(keys).toContainEqual(['dashboard-summary']);
  expect(keys).not.toContainEqual(['fees']);
});

test('refleja el pago en la lista del año en caché al instante, sin esperar la recarga', async () => {
  const { result, client } = renderMutations();
  client.setQueryData(['payments-fees', 2026], [
    { id: 'fee-1', status: 'pending', num_boleta: null },
    { id: 'fee-2', status: 'pending', num_boleta: null },
  ]);
  mockSelect.mockResolvedValue({ data: [{ id: 'fee-1' }], error: null });

  await act(async () => {
    await result.current.updateFee.mutateAsync({
      id: 'fee-1', expectedStatus: 'pending', data: { status: 'paid', num_boleta: '123' },
    });
  });

  const fees = client.getQueryData(['payments-fees', 2026]);
  expect(fees[0]).toMatchObject({ id: 'fee-1', status: 'paid', num_boleta: '123' });
  expect(fees[1]).toMatchObject({ id: 'fee-2', status: 'pending' });
});

test('al eliminar un pago lo saca de la lista del año en caché al instante', async () => {
  const { result, client } = renderMutations();
  client.setQueryData(['payments-fees', 2026], [{ id: 'fee-1' }, { id: 'fee-2' }]);
  mockDelete.mockReturnValue({ eq: jest.fn().mockResolvedValue({ error: null }) });

  await act(async () => {
    await result.current.deleteFee.mutateAsync('fee-1');
  });

  expect(client.getQueryData(['payments-fees', 2026])).toEqual([{ id: 'fee-2' }]);
});

test('si el guardado falla por estado desactualizado igual refresca la lista', async () => {
  const { result, client } = renderMutations();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  mockSelect.mockResolvedValue({ data: [], error: null });

  await act(async () => {
    await expect(result.current.updateFee.mutateAsync({
      id: 'fee-1', expectedStatus: 'overdue', data: { status: 'paid' },
    })).rejects.toThrow('La cuota cambió de estado');
  });

  expect(invalidate.mock.calls.map(([arg]) => arg.queryKey)).toContainEqual(['payments-fees']);
});
