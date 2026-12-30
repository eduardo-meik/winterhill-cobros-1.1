import { generateLibroMatriculaReport, generateFiconReport, generateChequesReport } from '../reporting';

const mockAddedRows = [];

jest.mock('exceljs', () => {
  class FakeWorkbook {
    addWorksheet(name) {
      return {
        name,
        columns: [],
        addRow: row => mockAddedRows.push(row),
        getColumn: () => ({ width: 0 }),
      };
    }

    get xlsx() {
      return { writeBuffer: async () => new ArrayBuffer(8) };
    }
  }
  return { Workbook: FakeWorkbook };
});

const mockRpc = jest.fn();
const mockFrom = jest.fn();

jest.mock('../supabase', () => ({
  supabase: {
    rpc: (...args) => mockRpc(...args),
    from: (...args) => mockFrom(...args),
  },
}));

function makeBuilder(rows) {
  const calls = [];
  const builder = { calls };
  ['select', 'order', 'eq', 'gte', 'lte', 'in', 'not', 'limit'].forEach(method => {
    builder[method] = jest.fn(() => builder);
  });
  builder.range = (start, end) => {
    calls.push([start, end]);
    return Promise.resolve({
      data: rows.slice(start, Math.min(end + 1, start + 1000)),
      count: rows.length,
      error: null,
    });
  };
  return builder;
}

const RUN = i => `${10000000 + i}-9`;

const rpcRows = Array.from({ length: 1234 }, (_, i) => ({
  numero_correlativo: i + 1,
  year_matricula: 2026,
  nivel: 'Enseñanza Media',
  curso: '4 MEDIO A',
  nombres: `NOMBRE${i}`,
  apellido_paterno: `PATERNO${i}`,
  apellido_materno: 'M',
  run_estudiante: RUN(i),
  run_apoderado: RUN(i),
  nombre_apoderado: 'APODERADO',
  apellido_paterno_apoderado: 'P',
  apellido_materno_apoderado: 'M',
}));

const enrollmentStudents = Array.from({ length: 1234 }, (_, i) => ({
  student_id: `s-${i}`,
  enrollment_id: `e-${i}`,
  student: { id: `s-${i}`, run: RUN(i) },
  enrollment: { id: `e-${i}`, year: 2026, status: 'completed', meta: { folio: `F${i}` } },
}));

const students = Array.from({ length: 1234 }, (_, i) => ({ id: `s-${i}`, run: RUN(i) }));

