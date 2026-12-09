import { usePaymentsFeesQuery } from './usePaymentsFeesQuery';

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

describe('usePaymentsFeesQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const builder = { select: mockSelect, order: mockOrder, range: mockRange };
    mockFrom.mockReturnValue(builder);
    mockSelect.mockReturnValue(builder);
    mockOrder.mockReturnValue(builder);
  });

  it('loads every row even when the server caps pages below the requested size', async () => {
    const fees = Array.from({ length: 2501 }, (_, i) => ({ id: String(i) }));
    mockRange.mockImplementation((start, end) => Promise.resolve({
      data: fees.slice(start, Math.min(end + 1, start + 1000)),
      count: fees.length,
      error: null,
    }));

    await expect(usePaymentsFeesQuery()).resolves.toEqual(fees);
    expect(mockRange.mock.calls).toEqual([[0, 1999], [1000, 2999], [2000, 3999]]);
    expect(mockSelect.mock.calls[0][1]).toEqual({ count: 'exact' });
    expect(mockOrder.mock.calls.map(call => call[0])).toEqual([
      'created_at', 'id', 'created_at', 'id', 'created_at', 'id',
    ]);
  });

  it('finishes at the exact count without requesting a page past the end', async () => {
    const fees = Array.from({ length: 1000 }, (_, i) => ({ id: String(i) }));
    mockRange.mockResolvedValue({ data: fees, count: fees.length, error: null });
    await expect(usePaymentsFeesQuery()).resolves.toEqual(fees);
    expect(mockRange).toHaveBeenCalledTimes(1);
  });

  it('accepts an empty result but rejects a missing count', async () => {
    mockRange.mockResolvedValueOnce({ data: [], count: 0, error: null });
    await expect(usePaymentsFeesQuery()).resolves.toEqual([]);

    mockRange.mockResolvedValueOnce({ data: [], count: null, error: null });
    await expect(usePaymentsFeesQuery()).rejects.toThrow('total de aranceles');
  });

  it('rejects incomplete or changing results rather than returning a partial export', async () => {
    mockRange
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [], count: 2, error: null });
    await expect(usePaymentsFeesQuery()).rejects.toThrow('incompleta');

    mockRange.mockReset()
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [{ id: '2' }], count: 3, error: null });
    await expect(usePaymentsFeesQuery()).rejects.toThrow('cambiaron');
  });

  it('rejects duplicate rows and later page errors', async () => {
    mockRange
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null });
    await expect(usePaymentsFeesQuery()).rejects.toThrow('duplicados');

    const error = new Error('Supabase no disponible');
    mockRange.mockReset()
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: null, count: null, error });
    await expect(usePaymentsFeesQuery()).rejects.toBe(error);
  });
});
