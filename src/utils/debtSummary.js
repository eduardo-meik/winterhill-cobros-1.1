/**
 * Agrupa las cuotas impagas por año academico para mostrarlas en la alerta de deuda.
 * Marca con isPast los años anteriores al año que se esta matriculando.
 */
export function summarizeDebtByYear(items, currentYear) {
  const byYear = new Map();

  (Array.isArray(items) ? items : []).forEach((item) => {
    const fromField = Number(item?.year_academico);
    const fromDate = Number(String(item?.due_date || '').slice(0, 4));
    const year = Number.isInteger(fromField) && fromField > 0
      ? fromField
      : (Number.isInteger(fromDate) && fromDate > 0 ? fromDate : null);
    if (year === null) return;

    const entry = byYear.get(year) || { year, total: 0, count: 0, isPast: false };
    entry.total += Number(item?.amount) || 0;
    entry.count += 1;
    byYear.set(year, entry);
  });

  const current = Number(currentYear);
  const hasCurrent = Number.isInteger(current) && current > 0;

  return Array.from(byYear.values())
    .map((entry) => ({ ...entry, isPast: hasCurrent && entry.year < current }))
    .sort((a, b) => a.year - b.year);
}

export function formatDueDate(value) {
  const iso = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const [year, month, day] = iso.split('-');
  return `${day}-${month}-${year}`;
}
