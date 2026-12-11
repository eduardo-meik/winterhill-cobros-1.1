import { useFeesQuery } from './useFeesQuery';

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

const rows = (count, from = 0) => Array.from({ length: count }, (_, i) => ({ id: String(from + i) }));

describe('useFeesQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const builder = { select: mockSelect, order: mockOrder, range: mockRange };
    mockFrom.mockReturnValue(builder);
    mockSelect.mockReturnValue(builder);
    mockOrder.mockReturnValue(builder);
  });

  it('trae todas las cuotas, no solo las primeras 1000', async () => {
    mockRange.mockImplementation((start, end) => Promise.resolve({
      data: rows(Math.min(end + 1, 2501) - start, start),
      count: 2501,
      error: null,
    }));

    await expect(useFeesQuery(2026)).resolves.toHaveLength(2501);
    expect(mockSelect.mock.calls[0][1]).toEqual({ count: 'exact' });
    expect(mockRange.mock.calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    expect(mockOrder.mock.calls.every(call => call[0] === 'id')).toBe(true);
  });

  it('pide las páginas siguientes una por una si el servidor no informa el total', async () => {
    mockRange
      .mockResolvedValueOnce({ data: rows(1000), count: null, error: null })
      .mockResolvedValueOnce({ data: rows(1, 1000), count: null, error: null });

    await expect(useFeesQuery(2026)).resolves.toHaveLength(1001);
    expect(mockRange.mock.calls).toEqual([[0, 999], [1000, 1999]]);
  });

  it('devuelve una lista vacía cuando no hay cuotas', async () => {
    mockRange.mockResolvedValue({ data: [], count: 0, error: null });
    await expect(useFeesQuery(2026)).resolves.toEqual([]);
  });

  it('propaga el error de cualquier página', async () => {
    const error = new Error('Supabase no disponible');
    mockRange
      .mockResolvedValueOnce({ data: rows(1000), count: 2000, error: null })
      .mockResolvedValueOnce({ data: null, count: null, error });

    await expect(useFeesQuery(2026)).rejects.toBe(error);
  });
});
