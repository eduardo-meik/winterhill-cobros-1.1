import { calculateFeeStats, deriveFeeStatus, fetchStudentFees, getUpcomingPayments, parseCalendarDate } from '../feeService';

const mockOrder = jest.fn();
const mockBuilder = {
  select: jest.fn(),
  eq: jest.fn(),
  order: mockOrder,
};

jest.mock('../supabase', () => ({
  supabase: { from: () => mockBuilder },
}));

describe('calendar due dates', () => {
  it('parses YYYY-MM-DD without shifting the day', () => {
    const date = parseCalendarDate('2026-03-05');
    expect(date?.getFullYear()).toBe(2026);
    expect(date?.getMonth()).toBe(2);
    expect(date?.getDate()).toBe(5);
  });

  it('does not mark a fee due today or tomorrow as overdue', async () => {
    const localIso = (offsetDays: number) => {
      const date = new Date();
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() + offsetDays);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };

    mockBuilder.select.mockReturnValue(mockBuilder);
    mockBuilder.eq.mockReturnValue(mockBuilder);
    mockOrder.mockReturnValueOnce(mockBuilder).mockResolvedValueOnce({
      data: [
        { id: 'today', status: 'pending', amount: 10, due_date: localIso(0) },
        { id: 'yesterday', status: 'pending', amount: 10, due_date: localIso(-1) },
      ],
      error: null,
    });

    const fees = await fetchStudentFees('student', 2026);
    const byId = Object.fromEntries(fees.map(fee => [fee.id, fee.status]));
    expect(byId.today).toBe('pending');
    expect(byId.yesterday).toBe('overdue');
  });
});

describe('deriveFeeStatus', () => {
  const today = new Date(2026, 11, 11); // 11-dic-2026, medianoche local

  it('marca vencida una cuota impaga cuya fecha ya pasó', () => {
    expect(deriveFeeStatus({ status: 'pending', due_date: '2026-12-10' }, today)).toBe('overdue');
    expect(deriveFeeStatus({ status: 'pending', due_date: '2026-03-05' }, today)).toBe('overdue');
  });

  it('deja pendiente la cuota que vence hoy o después', () => {
    expect(deriveFeeStatus({ status: 'pending', due_date: '2026-12-11' }, today)).toBe('pending');
    expect(deriveFeeStatus({ status: 'pending', due_date: '2026-12-12' }, today)).toBe('pending');
  });

  it('respeta lo ya pagado y lo anulado por sobre la fecha', () => {
    expect(deriveFeeStatus({ status: 'paid', due_date: '2020-01-01' }, today)).toBe('paid');
    expect(deriveFeeStatus({ status: 'cancelled', due_date: '2020-01-01' }, today)).toBe('cancelled');
    // Cuota impaga con fecha de pago registrada: manda el pago.
    expect(deriveFeeStatus({ status: 'pending', due_date: '2020-01-01', payment_date: '2020-01-02' }, today)).toBe('paid');
  });
});

describe('cancelled fees', () => {
  it('preserves cancellation and excludes cancelled amounts from debt and upcoming payments', async () => {
    mockBuilder.select.mockReturnValue(mockBuilder);
    mockBuilder.eq.mockReturnValue(mockBuilder);
    mockOrder.mockReturnValueOnce(mockBuilder).mockResolvedValueOnce({
      data: [
        { id: 'cancelled', status: 'cancelled', amount: 100, due_date: '2000-01-01' },
        { id: 'pending', status: 'pending', amount: 50, due_date: '2099-01-01' },
      ],
      error: null,
    });

    const fees = await fetchStudentFees('student', 2026);
    expect(fees.map(fee => fee.status)).toEqual(['cancelled', 'pending']);
    expect(calculateFeeStats(fees)).toMatchObject({
      totalAmount: 50,
      totalPending: 50,
      totalOverdue: 0,
    });
    expect(getUpcomingPayments(fees, 36500).map(fee => fee.id)).toEqual(['pending']);
  });
});
