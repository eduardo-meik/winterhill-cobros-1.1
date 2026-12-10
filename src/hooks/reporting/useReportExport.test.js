import { calculateSummaryData } from './useReportExport';

jest.mock('../../components/reporting/PDFReport', () => ({ PDFReport: () => null }));
jest.mock('../../services/reporting', () => ({
  generateLibroMatriculaReport: jest.fn(),
  generateFiconReport: jest.fn(),
  generateChequesReport: jest.fn(),
}));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { error: jest.fn(), success: jest.fn() } }));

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
