import { renderHook, waitFor } from '@testing-library/react';
import { useEconomicData } from './useEconomicData';

const rpcCalls = [];

jest.mock('../../services/supabase', () => ({
  supabase: {
    rpc: (name, args) => {
      let resolve;
      const promise = new Promise((done) => { resolve = done; });
      rpcCalls.push({ name, args, resolve, promise });
      return promise;
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  },
}));

jest.mock('../../services/matricula', () => ({
  buildEnrollmentPaymentPlan: jest.fn(() => null),
  getChequesForEnrollment: jest.fn().mockResolvedValue([]),
}));

const enrollment = { id: 'enr-1', year: 2027, meta: {} };
const students = [{ id: 's1' }, { id: 's2' }, { id: 's3' }];
const availableYearCourses = [{ id: 'c1', nom_curso: '1° A', nivel: 110, cod_curso: 1, letra_curso: 'A' }];
const setEnrollment = () => {};

describe('useEconomicData expected courses', () => {
  beforeEach(() => {
    rpcCalls.length = 0;
  });

  it('requests every student expected course at once instead of one after another', async () => {
    renderHook(() => useEconomicData({ enrollment, students, year: 2027, availableYearCourses, setEnrollment }));

    await waitFor(() => expect(rpcCalls).toHaveLength(3));
    // All three requests exist before any resolves: they run in parallel.
    expect(rpcCalls.map(call => call.args.p_student_id).sort()).toEqual(['s1', 's2', 's3']);
    expect(rpcCalls.every(call => call.name === 'get_student_expected_course')).toBe(true);
    expect(rpcCalls.every(call => call.args.p_target_year === 2027)).toBe(true);

    for (const call of rpcCalls) {
      call.resolve({
        data: { expected: { nivel: 110, cod_curso: 1, letra_curso: 'A', year: 2027 }, repite: false, reason: 'promocion' },
        error: null,
      });
    }
  });

  it('preselecciona el curso del propio alumno cuando es ingreso nuevo sin curso previo', async () => {
    const nuevos = [{ id: 'nuevo', curso_id: 'c1' }];
    const { result } = renderHook(() => useEconomicData({
      enrollment,
      students: nuevos,
      year: 2027,
      availableYearCourses,
      setEnrollment,
    }));

    await waitFor(() => expect(rpcCalls).toHaveLength(1));
    rpcCalls[0].resolve({
      data: { expected: null, repite: false, reason: 'no_prior_course' },
      error: null,
    });

    await waitFor(() => expect(result.current.studentEconomicMap.nuevo?.curso_sugerido).toBe('c1'));
  });
});
