jest.mock('../supabase', () => ({ supabase: { rpc: jest.fn() } }));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() },
}));

jest.mock('../../contracts/templates', () => ({ templates: {} }));

import { supabase } from '../supabase';
import toast from 'react-hot-toast';
import { setStudentPrioritario } from '../matricula';

const rpc = supabase.rpc as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe('setStudentPrioritario', () => {
  it('pide confirmacion cuando el año ya tiene cuotas pagadas (PAGOS_EN_EL_ANIO)', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '22023', message: 'PAGOS_EN_EL_ANIO: LAURA ya tiene 9 cuota(s) pagada(s) en 2026; ...' },
    });

    const res = await setStudentPrioritario('s-1', 2026, true);

    expect(rpc).toHaveBeenCalledWith('set_student_prioritario', {
      p_student_id: 's-1',
      p_year: 2026,
      p_prioritario: true,
      p_permitir_con_pagos: false,
    });
    expect(res).toEqual({ needsPaidConfirmation: true, message: expect.stringContaining('PAGOS_EN_EL_ANIO') });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('reintenta con permitirConPagos y devuelve el resultado del RPC', async () => {
    rpc.mockResolvedValue({ data: { exempted_fees: 0, exempted_total: 0 }, error: null });

    const res = await setStudentPrioritario('s-1', 2026, true, { permitirConPagos: true });

    expect(rpc).toHaveBeenCalledWith('set_student_prioritario', {
      p_student_id: 's-1',
      p_year: 2026,
      p_prioritario: true,
      p_permitir_con_pagos: true,
    });
    expect(res).toEqual({ exempted_fees: 0, exempted_total: 0 });
  });

  it('otros errores muestran toast y devuelven null', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'RLS_DENIED: solo el equipo del colegio' } });

    const res = await setStudentPrioritario('s-1', 2027, true);

    expect(res).toBeNull();
    expect(toast.error).toHaveBeenCalled();
  });
});
