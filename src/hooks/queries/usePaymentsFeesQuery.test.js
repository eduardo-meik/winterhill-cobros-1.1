import { usePaymentsFeesQuery } from './usePaymentsFeesQuery';

const mockUseQuery = jest.fn(options => options.queryFn());
const mockRpc = jest.fn();

jest.mock('@tanstack/react-query', () => ({
  useQuery: (...args) => mockUseQuery(...args),
}));

jest.mock('../../services/supabase', () => ({
  supabase: { rpc: (...args) => mockRpc(...args) },
}));

describe('usePaymentsFeesQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('usa el RPC get_fee_year del año seleccionado en una sola llamada', async () => {
    const fees = [{ id: '1', year_academico: 2026, student: { id: 's1', curso: { id: 'c1', nom_curso: 'Demo' } } }];
    mockRpc.mockResolvedValue({ data: fees, error: null });

    await expect(usePaymentsFeesQuery(2026)).resolves.toEqual(fees);

    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('get_fee_year', { p_year: 2026 });
    const options = mockUseQuery.mock.calls[0][0];
    expect(options.queryKey).toEqual(['payments-fees', 2026]);
    expect(options.staleTime).toBe(5 * 60 * 1000);
  });

  it('propaga el error del RPC', async () => {
    const error = { code: '42501', message: 'RLS_DENIED: solo el personal puede ver los aranceles' };
    mockRpc.mockResolvedValue({ data: null, error });

    await expect(usePaymentsFeesQuery(2026)).rejects.toBe(error);
  });

  it('rechaza una respuesta del RPC que no sea una lista', async () => {
    mockRpc.mockResolvedValue({ data: { total: 0 }, error: null });
    await expect(usePaymentsFeesQuery(2026)).rejects.toThrow('lista de aranceles');

    mockRpc.mockResolvedValue({ data: null, error: null });
    await expect(usePaymentsFeesQuery(2026)).rejects.toThrow('lista de aranceles');
  });
});
