import { format } from 'date-fns';

/** 'YYYY-MM' (lo que devuelve Postgres) al formato de los ejes: "Dec 2026". */
export function monthLabel(key) {
  const [year, month] = String(key).split('-').map(Number);
  return format(new Date(year, (month || 1) - 1, 1), 'MMM yyyy');
}
