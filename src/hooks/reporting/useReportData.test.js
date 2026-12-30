import { act, renderHook, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import { useReportData } from './useReportData';

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {
    success: jest.fn(),
    error: jest.fn(),
    loading: jest.fn(() => 'loading-id'),
    dismiss: jest.fn(),
    promise: jest.fn(),
  },
}));

jest.mock('../../contexts/AcademicYearContext', () => ({
  useAcademicYear: () => ({ academicYear: 2026 }),
}));

const mockFrom = jest.fn();
const mockRange = jest.fn();
let feeBuilder;
let refTables;
let refRangeCalls;
let refSelectCalls;

jest.mock('../../services/supabase', () => ({
  supabase: { from: (...args) => mockFrom(...args) },
}));

const REF_DATA = {
  guardians: [{ id: 'g1', last_name: 'PEREZ', first_name: 'ANA', run: '1-9' }],
  cursos: [{ id: 'c1', nom_curso: '1 BASICO A', nivel: 'Basica' }],
  students: [{ id: 's1', first_name: 'LUIS', apellido_paterno: 'PEREZ', whole_name: 'LUIS PEREZ', run: '2-7' }],
  student_guardian: [{ student_id: 's1', guardian_id: 'g1' }],
};

function makeFeeBuilder() {
  const builder = {};
  ['select', 'order', 'eq', 'gte', 'lte', 'in', 'limit'].forEach(method => {
    builder[method] = jest.fn(() => builder);
  });
  builder.range = mockRange;
  return builder;
}

function makeRefBuilder(table) {
  const builder = {};
  builder.select = jest.fn((...args) => { refSelectCalls[table].push(args[1]); return builder; });
  builder.order = jest.fn(() => builder);
  builder.in = jest.fn(() => builder);
  builder.range = (start, end) => {
    refRangeCalls[table].push([start, end]);
    const all = refTables[table];
    return Promise.resolve({ data: all.slice(start, Math.min(end + 1, start + 1000)), count: all.length, error: null });
  };
  return builder;
}

const FEES = Array.from({ length: 1234 }, (_, i) => ({
  id: `fee-${i}`,
  student_id: 's1',
  year_academico: 2026,
  status: 'paid',
  student: { id: 's1', curso: { id: 'c1', nom_curso: '1 BASICO A', nivel: 110 } },
}));

const pageOf = (start, end) => Promise.resolve({
  data: FEES.slice(start, Math.min(end + 1, start + 1000)),
  count: FEES.length,
  error: null,
});

