import * as fs from 'fs';
import * as path from 'path';

jest.mock('../supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) })
          })
        })
      })
    })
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

jest.mock('../../contracts/templates', () => {
  const fs = require('fs');
  const pathMod = require('path');
  const load = (file: string) => fs.readFileSync(pathMod.join(process.cwd(), 'contratos', file), 'utf8');
  return {
    templates: {
      prestacion: load('prestacion.html'),
      pagare: load('pagare.html'),
      descuento: load('descuento.html'),
      pagarerepac: load('pagarerepac.html'),
      pagare_deuda: load('pagare_deuda.html'),
      prioritario: load('prioritario.html'),
    }
  };
});

import { computeEnrollmentDocumentPlan } from '../autodoc';
import {
  buildPrestacionPayload,
  buildPagareDeudaPayload,
  GuardianRecord,
  StudentRecord,
  mergeHtmlDocuments,
  renderPagareDeuda,
  renderPrestacionWithAnnex,
  renderSingleDocument,
} from '../matricula';

describe('Contrato de Prestación + anexos', () => {
  const outputDir = path.join(process.cwd(), 'dist', 'contract-previews');

  beforeAll(() => {
    fs.mkdirSync(outputDir, { recursive: true });
  });

  const guardian: GuardianRecord = {
    id: 'guardian-1',
    owner_id: 'owner-1',
    first_name: 'Ana',
    last_name: 'González',
    run: '12.345.678-9',
    email: 'ana@example.com',
    address: 'Calle Falsa 123',
    comuna: 'Viña del Mar',
    profesion: 'Ingeniera',
    estado_civil: 'Casada',
  };

  const students: StudentRecord[] = [
    {
      id: 'student-1',
      whole_name: 'Alumno Uno',
      run: '11.111.111-1',
      curso_nombre: '4° Medio A',
    },
    {
      id: 'student-2',
      whole_name: 'Alumno Dos',
      run: '22.222.222-2',
      curso_nombre: '2° Básico B',
    },
  ];

  const economic = {
    monto_matricula: 150000,
    colegiatura_anual: 3600000,
    cantidad_cuotas: 10,
    monto_cuota: 360000,
    dia_vencimiento: 5,
  };

  type Scenario = {
    name: string;
    prioritario?: boolean;
    descuentoPlanilla?: boolean;
    payment: {
      cheques?: boolean;
      transferencia?: boolean;
      efectivo?: boolean;
      tarjeta?: boolean;
      pagare?: boolean;
    };
    descuento?: {
      porcentaje?: number;
      motivo?: string;
      condiciones?: string;
    } | null;
    cheques?: Array<{
      numero_cuota?: number;
      numero_serie?: string;
      banco?: string;
      fecha_emision?: string;
      monto?: number;
      notas?: string;
    }>;
    expectedAnnex: 'descuento' | 'pagare' | null;
  };

  const scenarios: Scenario[] = [
    {
      name: 'prestacion_base',
      payment: { transferencia: true },
      expectedAnnex: null,
    },
    {
      name: 'prestacion_descuento',
      descuentoPlanilla: true,
      payment: { transferencia: true },
      descuento: { porcentaje: 15, motivo: 'Convenio empresa', condiciones: 'Mantener asistencia' },
      expectedAnnex: 'descuento',
    },
    {
      name: 'prestacion_pagare',
      payment: { pagare: true },
      expectedAnnex: 'pagare',
    },
    {
      name: 'prestacion_descuento_y_pagare',
      descuentoPlanilla: true,
      payment: { transferencia: true, pagare: true },
      descuento: { porcentaje: 20, motivo: 'Beca hermanos', condiciones: 'Sujetos a rendimiento' },
      expectedAnnex: 'descuento',
    },
    {
      name: 'prestacion_prioritario',
      prioritario: true,
      descuentoPlanilla: true,
      payment: { pagare: true },
      descuento: { porcentaje: 25, motivo: 'Estudiante prioritario', condiciones: 'Condiciones PIE' },
      expectedAnnex: null,
    },
  ];

  it('escapes guardian and student fields without escaping generated document tables', () => {
    const unsafeGuardian = { ...guardian, first_name: '<img src=x onerror=alert(1)>', address: 'A & B' };
    const unsafeStudents = [{ ...students[0], whole_name: 'Alumno <script>alert(1)</script>', curso_nombre: 'A && B' }];
    const payload = buildPrestacionPayload({
      guardian: unsafeGuardian,
      year: 2025,
      students: unsafeStudents,
      economic,
      cheques: [{ numero_serie: '<b>123</b>', banco: 'Banco & Banco' }],
    });

    const contract = renderPrestacionWithAnnex(payload, { annex: 'pagare' });
    expect(contract).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(contract).toContain('Alumno &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(contract).toContain('A &amp;&amp; B');
    expect(contract).toContain('&lt;b&gt;123&lt;/b&gt;');
    expect(contract).toContain('<table');
    expect(contract).toContain('<pre style=');
    expect(contract).not.toContain('<img src=x');

    const debt = renderPagareDeuda(buildPagareDeudaPayload({
      guardian: unsafeGuardian,
      year: 2025,
      students: unsafeStudents,
      debt: { total: 100, cuotas: 1, dia_vencimiento: 5 },
    }));
    expect(debt).toContain('Alumno &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(debt).toContain('<pre style=');
  });

  it('combina contrato y pagaré en un solo HTML con salto de página', () => {
    const payload = buildPrestacionPayload({
      guardian,
      year: 2025,
      students,
      economic,
      paymentMethod: { pagare: true },
    });

    const contract = renderSingleDocument(payload, 'contract');
    const pagare = renderSingleDocument(payload, 'pagare');
    const merged = mergeHtmlDocuments([contract, pagare]);

    expect(merged.match(/<html[\s>]/gi)).toHaveLength(1);
    expect(merged.match(/<head[\s>]/gi)).toHaveLength(1);
    expect(merged).toContain('<section class="page-break">');
    expect(merged).toContain('break-before: page');
    expect(merged.indexOf('Contrato de Prestación de Servicios Educacionales')).toBeLessThan(
      merged.indexOf('Anexo - Pagaré')
    );

    const pagareTemplate = fs.readFileSync(path.join(process.cwd(), 'contratos', 'pagare.html'), 'utf8');
    expect(pagareTemplate).toMatch(/@media print\s*\{[\s\S]*?\.page\s*\{[^}]*width:\s*100%/);
  });

  it('alumno prioritario: el contrato declara la exención y no deja montos en blanco', () => {
    const payload = buildPrestacionPayload({
      guardian,
      year: 2027,
      students: [{ ...students[0], prioritario: true }],
      economic: { monto_matricula: 0, colegiatura_anual: 0, cantidad_cuotas: 0, monto_cuota: 0, dia_vencimiento: 5 },
      paymentMethod: { transferencia: true },
    });

    const html = renderSingleDocument(payload, 'contract');

    expect(html).toContain('alumno prioritario');
    expect(html).toContain('Ley SEP');
    expect(html).toContain('exentos del pago de matrícula y de colegiatura');
    expect(html).toContain('Anexo Prioritario / Ley SEP, que forma parte integrante de este contrato');
    expect(html).toContain('No se exige garantía de pago');
    expect(html).not.toContain('_______________');
    expect(html).not.toContain('$0');
    expect(html).not.toContain('Forma de pago seleccionada');
    expect(html).not.toContain('transferencia electrónica comprometida');
    expect(html).not.toContain('{{');
  });

  it('familia mixta: nombra solo al alumno prioritario y mantiene los montos de los demás', () => {
    const payload = buildPrestacionPayload({
      guardian,
      year: 2027,
      students: [{ ...students[0], prioritario: true }, { ...students[1], prioritario: false }],
      economic,
      paymentMethod: { transferencia: true },
    });

    const html = renderSingleDocument(payload, 'contract');

    expect(html).toContain('exentos del pago de matrícula y de colegiatura');
    expect(html).toContain('Alumno Uno (RUT 11.111.111-1)');
    expect(html).not.toContain('Alumno Dos (RUT 22.222.222-2)');
    expect(html).toContain('Por concepto de <strong>matrícula</strong>, al contado: $');
    expect(html).toContain('Forma de pago seleccionada');
    expect(html).toContain('El cumplimiento de las obligaciones financieras será garantizado');
    expect(html).not.toContain('_______________');
  });

  it('contrato sin prioritarios conserva la cláusula de pago sin mencionar exención', () => {
    const payload = buildPrestacionPayload({
      guardian,
      year: 2027,
      students,
      economic,
      paymentMethod: { transferencia: true },
    });

    const html = renderSingleDocument(payload, 'contract');

    expect(html).toContain('Por concepto de <strong>matrícula</strong>, al contado: $');
    expect(html).not.toContain('exentos del pago');
    expect(html).not.toContain('No se exige garantía de pago');
    expect(html).not.toContain('_______________');
    expect(html).not.toContain('{{');
  });

  it('el anexo prioritario lista solo a los alumnos prioritarios', () => {
    const payload = buildPrestacionPayload({
      guardian,
      year: 2025,
      students: [{ ...students[0], prioritario: true }, { ...students[1], prioritario: false }],
      economic: undefined,
      paymentMethod: undefined,
    });

    const prioritario = renderSingleDocument(payload, 'prioritario');

    expect(prioritario).toContain('Anexo Prioritario / Ley SEP');
    expect(prioritario).toContain('Ana González');
    expect(prioritario).toContain('Alumno Uno');
    expect(prioritario).not.toContain('Alumno Dos');
  });

  it('el pagaré y el anexo de descuento listan solo a los alumnos que pagan', () => {
    const payload = buildPrestacionPayload({
      guardian,
      year: 2027,
      students: [{ ...students[0], prioritario: true }, { ...students[1], prioritario: false }],
      economic,
      paymentMethod: { pagare: true },
      descuento: { porcentaje: 10, motivo: 'Beca', condiciones: '' },
    });

    const pagare = renderSingleDocument(payload, 'pagare');
    expect(pagare).toContain('Alumno Dos');
    expect(pagare).not.toContain('Alumno Uno');

    const descuento = renderSingleDocument(payload, 'descuento');
    expect(descuento).toContain('Alumno Dos');
    expect(descuento).not.toContain('Alumno Uno');
  });

  it.each(scenarios)('genera %s', (scenario) => {
    const plan = computeEnrollmentDocumentPlan({
      prioritario: !!scenario.prioritario,
      descuentoPlanilla: !!scenario.descuentoPlanilla,
      paymentMethod: {
        cheques: !!scenario.payment.cheques,
        pagare: !!scenario.payment.pagare,
      },
      debtTotal: 0,
    });

    expect(plan.types).toContain('PRESTACION');
    expect(plan.prestacionAnnex).toBe(scenario.expectedAnnex);

    const payload = buildPrestacionPayload({
      guardian,
      year: 2025,
      students,
      economic: scenario.prioritario ? undefined : economic,
      paymentMethod: scenario.prioritario ? undefined : scenario.payment,
      cheques: scenario.cheques,
      descuento: scenario.descuento,
    });

    const html = renderPrestacionWithAnnex(payload, { annex: scenario.expectedAnnex });

    const clauseMatches = html.match(/<strong>Undécimo\.<\/strong>/g) ?? [];
    expect(clauseMatches.length).toBe(1);

    if (scenario.expectedAnnex === 'descuento') {
      expect(html).toContain('Contrato Anexo sobre Beca y Autorización de Descuento por Planilla');
    }
    if (scenario.expectedAnnex === 'pagare') {
      expect(html).toContain('Anexo - Pagaré');
    }

    const outputPath = path.join(outputDir, `${scenario.name}.html`);
    fs.writeFileSync(outputPath, html, 'utf8');
    console.log(`📄 Contrato generado: ${outputPath}`);
  });
});
