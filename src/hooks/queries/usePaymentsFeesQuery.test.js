import { usePaymentsFeesQuery, fetchFeesByYear } from './usePaymentsFeesQuery';

const mockUseQuery = jest.fn(options => options.queryFn());
const mockRpc = jest.fn();
const mockRange = jest.fn();
const mockOrder = jest.fn();
const mockSelect = jest.fn();
const mockEq = jest.fn();
const mockFrom = jest.fn();

jest.mock('@tanstack/react-query', () => ({
  useQuery: (...args) => mockUseQuery(...args),
}));

jest.mock('../../services/supabase', () => ({
  supabase: {
    rpc: (...args) => mockRpc(...args),
    from: (...args) => mockFrom(...args),
  },
}));

const RPC_MISSING = {
  code: 'PGRST202',
  message: 'Could not find the function public.get_fee_year(p_year) in the schema cache',
};

describe('usePaymentsFeesQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const builder = { select: mockSelect, eq: mockEq, order: mockOrder, range: mockRange };
    mockFrom.mockReturnValue(builder);
    mockSelect.mockReturnValue(builder);
    mockEq.mockReturnValue(builder);
    mockOrder.mockReturnValue(builder);
  });

  it('usa el RPC get_fee_year del año seleccionado en una sola llamada', async () => {
    const fees = [{ id: '1', year_academico: 2026, student: { id: 's1', curso: { id: 'c1', nom_curso: 'Demo' } } }];
    mockRpc.mockResolvedValue({ data: fees, error: null });

    await expect(usePaymentsFeesQuery(2026)).resolves.toEqual(fees);

    expect(mockRpc).toHaveBeenCalledWith('get_fee_year', { p_year: 2026 });
    expect(mockUseQuery.mock.calls[0][0].queryKey).toEqual(['payments-fees', 2026]);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('cae al respaldo REST mientras el RPC no existe en la base', async () => {
    mockRpc.mockResolvedValue({ data: null, error: RPC_MISSING });
    const fees = Array.from({ length: 1000 }, (_, i) => ({ id: String(i) }));
    mockRange.mockResolvedValue({ data: fees, count: fees.length, error: null });

    await expect(usePaymentsFeesQuery(2027)).resolves.toEqual(fees);

    expect(mockFrom).toHaveBeenCalledWith('fee');
    expect(mockEq).toHaveBeenCalledWith('year_academico', 2027);
    expect(mockRange).toHaveBeenCalledWith(0, 1999);
  });

  it('propaga errores reales del RPC sin caer al respaldo', async () => {
    const error = { code: '42501', message: 'RLS_DENIED: solo el personal puede ver los aranceles' };
    mockRpc.mockResolvedValue({ data: null, error });

    await expect(usePaymentsFeesQuery(2026)).rejects.toBe(error);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('rechaza una respuesta del RPC que no sea una lista', async () => {
    mockRpc.mockResolvedValue({ data: { total: 0 }, error: null });
    await expect(usePaymentsFeesQuery(2026)).rejects.toThrow('lista de aranceles');
  });
});

describe('fetchFeesByYear (respaldo REST)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const builder = { select: mockSelect, eq: mockEq, order: mockOrder, range: mockRange };
    mockFrom.mockReturnValue(builder);
    mockSelect.mockReturnValue(builder);
    mockEq.mockReturnValue(builder);
    mockOrder.mockReturnValue(builder);
  });

  it('pide solo el año, el total una vez y el resto de páginas en paralelo', async () => {
    const fees = Array.from({ length: 2501 }, (_, i) => ({ id: String(i) }));
    const pending = {};
    mockRange.mockImplementation((start, end) => {
      if (start === 0) {
        return Promise.resolve({
          data: fees.slice(0, Math.min(end + 1, 1000)),
          count: fees.length,
          error: null,
        });
      }
      // Las páginas siguientes quedan pendientes hasta que el test lo decide.
      return new Promise((resolve) => {
        pending[start] = () => resolve({
          data: fees.slice(start, Math.min(end + 1, start + 1000)),
          count: null,
          error: null,
        });
      });
    });

    const promise = fetchFeesByYear(2026);

    // Ambas páginas siguientes se pidieron antes de que la primera termine.
    await Promise.resolve();
    await Promise.resolve();
    expect(Object.keys(pending).map(Number).sort()).toEqual([1000, 2000]);

    pending[1000]();
    pending[2000]();
    await expect(promise).resolves.toEqual(fees);

    expect(mockEq).toHaveBeenCalledWith('year_academico', 2026);
    expect(mockRange.mock.calls).toEqual([[0, 1999], [1000, 2999], [2000, 3999]]);
    expect(mockOrder.mock.calls.map(call => call[0])).toEqual([
      'created_at', 'id', 'created_at', 'id', 'created_at', 'id',
    ]);
    // El count exacto solo se pide en la página 1.
    expect(mockSelect.mock.calls[0][1]).toEqual({ count: 'exact' });
    expect(mockSelect.mock.calls.slice(1).map(call => call[1])).toEqual([undefined, undefined]);
    // Columnas acotadas: no trae `*` y sí el alumno y su curso.
    expect(mockSelect.mock.calls[0][0]).toContain('student:students');
    expect(mockSelect.mock.calls[0][0]).toContain('curso:cursos');
    expect(mockSelect.mock.calls[0][0]).not.toContain('*');
  });

  it('termina en el total exacto sin pedir una página de más', async () => {
    const fees = Array.from({ length: 866 }, (_, i) => ({ id: String(i) }));
    mockRange.mockResolvedValue({ data: fees, count: fees.length, error: null });
    await expect(fetchFeesByYear(2027)).resolves.toEqual(fees);
    expect(mockRange).toHaveBeenCalledTimes(1);
  });

  it('acepta un resultado vacío pero rechaza un total ausente', async () => {
    mockRange.mockResolvedValueOnce({ data: [], count: 0, error: null });
    await expect(fetchFeesByYear(2027)).resolves.toEqual([]);

    mockRange.mockResolvedValueOnce({ data: [], count: null, error: null });
    await expect(fetchFeesByYear(2027)).rejects.toThrow('total de aranceles');
  });

  it('rechaza resultados incompletos o que crecieron durante la carga', async () => {
    mockRange
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [], count: null, error: null });
    await expect(fetchFeesByYear(2026)).rejects.toThrow('incompleta');

    mockRange.mockReset()
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [{ id: '2' }, { id: '3' }], count: null, error: null });
    await expect(fetchFeesByYear(2026)).rejects.toThrow('cambiaron');

    mockRange.mockReset()
      .mockResolvedValueOnce({ data: [], count: 3, error: null });
    await expect(fetchFeesByYear(2026)).rejects.toThrow('incompleta');
  });

  it('rechaza filas duplicadas y errores en páginas posteriores', async () => {
    mockRange
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: null, error: null });
    await expect(fetchFeesByYear(2026)).rejects.toThrow('duplicados');

    const error = new Error('Supabase no disponible');
    mockRange.mockReset()
      .mockResolvedValueOnce({ data: [{ id: '1' }], count: 2, error: null })
      .mockResolvedValueOnce({ data: null, count: null, error });
    await expect(fetchFeesByYear(2026)).rejects.toBe(error);
  });

  it('rechaza un error en la primera página', async () => {
    const error = new Error('permission denied');
    mockRange.mockResolvedValueOnce({ data: null, count: null, error });
    await expect(fetchFeesByYear(2026)).rejects.toBe(error);
  });
});