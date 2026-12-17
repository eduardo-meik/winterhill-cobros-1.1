import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { chromium } from 'playwright';
import puppeteer from 'puppeteer';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

test('downloads every fee despite Supabase and table pagination', async () => {
  const mocks = {
    '/harness.jsx': `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
      import { PaymentsPage } from '/src/components/payments/PaymentsPage.jsx';
      createRoot(document.getElementById('root')).render(
        React.createElement(QueryClientProvider, { client: new QueryClient() }, React.createElement(PaymentsPage))
      );
    `,
    'academic-year': 'export const useAcademicYear = () => ({ academicYear: 2026 });',
    permissions: 'export const usePermissions = () => ({ isAdmin: () => true });',
    supabase: `
      const fees = Array.from({ length: 2105 }, (_, i) => ({
        id: String(i), student_id: String(i), year_academico: 2026,
        status: i === 2104 ? 'cancelled' : 'pending', amount: 1000,
        numero_cuota: 1, due_date: '2020-03-01', created_at: '2020-01-01',
        student: { id: String(i), whole_name: 'Alumno ' + i, run: String(i), curso: { nom_curso: 'Demo' } }
      }));
      const builder = {
        select(_columns, options) { window.selectOptions.push(options); return this; },
        eq(column, value) { window.eqFilters.push([column, value]); return this; },
        order() { return this; },
        async range(start, end) {
          window.pageStarts.push(start);
          return { data: fees.slice(start, Math.min(end + 1, start + 1000)), count: fees.length, error: null };
        }
      };
      window.pageStarts = [];
      window.selectOptions = [];
      window.eqFilters = [];
      export const supabase = { from: () => builder };
    `,
    modal: 'export const RegisterPaymentModal = () => null; export const PaymentDetailsModal = () => null; export const StudentFeesModal = () => null;',
  };
  const plugin = {
    name: 'payments-browser-fixtures',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === '/harness.jsx') return '\0fixture:/harness.jsx';
      if (importer?.includes('PaymentsPage.jsx')) {
        if (source.endsWith('AcademicYearContext')) return '\0fixture:academic-year';
        if (source.endsWith('usePermissions')) return '\0fixture:permissions';
        if (/\/(RegisterPaymentModal|PaymentDetailsModal|StudentFeesModal)$/.test(source)) return '\0fixture:modal';
      }
      if (importer?.includes('usePaymentsFeesQuery.js') && source.endsWith('/supabase')) return '\0fixture:supabase';
    },
    load(id) {
      if (id.startsWith('\0fixture:')) return mocks[id.slice('\0fixture:'.length)];
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/harness') return next();
        res.setHeader('Content-Type', 'text/html');
        res.end(await server.transformIndexHtml('/harness', '<div id="root"></div><script type="module" src="/harness.jsx"></script>'));
      });
    },
  };
  const server = await createServer({
    configFile: false, plugins: [plugin, react()], optimizeDeps: { entries: [] },
    server: { host: '127.0.0.1', port: 0 },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ executablePath: puppeteer.executablePath(), headless: true });
    const page = await browser.newPage({ acceptDownloads: true });
    page.on('pageerror', error => console.error(error));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/harness`);
    const button = page.getByRole('button', { name: 'Exportar Todo' });
    await button.waitFor();
    await page.waitForFunction(() => window.pageStarts?.length === 3);
    await button.waitFor({ state: 'visible' });
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await download.path());
    const sheet = workbook.getWorksheet('Pagos');
    assert.equal(sheet.rowCount, 2106);
    assert.deepEqual(await page.evaluate(() => window.pageStarts), [0, 1000, 2000]);
    // Filtra por el año seleccionado en el servidor y pide el count solo en la primera página.
    assert.deepEqual(await page.evaluate(() => window.eqFilters), [['year_academico', 2026], ['year_academico', 2026], ['year_academico', 2026]]);
    assert.deepEqual(await page.evaluate(() => window.selectOptions), [{ count: 'exact' }, undefined, undefined]);
    assert.equal(sheet.getRow(2).getCell(1).value, 'Alumno 0');
    assert.equal(sheet.getRow(2106).getCell(1).value, 'Alumno 2104');
    assert.equal(sheet.getRow(2106).getCell(6).value, 'Anulado');
  } finally {
    await browser?.close();
    await server.close();
  }
});