describe('reportes de la pestaña Matrícula (paginación sobre el tope de 1.000 filas)', () => {
  let builders;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAddedRows.length = 0;
    builders = {
      rpc: makeBuilder(rpcRows),
      enrollmentStudents: makeBuilder(enrollmentStudents),
      students: makeBuilder(students),
    };
    mockRpc.mockImplementation(() => builders.rpc);
    mockFrom.mockImplementation(table => {
      if (table === 'enrollment_students') return builders.enrollmentStudents;
      if (table === 'students') return builders.students;
      return builders[table] || makeBuilder([]);
    });
  });

  it('Libro de Matrícula pagina el RPC y enrollment_students más allá de 1.000 filas', async () => {
    const blob = await generateLibroMatriculaReport();

    expect(blob).toBeInstanceOf(Blob);
    expect(mockRpc.mock.calls[0][0]).toBe('generate_libro_matricula_report');
    expect(mockRpc.mock.calls[0][2]).toEqual({ count: 'exact' });
    expect(builders.rpc.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(builders.enrollmentStudents.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(mockAddedRows).toHaveLength(1234);
    expect(mockAddedRows[1233].folio_matricula).toBe('F1233');
  });

  it('FICON pagina el RPC, enrollment_students y students', async () => {
    const blob = await generateFiconReport();

    expect(blob).toBeInstanceOf(Blob);
    expect(builders.rpc.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(builders.enrollmentStudents.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(builders.students.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(mockAddedRows).toHaveLength(1234);
  });

  it('Cheques pagina la tabla cheques', async () => {
    const cheques = Array.from({ length: 1234 }, (_, i) => ({
      id: `ch-${i}`,
      numero_serie: `N${i}`,
      banco: 'BANCO',
      monto: 1000,
      estado: 'pendiente',
      enrollment: {
        id: `e-${i}`,
        year: 2026,
        status: 'completed',
        meta: { folio: `F${i}` },
        guardian: { id: 'g', run: '1-9', first_name: 'ANA', last_name: 'PEREZ' },
        enrollment_students: [{ student: { id: 's', run: '1-9', first_name: 'LUIS', apellido_paterno: 'PEREZ' } }],
      },
    }));
    builders.cheques = makeBuilder(cheques);
    mockFrom.mockImplementation(table => {
      if (table === 'cheques') return builders.cheques;
      return builders[table] || makeBuilder([]);
    });

    const blob = await generateChequesReport();

    expect(blob).toBeInstanceOf(Blob);
    expect(builders.cheques.calls).toEqual([[0, 999], [1000, 1999]]);
    expect(mockAddedRows).toHaveLength(1234);
  });

  it('Libro de Matrícula envía año y estado al RPC y filtra por año, RUN, curso y fechas', async () => {
    const run5 = RUN(5).replace(/[^0-9kK]/g, '').toUpperCase();
    // El RPC puede devolver filas de otros años (p_year también compara el curso actual del alumno)
    builders.rpc = makeBuilder([
      ...rpcRows.slice(0, 6),
      { ...rpcRows[5], numero_correlativo: 7777, year_matricula: 2025 },
    ]);
    mockRpc.mockImplementation(() => builders.rpc);

    await generateLibroMatriculaReport({
      year: 2026,
      enrollmentStatus: 'completed',
      runs: new Set([run5]),
      courseNames: new Set(['4 MEDIO A']),
      labels: { 'Año': '2026' },
    });

    expect(mockRpc.mock.calls[0][1]).toEqual({ p_year: '2026', p_estado: null, p_enrollment_status: 'completed' });
    const dataRows = mockAddedRows.filter(row => !Array.isArray(row));
    expect(dataRows).toHaveLength(1);
    expect(dataRows[0].run_estudiante).toBe(RUN(5));
    expect(mockAddedRows.some(row => Array.isArray(row) && row[0] === 'Año:')).toBe(true);
  });

  it('Libro de Matrícula sin filas que cumplan el filtro falla en vez de exportar vacío', async () => {
    await expect(generateLibroMatriculaReport({
      year: 2026,
      enrollmentStatus: 'completed',
      courseNames: new Set(['CURSO INEXISTENTE']),
    })).rejects.toThrow('No se encontraron datos');
  });

  it('Cheques filtra por año de matrícula, estado, apoderado/estudiante y fechas', async () => {
    const makeCheque = (id, year, status, guardianId, studentId, fecha) => ({
      id,
      numero_serie: '1',
      banco: 'BANCO',
      fecha_emision: fecha,
      monto: 1000,
      estado: 'pendiente',
      enrollment: {
        id: `e-${id}`,
        year,
        status,
        meta: { folio: 'F' },
        guardian: { id: guardianId, run: '1-9', first_name: 'ANA', last_name: 'PEREZ' },
        enrollment_students: [{ student: { id: studentId, run: '1-9', first_name: 'LUIS', apellido_paterno: 'PEREZ', curso: { nom_curso: '1 BASICO A' } } }],
      },
    });
    builders.cheques = makeBuilder([
      makeCheque('ok', 2026, 'completed', 'g1', 's1', '2026-03-10'),
      makeCheque('otro-anio', 2027, 'completed', 'g1', 's1', '2026-03-10'),
      makeCheque('borrador', 2026, 'draft', 'g1', 's1', '2026-03-10'),
      makeCheque('otro-apoderado', 2026, 'completed', 'g2', 's2', '2026-03-10'),
      makeCheque('fuera-de-rango', 2026, 'completed', 'g1', 's1', '2026-06-01'),
    ]);
    mockFrom.mockImplementation(table => (table === 'cheques' ? builders.cheques : builders[table] || makeBuilder([])));

    await generateChequesReport({
      year: 2026,
      enrollmentStatus: 'completed',
      studentIds: new Set(['s1']),
      guardianIds: new Set(['g1']),
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
    });

    const dataRows = mockAddedRows.filter(row => !Array.isArray(row));
    expect(dataRows).toHaveLength(1);
    expect(dataRows[0].cheque_id).toBe('ok');
  });
});