describe('useReportData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    feeBuilder = makeFeeBuilder();
    refTables = {
      guardians: [...REF_DATA.guardians],
      cursos: [...REF_DATA.cursos],
      students: [...REF_DATA.students],
      student_guardian: [...REF_DATA.student_guardian],
    };
    refRangeCalls = { guardians: [], cursos: [], students: [], student_guardian: [] };
    refSelectCalls = { guardians: [], cursos: [], students: [], student_guardian: [] };
    mockFrom.mockImplementation(table => (table === 'fee' ? feeBuilder : makeRefBuilder(table)));
    mockRange.mockImplementation(pageOf);
  });

  it('handleResetFilters recarga todo el año por el camino paginado, sin limit(500)', async () => {
    const { result } = renderHook(() => useReportData());
    await waitFor(() => expect(result.current.data).toHaveLength(FEES.length));

    expect(feeBuilder.select.mock.calls[0][1]).toEqual({ count: 'exact' });
    expect(feeBuilder.order.mock.calls[0]).toEqual(['id', { ascending: true }]);
    expect(feeBuilder.limit).not.toHaveBeenCalled();

    mockRange.mockClear();
    toast.success.mockClear();

    await act(async () => {
      await result.current.handleResetFilters();
    });

    expect(result.current.data).toHaveLength(FEES.length);
    expect(mockRange.mock.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(feeBuilder.limit).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Filtros restablecidos exitosamente');
  });

  it('handleResetFilters no muestra éxito si la recarga falla', async () => {
    const { result } = renderHook(() => useReportData());
    await waitFor(() => expect(result.current.data).toHaveLength(FEES.length));
    toast.success.mockClear();

    mockRange.mockResolvedValue({ data: null, count: null, error: new Error('boom') });

    await act(async () => {
      await result.current.handleResetFilters();
    });

    expect(result.current.data).toEqual([]);
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('carga todos los datos de referencia cuando superan 1.000 filas', async () => {
    refTables.guardians = Array.from({ length: 1234 }, (_, i) => ({
      id: `g-${i}`, first_name: 'ANA', last_name: `L${String(i).padStart(4, '0')}`, run: `${i}-9`,
    }));
    refTables.students = Array.from({ length: 1100 }, (_, i) => ({
      id: `s-${i}`, first_name: 'LUIS', apellido_paterno: `P${i}`, whole_name: `LUIS P${i}`, run: `${i}-9`,
    }));
    refTables.student_guardian = Array.from({ length: 1500 }, (_, i) => ({
      student_id: `s-${i % 1100}`, guardian_id: `g-${i}`,
    }));

    const { result } = renderHook(() => useReportData());
    await waitFor(() => expect(result.current.guardians).toHaveLength(1234));
    await waitFor(() => expect(result.current.students).toHaveLength(1100));
    await waitFor(() => expect(Object.keys(result.current.guardianDebtMap).length).toBeGreaterThanOrEqual(0));

    expect(refRangeCalls.guardians).toEqual([[0, 999], [1000, 1999]]);
    ['guardians', 'cursos', 'students', 'student_guardian'].forEach(table => {
      expect(refSelectCalls[table].every(opts => opts && opts.count === 'exact')).toBe(true);
    });
    expect(refRangeCalls.students).toEqual([[0, 999], [1000, 1999]]);
    expect(refRangeCalls.student_guardian).toEqual([[0, 999], [1000, 1999]]);
    expect(result.current.guardians[1233].id).toBe('g-1233');
    expect(result.current.students[1099].id).toBe('s-1099');
    expect(result.current.guardianDebtMap).toBeDefined();
  });

  it('handleApplyFilters muestra éxito solo si la carga funciona', async () => {
    const { result } = renderHook(() => useReportData());
    await waitFor(() => expect(result.current.data).toHaveLength(FEES.length));
    toast.loading.mockClear();
    toast.success.mockClear();

    await act(async () => {
      await result.current.handleApplyFilters({ ...result.current.filters, status: 'paid' });
    });

    expect(toast.loading).toHaveBeenCalledWith('Aplicando filtros...');
    expect(toast.success).toHaveBeenCalledWith('Filtros aplicados exitosamente', { id: 'loading-id' });
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it('handleApplyFilters descarta el aviso de carga y no muestra éxito si falla', async () => {
    const { result } = renderHook(() => useReportData());
    await waitFor(() => expect(result.current.data).toHaveLength(FEES.length));
    toast.loading.mockClear();
    toast.success.mockClear();
    toast.dismiss.mockClear();
    toast.error.mockClear();

    mockRange.mockResolvedValue({ data: null, count: null, error: new Error('boom') });

    await act(async () => {
      await result.current.handleApplyFilters({ ...result.current.filters, status: 'paid' });
    });

    expect(toast.loading).toHaveBeenCalledWith('Aplicando filtros...');
    expect(toast.dismiss).toHaveBeenCalledWith('loading-id');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(result.current.data).toEqual([]);
  });

  it('filtra por apoderados paginando student_guardian más allá de 1.000 vínculos', async () => {
    refTables.student_guardian = Array.from({ length: 1234 }, (_, i) => ({
      student_id: i === 0 ? 's1' : `s-${i}`,
      guardian_id: 'g1',
    }));

    const { result } = renderHook(() => useReportData());
    await waitFor(() => expect(result.current.data).toHaveLength(FEES.length));
    refRangeCalls.student_guardian.length = 0;
    toast.success.mockClear();

    await act(async () => {
      await result.current.handleApplyFilters({ ...result.current.filters, guardians: ['g1'] });
    });

    expect(refRangeCalls.student_guardian).toEqual([[0, 999], [1000, 1999]]);
    expect(result.current.data).toHaveLength(FEES.length);
    expect(toast.success).toHaveBeenCalledWith('Filtros aplicados exitosamente', { id: 'loading-id' });
  });

  it('filtra por año en la consulta y expone appliedFilters solo tras aplicar', async () => {
    const { result } = renderHook(() => useReportData());
    await waitFor(() => expect(result.current.data).toHaveLength(FEES.length));
    expect(feeBuilder.eq).toHaveBeenCalledWith('year_academico', 2026);

    feeBuilder.eq.mockClear();
    await act(async () => {
      await result.current.handleApplyFilters({ ...result.current.filters, year: '2025' });
    });

    expect(feeBuilder.eq).toHaveBeenCalledWith('year_academico', 2025);
    expect(result.current.appliedFilters.year).toBe('2025');

    // Cambiar el formulario (debounce de ReportFilters) no toca los filtros aplicados ni la data
    act(() => { result.current.setFilters({ ...result.current.filters, year: '2027', status: 'pending' }); });
    expect(result.current.appliedFilters.year).toBe('2025');
    expect(result.current.appliedFilters.status).toBe('all');
  });

  it('filtra por curso comparando el id del curso embebido en el alumno', async () => {
    const { result } = renderHook(() => useReportData());
    await waitFor(() => expect(result.current.data).toHaveLength(FEES.length));

    await act(async () => {
      await result.current.handleApplyFilters({ ...result.current.filters, courses: ['c1'] });
    });
    expect(result.current.data).toHaveLength(FEES.length);
    expect(result.current.filteredData).toHaveLength(FEES.length);

    await act(async () => {
      await result.current.handleApplyFilters({ ...result.current.filters, courses: ['otro-curso'] });
    });
    expect(result.current.data).toHaveLength(0);
    expect(result.current.filteredData).toHaveLength(0);
  });
});

