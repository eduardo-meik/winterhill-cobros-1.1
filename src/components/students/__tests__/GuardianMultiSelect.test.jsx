import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { GuardianMultiSelect } from '../GuardianMultiSelect';

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { error: jest.fn(), success: jest.fn() },
}));

const mockGuardians = [
  { id: 'g1', first_name: 'Ana', last_name: 'Pérez', run: '11.111.111-1', relationship_type: 'MADRE', tipo_apoderado: 'ECONOMICO' },
];

jest.mock('../../../services/supabase', () => {
  const builder = {
    select: jest.fn(() => builder),
    order: jest.fn(() => builder),
    range: jest.fn(() => Promise.resolve({ data: mockGuardians, error: null, count: mockGuardians.length })),
  };
  return { supabase: { from: jest.fn(() => builder) } };
});

async function renderWithRow() {
  const onChange = jest.fn();
  const Wrapper = () => {
    const [selected, setSelected] = React.useState([{ guardian_id: 'g1', guardian_role: '' }]);
    return (
      <GuardianMultiSelect
        selectedGuardiansInfo={selected}
        onChange={(next) => { setSelected(next); onChange(next); }}
      />
    );
  };
  render(<Wrapper />);
  await screen.findByLabelText('Rol para este estudiante:');
  return { onChange };
}

test('muestra los roles con tildes correctas', async () => {
  await renderWithRow();

  expect(screen.getByRole('option', { name: 'Económico' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Pedagógico' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Ambos (Económico y Pedagógico)' })).toBeInTheDocument();
});

test('alerta cuando el apoderado asociado no tiene rol definido', async () => {
  const { onChange } = await renderWithRow();

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent('Falta definir el rol');
  expect(alert).toHaveTextContent('Ana Pérez');
  expect(screen.getByText(/Relación: MADRE/)).toBeInTheDocument();
  expect(screen.getByText(/Tipo General: ECONOMICO/)).toBeInTheDocument();
  expect(screen.getByText('Debes seleccionar un rol para este apoderado.')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Rol para este estudiante:'), { target: { value: 'ECONOMICO' } });

  await waitFor(() => {
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  expect(onChange).toHaveBeenLastCalledWith([{ guardian_id: 'g1', guardian_role: 'ECONOMICO' }]);
});
