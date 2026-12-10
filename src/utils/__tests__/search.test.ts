import { buildGuardianSearchFilter, matchesSearch, normalizeRun, normalizeSearchText, toPostgrestPattern } from '../search';

describe('normalizeSearchText', () => {
  it('ignores case, accents and repeated spaces', () => {
    expect(normalizeSearchText('  José   PÉREZ ')).toBe('jose perez');
    expect(normalizeSearchText(null)).toBe('');
  });
});

describe('normalizeRun', () => {
  it('matches RUN with or without separators', () => {
    expect(normalizeRun('12.345.678-9')).toBe('123456789');
    expect(normalizeRun('12345678k')).toBe('12345678K');
  });
});

describe('matchesSearch', () => {
  it('matches names with different accents and RUN formats', () => {
    expect(matchesSearch('jose', 'José Pérez', '12.345.678-9')).toBe(true);
    expect(matchesSearch('12345678', 'José Pérez', '12.345.678-9')).toBe(true);
    expect(matchesSearch('123456789', 'José Pérez', '12.345.678-9')).toBe(true);
    expect(matchesSearch('maria', 'José Pérez', '12.345.678-9')).toBe(false);
    expect(matchesSearch('', 'anything')).toBe(true);
  });

  it('requires every word but accepts any order', () => {
    expect(matchesSearch('juan perez', 'Juan', 'Pérez Soto')).toBe(true);
    expect(matchesSearch('perez juan', 'Juan', 'Pérez Soto')).toBe(true);
    expect(matchesSearch('soto perez', 'Juan', 'Pérez Soto')).toBe(true);
    expect(matchesSearch('juan gonzalez', 'Juan', 'Pérez Soto')).toBe(false);
  });
});

describe('toPostgrestPattern', () => {
  it('removes filter separators and escapes wildcards', () => {
    expect(toPostgrestPattern('a,b(c)')).toBe('a b c');
    expect(toPostgrestPattern('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
});

describe('buildGuardianSearchFilter', () => {
  it('ignores terms under two characters', () => {
    expect(buildGuardianSearchFilter('j')).toBeNull();
  });

  it('removes commas so the filter cannot gain extra conditions', () => {
    const filter = buildGuardianSearchFilter('perez,juan');
    expect(filter).toContain('first_name.ilike.%perez juan%');
    expect(filter?.match(/ilike/g)).toHaveLength(4);
  });
});
