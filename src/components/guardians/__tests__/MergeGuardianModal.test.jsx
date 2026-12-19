import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MergeGuardianModal } from '../MergeGuardianModal';

const mockRpc = jest.fn();
const mockSuccess = jest.fn();
const mockError = jest.fn();

jest.mock('../../../services/supabase', () => ({
  supabase: { rpc: (...args) => mockRpc(...args) },
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {
    success: (...args) => mockSuccess(...args),
    error: (...args) => mockError(...args),
  },
}));

jest.mock('../../../hooks/queries/useGuardiansQuery', () => ({
  useGuardiansQuery: () => ({
    isLoading: false,
    data: [
      { id: 'keep', first_name: 'DENISE', last_name: 'DIDIER CASTILLO', run: '13.870.669-9', email: 'denise.didier@alumnos.upla.cl' },
      { id: 'dup', first_name: 'DENISE RUTH ANGÉLICA', last_name: 'DIDIER CASTILLO', run: '999.990-4', email: 'DENISEYPUNTO@GMAIL.COM' },
      { id: 'other', first_name: 'JUAN', last_name: 'PÉREZ', run: '11.111.111-1', email: 'juan@example.com' },
    ],
  }),
}));

const keep = { id: 'keep', first_name: 'DENISE', last_name: 'DIDIER CASTILLO', run: '13.870.669-9' };

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
afterAll(() => {
  global.ResizeObserver = originalResizeObserver;
});

beforeEach(() => {
  mockRpc.mockReset();
  mockSuccess.mockReset();
  mockError.mockReset();
});

test('busca la ficha duplicada y llama a merge_guardians conservando la ficha abierta', async () => {
  mockRpc.mockResolvedValue({ data: { students_linked: 1 }, error: null });
  const onClose = jest.fn();
  const onMerged = jest.fn();

  render(<MergeGuardianModal guardian={keep} onClose={onClose} onMerged={onMerged} />);

  fireEvent.change(screen.getByLabelText('Buscar ficha duplicada'), { target: { value: 'didier' } });

  expect(screen.getByRole('button', { name: /DENISE RUTH ANGÉLICA DIDIER CASTILLO — RUN 999\.990-4/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /DENISE DIDIER CASTILLO — RUN 13\.870\.669-9/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /JUAN PÉREZ/ })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /DENISE RUTH ANGÉLICA/ }));
  expect(screen.getByRole('status')).toHaveTextContent('999.990-4');

  fireEvent.click(screen.getByRole('button', { name: 'Fusionar y eliminar duplicado' }));

  await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('merge_guardians', { p_keep: 'keep', p_merge: 'dup' }));
  await waitFor(() => expect(onMerged).toHaveBeenCalledWith({ students_linked: 1 }));
  expect(onClose).toHaveBeenCalled();
});

test('muestra el error traducido y no cierra si la fusión falla', async () => {
  mockRpc.mockResolvedValue({
    data: null,
    error: { message: 'Los dos apoderados tienen encuesta de ingreso 2025; revísalas antes de fusionar' },
  });
  const onClose = jest.fn();
  const onMerged = jest.fn();

  render(<MergeGuardianModal guardian={keep} onClose={onClose} onMerged={onMerged} />);

  fireEvent.change(screen.getByLabelText('Buscar ficha duplicada'), { target: { value: '999990' } });
  fireEvent.click(screen.getByRole('button', { name: /DENISE RUTH ANGÉLICA/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Fusionar y eliminar duplicado' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Ambos apoderados tienen encuesta de ingreso del mismo año');
  expect(onMerged).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
