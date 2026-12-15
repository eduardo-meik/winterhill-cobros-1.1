const { webcrypto } = require('crypto');
const { TextEncoder } = require('util');
if (!(globalThis as any).crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}
if (typeof (globalThis as any).TextEncoder === 'undefined') {
  Object.defineProperty(globalThis, 'TextEncoder', { value: TextEncoder });
}

const mockInserts: any[] = [];

jest.mock('../supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            }),
          }),
        }),
      }),
      insert: async (obj: any) => {
        mockInserts.push(obj);
        return { error: null };
      },
    }),
  },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn(), loading: jest.fn(), dismiss: jest.fn() },
}));

jest.mock('../../contracts/templates', () => {
  const fs = require('fs');
  const path = require('path');
  const load = (file: string) => fs.readFileSync(path.join(process.cwd(), 'contratos', file), 'utf8');
  return {
    templates: {
      prestacion: load('prestacion.html'),
      pagare: load('pagare.html'),
      descuento: load('descuento.html'),
      pagarerepac: load('pagarerepac.html'),
      pagare_deuda: load('pagare_deuda.html'),
      prioritario: load('prioritario.html'),
    },
  };
});

import { ensureEnrollmentDocuments } from '../matricula';

const enrollment = { id: 'enr-1', year: 2027, status: 'completed' } as any;
const guardian = {
  id: 'g-1',
  owner_id: 'owner-1',
  first_name: 'Camila Andrea',
  last_name: 'Rojas Muñoz',
  run: '15.234.567-8',
  email: 'camila.rojas@example.com',
  address: 'Av. Los Maitenes 1234',
  comuna: 'Viña del Mar',
  profesion: 'Ingeniera Comercial',
  estado_civil: 'Casada',
};

const alumno1 = { id: 's-1', whole_name: 'ALUMNO UNO', run: '11.111.111-1', curso_nombre: '5° Básico A' } as any;
const alumno2 = { id: 's-2', whole_name: 'ALUMNO DOS', run: '22.222.222-2', curso_nombre: '4° Básico B' } as any;

function lastDoc(type: string) {
  return [...mockInserts].reverse().find((d) => d.type === type);
}

beforeEach(() => {
  mockInserts.length = 0;
});

describe('ensureEnrollmentDocuments', () => {
  it('toma montos desde per_student_economic aunque el meta superior esté en 0', async () => {
    const meta = {
      monto_matricula: '0',
      colegiatura_anual: '0',
      cantidad_cuotas: '10',
      monto_cuota: '0',
      dia_vencimiento: '5',
      forma_pago_pagare: true,
      per_student_economic: {
        's-1': {
          monto_matricula: '0',
          colegiatura_anual: '1075320',
          cantidad_cuotas: '10',
          monto_cuota: '107532',
          dia_vencimiento: '10',
          porcentaje_descuento: 0,
          monto_total_descuento: 0,
        },
      },
    };

    await ensureEnrollmentDocuments({ enrollment, guardian, students: [alumno1], meta, debtTotal: 0 });

    const doc = lastDoc('PRESTACION');
    expect(doc).toBeDefined();
    expect(doc.generated_payload.colegiatura_anual).toBe('1.075.320');
    expect(doc.generated_payload.monto_neto_anual).toBe('1.075.320');
    expect(doc.generated_payload.cantidad_cuotas).toBe('10');
    expect(doc.generated_payload.monto_cuota_neta).toBe('107.532');
    expect(doc.generated_payload.dia_vencimiento).toBe('10');
    expect(doc.final_content).toContain('1.075.320');
    expect(doc.final_content).toContain('107.532');
    expect(doc.final_content).not.toContain('_______________');
    expect(lastDoc('PRIORITARIO')).toBeUndefined();
  });

  it('prioritario marcado solo por alumno: contrato exento y anexo PRIORITARIO', async () => {
    const meta = {
      monto_matricula: '0',
      colegiatura_anual: '0',
      cantidad_cuotas: '0',
      monto_cuota: '0',
      dia_vencimiento: '5',
      prioritario: false,
      forma_pago_transferencia: true,
      per_student_economic: {
        's-1': {
          prioritario: true,
          monto_matricula: '',
          colegiatura_anual: '',
          cantidad_cuotas: '10',
          monto_cuota: '',
          dia_vencimiento: '5',
          porcentaje_descuento: 0,
          monto_total_descuento: 0,
        },
      },
    };

    await ensureEnrollmentDocuments({ enrollment, guardian, students: [alumno1], meta, debtTotal: 0 });

    const doc = lastDoc('PRESTACION');
    expect(doc.generated_payload.todosPrioritarios).toBe(true);
    expect(doc.final_content).toContain('exentos del pago de matrícula y de colegiatura');
    expect(doc.final_content).toContain('No se exige garantía de pago');
    expect(doc.final_content).not.toContain('_______________');
    expect(doc.final_content).not.toContain('Forma de pago seleccionada');

    const anexo = lastDoc('PRIORITARIO');
    expect(anexo).toBeDefined();
    expect(anexo.final_content).toContain('Anexo Prioritario / Ley SEP');
    expect(anexo.final_content).toContain('ALUMNO UNO');
  });

  it('familia mixta: nombra al prioritario y mantiene los montos del resto', async () => {
    const meta = {
      monto_matricula: '0',
      colegiatura_anual: '0',
      cantidad_cuotas: '10',
      monto_cuota: '0',
      dia_vencimiento: '5',
      prioritario: true,
      forma_pago_transferencia: true,
      per_student_economic: {
        's-1': { prioritario: true, colegiatura_anual: '', cantidad_cuotas: '', monto_matricula: '' },
        's-2': {
          monto_matricula: '0',
          colegiatura_anual: '500000',
          cantidad_cuotas: '10',
          monto_cuota: '50000',
          dia_vencimiento: '5',
          porcentaje_descuento: 0,
          monto_total_descuento: 0,
        },
      },
    };

    await ensureEnrollmentDocuments({ enrollment, guardian, students: [alumno1, alumno2], meta, debtTotal: 0 });

    const doc = lastDoc('PRESTACION');
    expect(doc.final_content).toContain('ALUMNO UNO (RUT 11.111.111-1)');
    expect(doc.final_content).not.toContain('ALUMNO DOS (RUT 22.222.222-2)');
    expect(doc.final_content).toContain('500.000');
    expect(doc.final_content).toContain('Forma de pago seleccionada');
    expect(doc.final_content).not.toContain('_______________');
    expect(lastDoc('PRIORITARIO')).toBeDefined();
  });
});
