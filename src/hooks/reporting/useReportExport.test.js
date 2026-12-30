import { renderHook, act } from '@testing-library/react';
import { calculateSummaryData, buildMatriculaCriteria, useReportExport } from './useReportExport';
import { generateLibroMatriculaReport } from '../../services/reporting';

jest.mock('../../components/reporting/PDFReport', () => ({ PDFReport: () => null }));
jest.mock('../../services/reporting', () => ({
  generateLibroMatriculaReport: jest.fn(),
  generateFiconReport: jest.fn(),
  generateChequesReport: jest.fn(),
}));
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { error: jest.fn(), success: jest.fn(), loading: jest.fn(), dismiss: jest.fn() },
}));

const localIso = (offsetDays) => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

describe('report debt summary', () => {
  it('excludes beca fees from debt totals', () => {
    const summary = calculateSummaryData([
      { status: 'pending', amount: 100, due_date: localIso(30) },
      { status: 'overdue', amount: 500, due_date: localIso(-10), es_beca: true },
    ]);
    expect(summary.totalOverdue).toBe(0);
    expect(summary.totalPending).toBe(100);
    expect(summary.delinquencyRate).toBe('0.0');
  });

  it('computes overdue from calendar dates, not the stored status', () => {
    const summary = calculateSummaryData([
      { status: 'pending', amount: 200, due_date: localIso(-1) },
      { status: 'overdue', amount: 300, due_date: localIso(5) },
      { status: 'pending', amount: 50, due_date: localIso(0) },
    ]);
    expect(summary.totalOverdue).toBe(200);
    expect(summary.totalPending).toBe(350);
  });

  it('ignores cancelled fees and keeps paid totals', () => {
    const summary = calculateSummaryData([
      { status: 'paid', amount: 400, due_date: localIso(-100) },
      { status: 'cancelled', amount: 900, due_date: localIso(-100) },
    ]);
    expect(summary).toMatchObject({ totalPaid: 400, totalOverdue: 0, totalPending: 0, delinquencyRate: '0.0' });
  });
});

const baseFilters = {
  status: 'all', guardians: [], courses: [], students: [],
  startDate: '', endDate: '', month: 'all', year: '2025',
};

describe('buildMatriculaCriteria', () => {
  it('traduce el año y fija matrículas finalizadas', () => {
    const criteria = buildMatriculaCriteria(baseFilters);
    expect(criteria.year).toBe(2025);
    expect(criteria.enrollmentStatus).toBe('completed');
    expect(criteria.runs).toBeNull();
    expect(criteria.courseNames).toBeNull();
    expect(criteria.guardianIds).toBeNull();
    expect(criteria.labels['Año']).toBe('2025');
  });

  it('traduce estudiantes, cursos, fechas y mes a RUN y nombres de curso', () => {
    const criteria = buildMatriculaCriteria(
      { ...baseFilters, students: ['s1'], courses: ['c1'], startDate: '2025-03-01', endDate: '2025-03-31', month: '3' },
      {
        courses: [{ id: 'c1', nom_curso: '1 BASICO A' }, { id: 'c2', nom_curso: '2 BASICO A' }],
        students: [{ id: 's1', name: 'LUIS', run: '12.345.678-5' }, { id: 's2', name: 'ANA', run: '11.111.111-1' }],
      }
    );
    expect([...criteria.runs]).toEqual(['123456785']);
    expect([...criteria.studentIds]).toEqual(['s1']);
    expect([...criteria.courseNames]).toEqual(['1 BASICO A']);
    expect(criteria.dateFrom).toBe('2025-03-01');
    expect(criteria.dateTo).toBe('2025-03-31');
    expect(criteria.month).toBe(3);
    expect(criteria.guardianIds).toBeNull();
  });

  it('deriva los estudiantes del apoderado seleccionado', () => {
    const criteria = buildMatriculaCriteria(
      { ...baseFilters, guardians: ['g1'] },
      {
        guardians: [{ id: 'g1', name: 'PEREZ, ANA' }],
        students: [{ id: 's1', run: '12.345.678-5' }, { id: 's2', run: '11.111.111-1' }],
        studentGuardianMap: { s1: ['g1'], s2: ['g2'] },
      }
    );
    expect([...criteria.studentIds]).toEqual(['s1']);
    expect([...criteria.runs]).toEqual(['123456785']);
    expect([...criteria.guardianIds]).toEqual(['g1']);
    expect(criteria.labels['Apoderados']).toBe('PEREZ, ANA');
  });
});

describe('useReportExport · reportes de Matrícula', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.URL.createObjectURL = jest.fn(() => 'blob:x');
    window.URL.revokeObjectURL = jest.fn();
    HTMLAnchorElement.prototype.click = jest.fn();
    generateLibroMatriculaReport.mockResolvedValue(new Blob(['x']));
  });

  it('handleExportLibroMatricula pasa los filtros aplicados al generador', async () => {
    const { result } = renderHook(() => useReportExport({
      data: [],
      filters: { ...baseFilters, year: '2025' },
      guardians: [], courses: [], students: [],
      getFilteredData: () => [],
      chartRefs: {},
    }));

    await act(async () => { await result.current.handleExportLibroMatricula(); });

    expect(generateLibroMatriculaReport).toHaveBeenCalledWith(
      expect.objectContaining({ year: 2025, enrollmentStatus: 'completed' })
    );
  });
});
