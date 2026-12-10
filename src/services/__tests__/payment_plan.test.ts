jest.mock('../supabase', () => ({
  supabase: {
    rpc: jest.fn(),
    from: jest.fn(() => ({ select: jest.fn() })),
    storage: { from: jest.fn(() => ({ remove: jest.fn() })) }
  }
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {
    success: jest.fn(),
    error: jest.fn(),
    loading: jest.fn(),
    dismiss: jest.fn(),
  },
}));

jest.mock('../../contracts/templates', () => ({
  templates: {
    prestacion: '<div></div>',
    pagare: '<div></div>',
    descuento: '<div></div>',
    pagarerepac: '<div></div>',
    pagare_deuda: '<div></div>',
    prioritario: '<div></div>'
  }
}));

import { buildEnrollmentPaymentPlan } from '../matricula';

describe('buildEnrollmentPaymentPlan', () => {
  it('builds cuotas array with derived payment method', () => {
    const plan = buildEnrollmentPaymentPlan({
      enrollmentYear: 2026,
      economic: {
        colegiatura_anual: 1200000,
        cantidad_cuotas: 10,
        dia_vencimiento: 5,
      },
      paymentMethodFlags: { transferencia: true }
    });

    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.n_cuotas).toBe(10);
    expect(plan.payment_method).toBe('TRANSFERENCIA');
    expect(plan.cuotas[0]).toEqual({ numero: 1, amount: plan.monto_por_cuota, due_date: '2026-03-05' });
  });

  it('falls back to monto_total / cuotas and clamps day of month', () => {
    const plan = buildEnrollmentPaymentPlan({
      enrollmentYear: 2025,
      economic: {
        colegiatura_anual: 800000,
        cantidad_cuotas: 4,
        dia_vencimiento: 40
      },
      paymentMethodFlags: { pagare: true, cheques: true }
    });

    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.dia_vencimiento).toBe(28);
    expect(plan.monto_por_cuota).toBe(200000);
    expect(plan.payment_method).toBe('PAGARE');
    expect(plan.cuotas[3].due_date).toBe('2025-06-28');
  });

  it('keeps an explicitly provided cuota amount', () => {
    const plan = buildEnrollmentPaymentPlan({
      enrollmentYear: 2026,
      economic: { colegiatura_anual: 1000000, cantidad_cuotas: 10, monto_cuota: 95000, dia_vencimiento: 5 },
      paymentMethodFlags: { efectivo: true },
    });

    expect(plan?.cuotas.every((cuota) => cuota.amount === 95000)).toBe(true);
  });

  it('assigns the remainder to the last installment so cuotas add up to the total', () => {
    for (const total of [1000000, 999999, 133333, 7]) {
      const plan = buildEnrollmentPaymentPlan({
        enrollmentYear: 2026,
        economic: { colegiatura_anual: total, cantidad_cuotas: 7, dia_vencimiento: 5 },
        paymentMethodFlags: { pagare: true },
      });

      const sum = (plan?.cuotas || []).reduce((acc, cuota) => acc + cuota.amount, 0);
      expect(sum).toBe(total);
    }
  });

  it('returns a zero plan for prioritario and null only when the year is missing', () => {
    const prioritario = buildEnrollmentPaymentPlan({
      enrollmentYear: 2025,
      economic: { cantidad_cuotas: '', dia_vencimiento: '' },
    });
    expect(prioritario).toMatchObject({ n_cuotas: 0, monto_total: 0, cuotas: [] });

    expect(buildEnrollmentPaymentPlan({
      enrollmentYear: 0,
      economic: { colegiatura_anual: 100, cantidad_cuotas: 2, dia_vencimiento: 5 },
    })).toBeNull();

    expect(buildEnrollmentPaymentPlan({
      enrollmentYear: 2025,
      economic: { colegiatura_anual: 100, cantidad_cuotas: 0, dia_vencimiento: 5 },
    })).toBeNull();
  });
});
