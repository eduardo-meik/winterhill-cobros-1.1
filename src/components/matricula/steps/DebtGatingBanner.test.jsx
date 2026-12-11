import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { DebtGatingBanner } from './DebtGatingBanner';

jest.mock('react-router-dom', () => ({
  __esModule: true,
  useNavigate: () => jest.fn(),
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn(), loading: jest.fn() },
}));

jest.mock('../../../services/matricula', () => ({
  buildPagareDeudaPayload: jest.fn(() => ({})),
  renderPagareDeuda: jest.fn(() => '<html/>'),
  createDebtPagareDocument: jest.fn(async () => ({ id: 'doc' })),
  sha256: jest.fn(async () => 'hash'),
}));

const debtInfo = {
  total: 2662520,
  items: [
    { id: 'f1', student_id: 's1', student_name: 'ALONSO WILSON', amount: 1331260, due_date: '2026-03-05', status: 'pending', year_academico: 2025, numero_cuota: 1 },
    { id: 'f2', student_id: 's2', student_name: 'ANAIS WILSON', amount: 1331260, due_date: '2026-04-05', status: 'overdue', year_academico: 2026, numero_cuota: 2 },
  ],
};

const baseProps = {
  debtInfo,
  guardian: { id: 'g1', first_name: 'CLAUDIA', last_name: 'CARCAMO' },
  enrollment: { id: 'e1' },
  students: [],
  year: 2027,
  debtLoading: false,
  refreshingState: false,
  refreshDebtAndRegularization: jest.fn(),
  onDebtRegularized: jest.fn(),
};

test('muestra el detalle de la deuda y marca los años anteriores', () => {
  render(<DebtGatingBanner {...baseProps} hasRegularized={false} regularizationSigned={false} />);

  expect(screen.getByText(/Total deuda/)).toHaveTextContent('2.662.520');
  fireEvent.click(screen.getByRole('button', { name: 'Ver detalle de la deuda' }));

  expect(screen.getByText('ALONSO WILSON')).toBeInTheDocument();
  expect(screen.getByText('ANAIS WILSON')).toBeInTheDocument();
  expect(screen.getByText('05-03-2026')).toBeInTheDocument();
});

test('muestra el detalle tambien cuando el documento esta pendiente de firma', () => {
  render(<DebtGatingBanner {...baseProps} hasRegularized regularizationSigned={false} />);

  expect(screen.getByText('Documento de Regularización Pendiente de Firma')).toBeInTheDocument();
  expect(screen.getByText(/2025 \(año anterior\)/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Ver detalle de la deuda' }));
  expect(screen.getByText('ANAIS WILSON')).toBeInTheDocument();
});

test('no renderiza nada cuando no hay deuda', () => {
  const { container } = render(
    <DebtGatingBanner {...baseProps} debtInfo={{ total: 0, items: [] }} hasRegularized={false} regularizationSigned={false} />
  );
  expect(container).toBeEmptyDOMElement();
});
