const mockRpc = jest.fn();

jest.mock('../supabase', () => ({
  supabase: { rpc: (...args: any[]) => mockRpc(...args) },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() },
}));

jest.mock('../../contracts/templates', () => ({
  templates: { prestacion: '', pagare: '', descuento: '', pagarerepac: '', pagare_deuda: '', prioritario: '' },
}));

import { getGuardianOutstandingDebt } from '../matricula';

beforeEach(() => mockRpc.mockReset());

describe('getGuardianOutstandingDebt', () => {
  it('excluye las cuotas del año que se está matriculando (p_year)', async () => {
    mockRpc.mockResolvedValueOnce({ data: { total: 0, items: [] }, error: null });

    const debt = await getGuardianOutstandingDebt('g-1', 2027);

    expect(mockRpc).toHaveBeenCalledWith('get_guardian_outstanding_debt', { guardian_id: 'g-1', p_year: 2027 });
    expect(debt).toEqual({ total: 0, items: [] });
  });

  it('sin año (repactación) manda p_year null y conserva la deuda vencida', async () => {
    mockRpc.mockResolvedValueOnce({ data: { total: 150000, items: [{ amount: 150000 }] }, error: null });

    const debt = await getGuardianOutstandingDebt('g-1');

    expect(mockRpc).toHaveBeenCalledWith('get_guardian_outstanding_debt', { guardian_id: 'g-1', p_year: null });
    expect(debt?.total).toBe(150000);
  });
});
