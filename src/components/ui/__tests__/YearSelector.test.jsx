import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { YearSelector } from '../YearSelector';
import { AcademicYearProvider } from '../../../contexts/AcademicYearContext';

const currentYear = new Date().getFullYear();

function renderSelector() {
  return render(
    <AcademicYearProvider>
      <YearSelector />
    </AcademicYearProvider>
  );
}

beforeEach(() => {
  localStorage.setItem('winterhill_academic_year', String(currentYear));
});

afterEach(() => {
  localStorage.clear();
});

test('distingue el año en curso, el próximo y los históricos', () => {
  renderSelector();
  const options = Array.from(screen.getByLabelText('Año Académico').options).map(o => o.textContent.trim());

  expect(options).toContain(`${currentYear} ● En curso`);
  expect(options).toContain(`${currentYear + 1} ● Próximo`);
  expect(options).toContain(`${currentYear - 1} ○ Histórico`);
});

test('el badge sigue al año elegido', () => {
  renderSelector();
  fireEvent.change(screen.getByLabelText('Año Académico'), { target: { value: String(currentYear + 1) } });

  expect(screen.getByText('Próximo')).toBeInTheDocument();
});
