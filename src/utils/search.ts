/**
 * Shared search helpers so every list, selector and server filter matches
 * names and RUN the same way (case, accents and separators).
 */

export function normalizeSearchText(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** RUN comparison ignores dots and dashes: 12.345.678-9 === 123456789. */
export function normalizeRun(value: unknown): string {
  return String(value ?? '').toUpperCase().replace(/[^0-9K]/g, '');
}

/**
 * Escapes a term so it is safe inside a PostgREST `or()` filter:
 * `%`, `_` and `\` become literals and commas/parentheses (which would start a
 * new filter or group) are removed.
 */
export function toPostgrestPattern(term: string): string {
  return term
    .replace(/[(),]/g, ' ')
    .replace(/[%_\\]/g, (char) => `\\${char}`)
    .trim();
}

export function buildGuardianSearchFilter(term: string): string | null {
  const pattern = toPostgrestPattern(term);
  if (pattern.length < 2) return null;
  return [
    `first_name.ilike.%${pattern}%`,
    `last_name.ilike.%${pattern}%`,
    `run.ilike.%${pattern}%`,
    `email.ilike.%${pattern}%`,
  ].join(',');
}

/** True when every word of the term matches some field; accents and RUN separators are ignored. */
export function matchesSearch(term: string, ...fields: unknown[]): boolean {
  const tokens = normalizeSearchText(term).split(' ').filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = normalizeSearchText(fields.map((field) => field ?? '').join(' '));
  if (tokens.every((token) => haystack.includes(token))) return true;
  const runHaystack = normalizeRun(fields.map((field) => field ?? '').join(' '));
  return tokens.every((token) => runHaystack.includes(token));
}
