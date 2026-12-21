const PAGE_SIZE = 1000;

// PostgREST corta cada respuesta en 1.000 filas: se pide por páginas verificando el total.
export async function fetchAllPages(buildQuery, idOf, pageSize = PAGE_SIZE) {
  const rows = [];
  const seen = new Set();
  let expectedTotal = null;
  let start = 0;
  while (true) {
    const { data: page, error, count } = await buildQuery().range(start, start + pageSize - 1);
    if (error) throw error;
    if (typeof count !== 'number' || !Array.isArray(page)) {
      throw new Error('No se pudo verificar el total de filas');
    }
    if (expectedTotal !== null && count !== expectedTotal) {
      throw new Error('Las filas cambiaron durante la carga');
    }
    expectedTotal = count;
    for (const row of page) {
      const id = idOf(row);
      if (seen.has(id)) {
        throw new Error('Se detectaron filas duplicadas durante la carga');
      }
      seen.add(id);
    }
    rows.push(...page);
    if (rows.length === expectedTotal) break;
    if (page.length === 0 || rows.length > expectedTotal) {
      throw new Error('La carga de filas está incompleta');
    }
    start += page.length;
  }
  return rows;
}
