import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('./render-pdf.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function setup() {
  let launches = 0;
  const page = {
    setRequestInterception: async () => {},
    on: () => {},
    setContent: async () => {},
    emulateMediaType: async () => {},
    pdf: async () => Buffer.from('%PDF-test'),
    close: async () => {},
  };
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
        return { default: { args: [], executablePath: async () => '/test/chromium' } };
      }
      if (id === 'puppeteer-core') {
        return { default: { launch: async () => {
          launches += 1;
          return { newPage: async () => page };
        } } };
      }
      throw new Error(`Unexpected import: ${id}`);
    },
  };
  vm.runInNewContext(compiled, context);

  async function send(chunks, authorized = true) {
    const req = Readable.from(chunks);
    req.method = 'POST';
    req.headers = authorized ? { authorization: 'Bearer test-token' } : {};
    const res = {
      statusCode: 0,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
      setHeader() {},
      send(body) { this.body = body; return this; },
    };
    await context.exports.default(req, res);
    return res;
  }
  return { send, launches: () => launches };
}

test('rejects anonymous requests before launching Chromium', async () => {
  const { send, launches } = setup();
  const response = await send([JSON.stringify({ html: '<p>x</p>' })], false);
  assert.equal(response.statusCode, 401);
  assert.equal(launches(), 0);
});

test('accepts a JSON request exactly at the 10 MiB limit', async () => {
  const { send, launches } = setup();
  const prefix = '{"html":"';
  const suffix = '"}';
  const json = prefix + 'x'.repeat(10 * 1024 * 1024 - prefix.length - suffix.length) + suffix;
  const response = await send([json]);
  assert.equal(response.statusCode, 200);
  assert.equal(launches(), 1);
});

test('rejects a streamed body over 10 MiB before launching Chromium', async () => {
  const { send, launches } = setup();
  const response = await send([Buffer.alloc(10 * 1024 * 1024), Buffer.from('x')]);
  assert.equal(response.statusCode, 413);
  assert.equal(response.body.error, 'El documento es demasiado grande para generarse (máximo 10 MB).');
  assert.equal(launches(), 0);
});
