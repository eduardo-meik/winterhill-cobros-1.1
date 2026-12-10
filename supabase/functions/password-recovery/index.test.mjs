import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function setup({ resetError = null, env = {} } = {}) {
  const calls = { resets: [] };
  const environment = {
    SUPABASE_URL: 'https://example.test',
    SUPABASE_ANON_KEY: 'test-anon',
    SITE_URL: 'https://app.example.test',
    ...env,
  };
  let handler;
  const context = {
    exports: {},
    require: (id) => {
      if (id === 'jsr:@supabase/functions-js/edge-runtime.d.ts') return {};
      if (id === 'jsr:@supabase/supabase-js@2') {
        return {
          createClient: () => ({
            auth: {
              resetPasswordForEmail: async (email, options) => {
                calls.resets.push({ email, options });
                return { data: {}, error: resetError };
              },
            },
          }),
        };
      }
      throw new Error(`Unexpected import: ${id}`);
    },
    Deno: { env: { get: (name) => environment[name] }, serve: (fn) => { handler = fn; } },
    Request,
    Response,
    console: { log() {}, warn() {}, error() {} },
  };
  vm.runInNewContext(compiled, context);

  const post = (body, method = 'POST') => handler(new Request('https://example.test/password-recovery', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  }));
  return { calls, post };
}

test('requests the reset email for a valid address with the app redirect', async () => {
  const { calls, post } = setup();
  const response = await post({ email: 'family@example.test' });
  assert.equal(response.status, 200);
  assert.equal(calls.resets.length, 1);
  assert.equal(calls.resets[0].email, 'family@example.test');
  assert.equal(calls.resets[0].options.redirectTo, 'https://app.example.test/reset-password');
});

test('rejects invalid input and non-POST requests', async () => {
  const { calls, post } = setup();
  assert.equal((await post({ email: 42 })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await post(null, 'GET')).status, 405);
  assert.equal(calls.resets.length, 0);
});

test('fails closed when the environment is incomplete', async () => {
  const { calls, post } = setup({ env: { SITE_URL: undefined } });
  assert.equal((await post({ email: 'family@example.test' })).status, 500);
  assert.equal(calls.resets.length, 0);
});

test('does not reveal whether the address exists', async () => {
  const { post } = setup({ resetError: { message: 'User not found', status: 404 } });
  const response = await post({ email: 'unknown@example.test' });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.ok(!/not found/i.test(body.error));
  assert.match(body.error, /No se pudo procesar/);
});
