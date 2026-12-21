import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { StudentDetailsModal } from '../StudentDetailsModal';

const mockUpdateStudent = jest.fn();

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn() },
}));

jest.mock('../../../hooks/queries/useCursosQuery', () => ({
  useCursosQuery: () => ({
    data: [
      { id: 'curso-3m', nom_curso: '3° MEDIO A', nivel: 310, letra_curso: 'A', cod_curso: 3, year_academico: 2026 },
      { id: 'curso-4m', nom_curso: '4° MEDIO A', nivel: 310, letra_curso: 'A', cod_curso: 4, year_academico: 2026 },
    ],
  }),
}));

jest.mock('../../../hooks/mutations/useStudentMutations', () => ({
  useStudentMutations: () => ({
    updateStudent: { mutateAsync: mockUpdateStudent },
  }),
}));

jest.mock('../../../services/supabase', () => {
  const builder = {
    select: jest.fn(() => builder),
    eq: jest.fn(() => builder),
    then: (resolve) => Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return { supabase: { from: jest.fn(() => builder) } };
});

describe('StudentDetailsModal inline editing', () => {
  const originalResizeObserver = global.ResizeObserver;
  beforeAll(() => {
    global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  });
  afterAll(() => {
    global.ResizeObserver = originalResizeObserver;
  });
  beforeEach(() => mockUpdateStudent.mockReset());

  const student = {
    id: 'student-1',
    whole_name: 'GABRIELA ALEJANDRA CABEZAS VILLALOBOS',
    run: '23.226.873-5',
    curso: { id: 'curso-3m', nom_curso: '3° MEDIO A', nivel: 310, year_academico: 2026 },
    fecha_matricula: '2026-12-13',
    fecha_incorporacion: '2026-12-13',
    genero: 'FEMENINO',
    nacionalidad: 'CHILENA',
    estado_std: 'ACTIVO',
  };

  const renderModal = async () => {
    render(
      <StudentDetailsModal student={student} onClose={jest.fn()} onSuccess={jest.fn()} />
    );
    await waitFor(() => expect(screen.getByText('Confirmado')).toBeInTheDocument());
  };

  it('shows status and dates without shifting the day', async () => {
    await renderModal();
    expect(screen.getAllByText('13/12/2026')).toHaveLength(2);
    expect(screen.getByText('Confirmado')).toBeInTheDocument();
    expect(screen.queryByText('Fecha inválida')).not.toBeInTheDocument();
  });

  it('edits the course as a select of course ids', async () => {
    await renderModal();
    fireEvent.click(screen.getByLabelText('Editar Curso'));

    const select = screen.getByLabelText('Curso');
    expect(select.value).toBe('curso-3m');
    expect(screen.queryByDisplayValue('[object Object]')).not.toBeInTheDocument();

    fireEvent.change(select, { target: { value: 'curso-4m' } });
    fireEvent.click(screen.getByLabelText('Guardar Curso'));

    await waitFor(() => expect(mockUpdateStudent).toHaveBeenCalledWith({
      id: 'student-1',
      data: { curso: 'curso-4m' },
    }));
  });

  it('edits a date without shifting the day and saves yyyy-MM-dd', async () => {
    await renderModal();
    fireEvent.click(screen.getByLabelText('Editar Fecha de Matrícula'));

    const input = screen.getByLabelText('Fecha de Matrícula');
    expect(input.value).toBe('2026-12-13');
    fireEvent.change(input, { target: { value: '2026-12-20' } });
    expect(input.value).toBe('2026-12-20');
    fireEvent.click(screen.getByLabelText('Guardar Fecha de Matrícula'));

    await waitFor(() => expect(mockUpdateStudent).toHaveBeenCalledWith({
      id: 'student-1',
      data: { fecha_matricula: '2026-12-20' },
    }));
  });
});
