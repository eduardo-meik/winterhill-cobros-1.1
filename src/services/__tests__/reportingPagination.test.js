import { generateLibroMatriculaReport, generateFiconReport, generateChequesReport } from '../reporting';

const mockAddedRows = [];

jest.mock('exceljs', () => {
  class FakeWorkbook {
    addWorksheet(name) {
      return {
        name,
        columns: [],
        addRow: row => mockAddedRows.push(row),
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
});
