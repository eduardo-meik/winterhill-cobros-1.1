import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { StudentFeesModal } from './StudentFeesModal';

jest.mock('clsx', () => ({
  __esModule: true,
  default: (...classes) => classes.filter(Boolean).join(' '),
}));

test('shows cancelled fees without counting them as pending or paid', () => {
  render(
    <StudentFeesModal
      studentId="student"
      studentName="Estudiante"
      academicYear={2026}
      allFees={[
        { id: '1', student_id: 'student', year_academico: 2026, status: 'cancelled', amount: 100, numero_cuota: 1 },
        { id: '2', student_id: 'student', year_academico: 2026, status: 'pending', amount: 50, numero_cuota: 2 },
      ]}
      onClose={() => {}}
      onViewDetails={() => {}}
    />
  );
  expect(screen.getByText('Anulado')).toBeInTheDocument();
  expect(within(screen.getByText('Pendiente', { selector: 'span.text-red-600' }).parentElement).getByText('$50')).toBeInTheDocument();
  expect(within(screen.getByText('Total').parentElement).getByText('$50')).toBeInTheDocument();
});
