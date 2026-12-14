import { renderHook, waitFor, act } from '@testing-library/react';
import { useEconomicData } from './useEconomicData';

jest.mock('../../services/matricula', () => ({
  buildEnrollmentPaymentPlan: jest.fn(() => null),
  getChequesForEnrollment: jest.fn().mockResolvedValue([]),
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
