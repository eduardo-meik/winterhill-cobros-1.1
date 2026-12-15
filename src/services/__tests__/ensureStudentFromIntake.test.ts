import { ensureStudentFromIntake } from '../matricula';

const mockFrom = jest.fn();

jest.mock('../supabase', () => ({
  supabase: { from: (...args: any[]) => mockFrom(...args) },
}));

jest.mock('react-hot-toast', () => ({ __esModule: true, default: { error: jest.fn(), success: jest.fn() } }));

// Catálogo tal como lo devuelve getCourseCatalog: año más reciente primero.
const courseCatalog = [
  { id: 'c2027', nom_curso: '1° BASICO A', nivel: '110', letra_curso: 'A', year_academico: 2027 },
  { id: 'c2024', nom_curso: '1° BASICO A', nivel: '110', letra_curso: 'A', year_academico: 2024 },
];

function coursesBuilder() {
  const builder: any = {};
  builder.select = () => builder;
  builder.order = () => builder;
  builder.then = (resolve: any) => resolve({ data: courseCatalog, error: null });
  return builder;
}

function studentsSelectBuilder(existing: { id: string } | null) {
  return {
    or: () => ({ maybeSingle: async () => ({ data: existing, error: null }) }),
  };
}

const insertedPayloads: any[] = [];
let linkedRows: any[] = [];

function setupSupabase(existing: { id: string } | null = null) {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'cursos') {
      return { select: () => coursesBuilder() };
    }
    if (table === 'students') {
      return {
        select: () => studentsSelectBuilder(existing),
        insert: (payload: any) => {
          insertedPayloads.push(payload);
          return { select: () => ({ single: async () => ({ data: { id: 'student-new' }, error: null }) }) };
        },
      };
    }
    if (table === 'student_guardian') {
      return {
        upsert: async (payload: any) => {
          linkedRows.push(payload);
          return { error: null };
        },
      };
    }
    throw new Error(`Tabla inesperada: ${table}`);
  });
}

const baseIntake: any = {
  student_first_names: 'ANTÜ NAWEL',
  student_last_name_paterno: 'ROJAS',
  student_last_name_materno: 'GONZÁLEZ',
  student_run: '27.409.985-2',
  student_birth_date: '2020-11-30',
  student_course_id: 'c2027',
  student_course: '1° BASICO A',
  guardian_relationship: 'padre',
};

beforeEach(() => {
  insertedPayloads.length = 0;
  linkedRows = [];
  setupSupabase(null);
});

describe('ensureStudentFromIntake', () => {
  it('rechaza un RUN cuyo dígito verificador no coincide y no crea al alumno', async () => {
    const result = await ensureStudentFromIntake({
      guardianId: 'g1',
      intake: { ...baseIntake, student_run: '270.985-2' },
      guardianOwnerId: 'owner-1',
    });

    expect(result.reason).toBe('invalid_run');
    expect(result.created).toBe(false);
    expect(insertedPayloads).toHaveLength(0);
  });

  it('rechaza un curso de un año anterior aunque venga con su id', async () => {
    const result = await ensureStudentFromIntake({
      guardianId: 'g1',
      intake: { ...baseIntake, student_course_id: 'c2024' },
      guardianOwnerId: 'owner-1',
    });

    expect(result.reason).toBe('course_wrong_year');
    expect(result.created).toBe(false);
    expect(insertedPayloads).toHaveLength(0);
  });

  it('crea al alumno con RUN válido y curso del año de matrícula vigente', async () => {
    const result = await ensureStudentFromIntake({
      guardianId: 'g1',
      intake: baseIntake,
      guardianOwnerId: 'owner-1',
      guardianRelationship: 'padre',
    });

    expect(result.created).toBe(true);
    expect(insertedPayloads).toHaveLength(1);
    expect(insertedPayloads[0]).toMatchObject({
      run: '27.409.985-2',
      run_numero: 27409985,
      run_verificador: '2',
      curso: 'c2027',
    });
    expect(linkedRows[0]).toMatchObject({ student_id: 'student-new', guardian_id: 'g1' });
  });

  it('si solo viene la etiqueta del curso, elige el del año más reciente', async () => {
    const result = await ensureStudentFromIntake({
      guardianId: 'g1',
      intake: { ...baseIntake, student_course_id: '', student_course: '1° BASICO A' },
      guardianOwnerId: 'owner-1',
    });

    expect(result.created).toBe(true);
    expect(insertedPayloads[0].curso).toBe('c2027');
  });
});
