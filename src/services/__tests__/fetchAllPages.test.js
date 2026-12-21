import { fetchAllPages } from '../fetchAllPages';

function makeQuery(rows, overrides = {}) {
  const calls = [];
  const query = {
    calls,
    range: (start, end) => {
      calls.push([start, end]);
      const page = rows.slice(start, Math.min(end + 1, start + 1000));
      return Promise.resolve({
        data: overrides.page !== undefined ? overrides.page : page,
        count: overrides.count !== undefined ? overrides.count : rows.length,
        error: overrides.error || null,
      });
    },
  };
  return query;
}

const idOf = row => row.id;

describe('fetchAllPages', () => {
  it('recorre todas las páginas de 1.000 filas y devuelve el total', async () => {
    const rows = Array.from({ length: 2345 }, (_, i) => ({ id: i }));
    const query = makeQuery(rows);

    const result = await fetchAllPages(() => query, idOf);

    expect(result).toHaveLength(2345);
    expect(result[2344]).toEqual({ id: 2344 });
    expect(query.calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('rechaza respuestas sin total verificable', async () => {
    const query = makeQuery([{ id: 1 }], { count: null });
    await expect(fetchAllPages(() => query, idOf)).rejects.toThrow('total de filas');
  });

  it('rechaza filas duplicadas entre páginas', async () => {
    let page = 0;
    const buildQuery = () => ({
      range: () => {
        page += 1;
        return Promise.resolve(page === 1
          ? { data: [{ id: 1 }], count: 2, error: null }
          : { data: [{ id: 1 }], count: 2, error: null });
      },
    });
    await expect(fetchAllPages(buildQuery, idOf)).rejects.toThrow('duplicadas');
  });

  it('rechaza si el total cambia durante la carga', async () => {
    let call = 0;
    const changing = () => ({
      range: () => {
        call += 1;
        return Promise.resolve(call === 1
          ? { data: [{ id: 1 }], count: 2, error: null }
          : { data: [{ id: 2 }], count: 3, error: null });
      },
    });
    await expect(fetchAllPages(changing, idOf)).rejects.toThrow('cambiaron');
  });

  it('rechaza una carga incompleta cuando el servidor devuelve una página vacía', async () => {
    const buildQuery = () => ({
      range: () => Promise.resolve({ data: [], count: 5, error: null }),
    });
    await expect(fetchAllPages(buildQuery, idOf)).rejects.toThrow('incompleta');
  });

  it('propaga el error de la consulta', async () => {
    const error = new Error('permission denied');
    const query = makeQuery([], { error });
    await expect(fetchAllPages(() => query, idOf)).rejects.toBe(error);
  });
});
