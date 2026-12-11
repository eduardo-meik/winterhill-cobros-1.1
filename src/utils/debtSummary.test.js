import { summarizeDebtByYear, formatDueDate } from './debtSummary';

describe('summarizeDebtByYear', () => {
  const items = [
    { id: 'a', amount: 100, year_academico: 2025, due_date: '2025-03-05' },
    { id: 'b', amount: 50, year_academico: 2025, due_date: '2025-04-05' },
    { id: 'c', amount: 200, year_academico: 2026, due_date: '2026-03-05' },
  ];

  it('suma y cuenta las cuotas por año', () => {
    expect(summarizeDebtByYear(items, 2026)).toEqual([
      { year: 2025, total: 150, count: 2, isPast: true },
      { year: 2026, total: 200, count: 1, isPast: false },
    ]);
  });

  it('marca como pasado recien cuando el año es anterior al de matricula', () => {
    expect(summarizeDebtByYear(items, 2027).every((entry) => entry.isPast)).toBe(true);
    expect(summarizeDebtByYear(items, 2025).map((entry) => entry.isPast)).toEqual([false, false]);
  });

  it('usa el año del vencimiento cuando falta year_academico', () => {
    const result = summarizeDebtByYear([{ id: 'x', amount: 10, due_date: '2026-12-05' }], 2027);
    expect(result).toEqual([{ year: 2026, total: 10, count: 1, isPast: true }]);
  });

  it('ignora cuotas sin año y entradas vacias', () => {
    expect(summarizeDebtByYear([{ id: 'x', amount: 10 }], 2026)).toEqual([]);
    expect(summarizeDebtByYear(null, 2026)).toEqual([]);
    expect(summarizeDebtByYear([], 2026)).toEqual([]);
  });

  it('ordena por año ascendente', () => {
    const desordenado = [
      { id: 'b', amount: 1, year_academico: 2026 },
      { id: 'a', amount: 1, year_academico: 2025 },
    ];
    expect(summarizeDebtByYear(desordenado, 2026).map((entry) => entry.year)).toEqual([2025, 2026]);
  });
});

describe('formatDueDate', () => {
  it('formatea ISO a dd-mm-yyyy', () => {
    expect(formatDueDate('2026-03-05')).toBe('05-03-2026');
    expect(formatDueDate('2026-03-05T00:00:00Z')).toBe('05-03-2026');
  });

  it('devuelve guion cuando no hay fecha valida', () => {
    expect(formatDueDate(null)).toBe('—');
    expect(formatDueDate('')).toBe('—');
    expect(formatDueDate('05/03/2026')).toBe('—');
  });
});
