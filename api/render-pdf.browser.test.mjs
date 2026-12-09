import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import test from 'node:test';
import vm from 'node:vm';
import puppeteer from 'puppeteer-core';
import ts from 'typescript';

const source = readFileSync(new URL('./render-pdf.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

test('renders the actual PDF endpoint using each contract template', async () => {
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
  assert.ok(executablePath, 'Set PUPPETEER_EXECUTABLE_PATH to an approved Chrome executable');
  let browser;
  const context = {
    exports: {},
    Buffer,
    process: { env: { NODE_ENV: 'production', PDF_SERVICE_TOKEN: 'test-token' } },
    console,
    URL,
    setTimeout,
    clearTimeout,
    fetch,
    require(id) {
      if (id === '@sparticuz/chromium') {
        return { default: { args: [], executablePath: async () => executablePath } };
      }
      if (id === 'puppeteer-core') {
        return { default: { launch: async (options) => {
          browser = await puppeteer.launch(options);
          return browser;
        } } };
      }
      throw new Error(`Unexpected import: ${id}`);
    },
  };
  vm.runInNewContext(compiled, context);

  try {
    for (const name of ['prestacion', 'pagare', 'descuento', 'prioritario', 'pagare_deuda', 'pagarerepac']) {
      const html = readFileSync(new URL(`../contratos/${name}.html`, import.meta.url), 'utf8');
      const req = Readable.from([JSON.stringify({ html })]);
      req.method = 'POST';
      req.headers = { authorization: 'Bearer test-token' };
      const res = {
        statusCode: 0,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        setHeader() {},
        send(body) { this.body = body; return this; },
      };
      await context.exports.default(req, res);
      assert.equal(res.statusCode, 200, `${name}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.subarray(0, 5).toString(), '%PDF-', name);
      assert.ok(res.body.length > 1000, `${name}: empty PDF`);
    }
  } finally {
    if (browser) await browser.close();
  }
});
