import { useGuardiansQuery } from './useGuardiansQuery';

const mockUseQuery = jest.fn(options => options.queryFn());
const mockRange = jest.fn();
const mockOrder = jest.fn();
const mockSelect = jest.fn();
const mockFrom = jest.fn();

jest.mock('@tanstack/react-query', () => ({
  useQuery: (...args) => mockUseQuery(...args),
}));

jest.mock('../../services/supabase', () => ({
  supabase: { from: (...args) => mockFrom(...args) },
}));

describe('useGuardiansQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const builder = { select: mockSelect, order: mockOrder, range: mockRange };
    mockFrom.mockReturnValue(builder);
    mockSelect.mockReturnValue(builder);
    mockOrder.mockReturnValue(builder);
  });

  it('loads every guardian when the server caps each page at 1.000 rows', async () => {
    const guardians = Array.from({ length: 1234 }, (_, i) => ({ id: String(i) }));
    mockRange.mockImplementation((start, end) => Promise.resolve({
      data: guardians.slice(start, Math.min(end + 1, start + 1000)),
      count: guardians.length,
      error: null,
    }));

    await expect(useGuardiansQuery()).resolves.toEqual(guardians);
    expect(mockFrom).toHaveBeenCalledWith('guardians');
    expect(mockRange.mock.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(mockSelect.mock.calls[0][1]).toEqual({ count: 'exact' });
    expect(mockOrder.mock.calls.map(call => call[0])).toEqual([
      'last_name', 'id', 'last_name', 'id',
    ]);
    expect(mockUseQuery.mock.calls[0][0].queryKey).toEqual(['guardians']);
  });

  it('rejects a truncated, duplicated or uncounted answer instead of hiding guardians', async () => {
    mockRange
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [], count: 2, error: null });
    await expect(useGuardiansQuery()).rejects.toThrow('incompleta');

    mockRange.mockReset()
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null });
    await expect(useGuardiansQuery()).rejects.toThrow('duplicados');

    mockRange.mockReset()
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [{ id: '2' }, { id: '3' }], count: 3, error: null });
    await expect(useGuardiansQuery()).rejects.toThrow('cambiaron');

    mockRange.mockReset().mockResolvedValueOnce({ data: [], count: null, error: null });
    await expect(useGuardiansQuery()).rejects.toThrow('total de apoderados');
  });

  it('propagates the query error', async () => {
    const error = new Error('permission denied');
    mockRange.mockResolvedValueOnce({ data: null, count: null, error });
    await expect(useGuardiansQuery()).rejects.toBe(error);
  });
});
