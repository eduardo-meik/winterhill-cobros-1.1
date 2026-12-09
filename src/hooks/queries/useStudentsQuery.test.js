import { useStudentsQuery } from './useStudentsQuery';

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

describe('useStudentsQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const builder = { select: mockSelect, order: mockOrder, range: mockRange };
    mockFrom.mockReturnValue(builder);
    mockSelect.mockReturnValue(builder);
    mockOrder.mockReturnValue(builder);
  });

  it('loads every student when the server caps each page at 1.000 rows', async () => {
    const students = Array.from({ length: 1234 }, (_, i) => ({ id: String(i) }));
    mockRange.mockImplementation((start, end) => Promise.resolve({
      data: students.slice(start, Math.min(end + 1, start + 1000)),
      count: students.length,
      error: null,
    }));

    await expect(useStudentsQuery()).resolves.toEqual(students);
    expect(mockRange.mock.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(mockSelect.mock.calls[0][1]).toEqual({ count: 'exact' });
    expect(mockOrder.mock.calls.map(call => call[0])).toEqual([
      'apellido_paterno', 'id', 'apellido_paterno', 'id',
    ]);
  });

  it('rejects a truncated or duplicated answer instead of hiding students', async () => {
    mockRange
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [], count: 2, error: null });
    await expect(useStudentsQuery()).rejects.toThrow('incompleta');

    mockRange.mockReset()
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null });
    await expect(useStudentsQuery()).rejects.toThrow('duplicados');

    mockRange.mockReset().mockResolvedValueOnce({ data: [], count: null, error: null });
    await expect(useStudentsQuery()).rejects.toThrow('total de estudiantes');
  });
});
