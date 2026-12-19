import { renderHook, waitFor, act } from '@testing-library/react';
import { useEconomicData } from './useEconomicData';
import { updateEnrollmentMeta } from '../../services/matricula';

jest.mock('../../services/matricula', () => ({
  buildEnrollmentPaymentPlan: jest.fn(() => null),
  getChequesForEnrollment: jest.fn().mockResolvedValue([]),
  updateEnrollmentMeta: jest.fn().mockResolvedValue(true),
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() },
}));

const enrollment = { id: 'enr-1', year: 2027, meta: {} };
const availableYearCourses = [
  { id: 'c1', nom_curso: '1° A', nivel: 110, cod_curso: 1, letra_curso: 'A' },
  { id: 'c2', nom_curso: '8° A', nivel: 110, cod_curso: 8, letra_curso: 'A' },
];
const setEnrollment = () => {};

describe('useEconomicData curso para matrícula', () => {
  it('no promociona solo: deja el curso vacío y acepta el que elija secretaría', async () => {
    const students = [{ id: 's1', curso: 'curso-2026', curso_nombre: '8° BÁSICO A 2026' }];
    const { result } = renderHook(() => useEconomicData({
      enrollment,
      students,
      year: 2027,
      availableYearCourses,
      setEnrollment,
    }));

    await waitFor(() => expect(result.current.studentEconomicMap.s1).toBeTruthy());
    expect(result.current.studentEconomicMap.s1.curso_sugerido).toBe(null);

    act(() => result.current.updateStudentCourseForYear('s1', 'c2'));
    expect(result.current.studentEconomicMap.s1.curso_sugerido).toBe('c2');
  });

  it('preselecciona el curso del propio alumno solo si es del año que se matricula', async () => {
    const students = [
      { id: 'nuevo', curso_id: 'c1' },
      { id: 'antiguo', curso_id: 'curso-2026' },
    ];
    const { result } = renderHook(() => useEconomicData({
      enrollment,
      students,
      year: 2027,
      availableYearCourses,
      setEnrollment,
    }));

    await waitFor(() => expect(result.current.studentEconomicMap.nuevo?.curso_sugerido).toBe('c1'));
    expect(result.current.studentEconomicMap.antiguo?.curso_sugerido ?? null).toBe(null);
  });
});

describe('useEconomicData familia mixta', () => {
  const mixedStudents = [{ id: 's1', whole_name: 'ALUMNO EXENTO' }, { id: 's2', whole_name: 'ALUMNO QUE PAGA' }];

  it('recupera el metodo de pago desde payment_plan cuando los flags quedaron todos en false', async () => {
    const mixedEnrollment = {
      id: 'enr-mixed',
      year: 2027,
      meta: {
        forma_pago_cheques: false,
        forma_pago_transferencia: false,
        forma_pago_efectivo: false,
        forma_pago_tarjeta: false,
        forma_pago_pagare: false,
        payment_plan: { payment_method: 'PAGARE', n_cuotas: 10, monto_total: 1075320 },
        per_student_economic: {
          s1: { prioritario: true, colegiatura_anual: '', cantidad_cuotas: '10' },
          s2: { colegiatura_anual: '1075320', cantidad_cuotas: '10', monto_cuota: '107532' },
        },
      },
    };
    const { result } = renderHook(() => useEconomicData({
      enrollment: mixedEnrollment,
      students: mixedStudents,
      year: 2027,
      availableYearCourses,
      setEnrollment,
    }));

    await waitFor(() => expect(result.current.paymentMethod.pagare).toBe(true));
    expect(result.current.paymentMethod.transferencia).toBe(false);
    expect(result.current.paymentMethod.cheques).toBe(false);
    expect(result.current.prioritario).toBe(true);
    expect(result.current.allPrioritario).toBe(false);
  });

  it('al guardar conserva la forma de pago aunque haya un alumno prioritario', async () => {
    updateEnrollmentMeta.mockClear();
    const mixedEnrollment = {
      id: 'enr-mixed-save',
      year: 2027,
      meta: {
        forma_pago_cheques: false,
        forma_pago_transferencia: false,
        forma_pago_efectivo: false,
        forma_pago_tarjeta: false,
        forma_pago_pagare: false,
        payment_plan: { payment_method: 'PAGARE', n_cuotas: 10, monto_total: 1075320 },
        per_student_economic: {
          s1: { prioritario: true, colegiatura_anual: '', cantidad_cuotas: '10' },
          s2: { colegiatura_anual: '1075320', cantidad_cuotas: '10', monto_cuota: '107532' },
        },
      },
    };
    const { result } = renderHook(() => useEconomicData({
      enrollment: mixedEnrollment,
      students: mixedStudents,
      year: 2027,
      availableYearCourses,
      setEnrollment,
    }));

    await waitFor(() => expect(result.current.paymentMethod.pagare).toBe(true));
    await act(async () => { await result.current.handleSaveEconomic(); });

    expect(updateEnrollmentMeta).toHaveBeenCalledWith('enr-mixed-save', expect.objectContaining({
      forma_pago_pagare: true,
      forma_pago_transferencia: false,
      prioritario: true,
    }));
  });
});
