import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const DEFAULT_TABLES = {
  profiles: [{ id: 'user-1', role: 'guardian' }],
  guardians: [{ id: 'guardian-1', owner_id: 'user-1', email: 'recipient@example.test' }],
  fee: [],
  enrollments: [],
  enrollment_documents: [],
};

function setup({
  user = { id: 'user-1' },
  authError = null,
  rateData,
  rateError = null,
  logError = null,
  tables = {},
} = {}) {
  const calls = { sends: 0, rate: [], errors: [] };
  const data = { ...DEFAULT_TABLES, ...tables };
  const env = {
    SUPABASE_URL: 'https://example.test',
    SUPABASE_ANON_KEY: 'test-anon',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service',
    EMAIL_PROVIDER: 'mailtrap',
    EMAIL_API_KEY: 'test-email-key',
    EMAIL_FROM: 'sender@example.test',
  };
  const builder = (table) => {
    const filters = [];
    const rows = () => (data[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
    const api = {
      select: () => api,
      eq: (column, value) => { filters.push((row) => row[column] === value); return api; },
      ilike: (column, value) => {
        filters.push((row) => String(row[column] ?? '').toLowerCase() === String(value).toLowerCase());
        return api;
      },
      limit: () => api,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      insert: async () => ({ error: logError }),
      then: (resolve) => resolve({ data: rows(), error: null }),
    };
    return api;
  };
  const client = {
    rpc: async (name, args) => {
      calls.rate.push({ name, args });
      return { data: rateData, error: rateError };
    },
    from: builder,
  };
  let handler;
  const context = {
    exports: {},
    require: (id) => {
      if (id === 'jsr:@supabase/functions-js/edge-runtime.d.ts') return {};
      if (id === 'jsr:@supabase/supabase-js@2') {
        return {
          createClient: (_url, key) => key === env.SUPABASE_ANON_KEY
            ? { auth: { getUser: async () => ({ data: { user }, error: authError }) } }
            : client,
        };
      }
      throw new Error(`Unexpected import: ${id}`);
    },
    Deno: { env: { get: (name) => env[name] }, serve: (fn) => { handler = fn; } },
    Request,
    Response,
    TextDecoder,
    console: { log() {}, warn() {}, error: (...args) => calls.errors.push(args) },
    fetch: async () => {
      calls.sends += 1;
      return new Response(JSON.stringify({ message_ids: ['message-1'] }), { status: 200 });
    },
  };
  vm.runInNewContext(compiled, context);
  const send = (payload = { to: 'recipient@example.test', subject: 'Test', html: '<p>Test</p>' }) => handler(new Request('https://example.test/send-email', {
    method: 'POST',
    headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }));
  return { calls, send, handler };
}

const allowed = { allowed: true, remaining: 29, reset_at: '2099-01-01T00:00:00Z' };
const blocked = { allowed: false, remaining: 0, reset_at: '2099-01-01T00:00:00Z' };

test('allows an authenticated request when the table-returning RPC permits it', async () => {
  const { calls, send } = setup({ rateData: [allowed] });
  const response = await send();
  assert.equal(response.status, 200);
  assert.equal(calls.sends, 1);
  assert.equal(calls.rate[0].args.p_key, 'user:user-1:send-email');
  assert.equal(response.headers.get('RateLimit-Remaining'), '29');
});

test('rejects a request over the limit without sending', async () => {
  const { calls, send } = setup({ rateData: [blocked] });
  const response = await send();
  assert.equal(response.status, 429);
  assert.equal(calls.sends, 0);
  assert.ok(Number(response.headers.get('Retry-After')) > 0);
});

test('fails closed on a rate-limit error or malformed response', async (t) => {
  for (const [name, options] of [
    ['RPC error', { rateError: new Error('unavailable') }],
    ['empty result', { rateData: [] }],
    ['multiple rows', { rateData: [allowed, allowed] }],
    ['invalid reset', { rateData: [{ ...allowed, reset_at: 'invalid' }] }],
  ]) {
    await t.test(name, async () => {
      const { calls, send } = setup(options);
      assert.equal((await send()).status, 503);
      assert.equal(calls.sends, 0);
    });
  }
});

test('rejects unauthenticated callers before rate limiting or sending', async () => {
  const { calls, send } = setup({ user: null, authError: { status: 401 } });
  assert.equal((await send()).status, 401);
  assert.equal(calls.rate.length, 0);
  assert.equal(calls.sends, 0);
});

test('reports authentication service failures without sending', async () => {
  const { calls, send } = setup({ user: null, authError: { status: 503 } });
  assert.equal((await send()).status, 503);
  assert.equal(calls.rate.length, 0);
  assert.equal(calls.sends, 0);
});

test('rejects a recipient that does not belong to a non-staff caller', async () => {
  const { calls, send } = setup({
    rateData: [allowed],
    tables: { guardians: [{ id: 'guardian-2', owner_id: 'other-user', email: 'recipient@example.test' }] },
  });
  const response = await send();
  assert.equal(response.status, 403);
  assert.equal(calls.sends, 0);
});

test('rejects an unregistered recipient before sending', async () => {
  const { calls, send } = setup({ rateData: [allowed], tables: { guardians: [] } });
  assert.equal((await send()).status, 403);
  assert.equal(calls.sends, 0);
});

test('allows staff to send to any registered guardian', async () => {
  const { calls, send } = setup({
    rateData: [allowed],
    tables: {
      profiles: [{ id: 'user-1', role: 'admin' }],
      guardians: [{ id: 'guardian-2', owner_id: 'other-user', email: 'recipient@example.test' }],
    },
  });
  assert.equal((await send()).status, 200);
  assert.equal(calls.sends, 1);
});

test('rejects a related record that does not belong to the caller', async () => {
  const { calls, send } = setup({
    rateData: [allowed],
    tables: { fee: [{ id: 'fee-1', owner_id: 'other-user' }] },
  });
  const response = await send({
    to: 'recipient@example.test', subject: 'Test', html: '<p>Test</p>',
    type: 'receipt', related_id: 'fee-1',
  });
  assert.equal(response.status, 403);
  assert.equal(calls.sends, 0);
});

test('accepts a related fee owned by the caller', async () => {
  const { calls, send } = setup({ rateData: [allowed], tables: { fee: [{ id: 'fee-1', owner_id: 'user-1' }] } });
  const response = await send({
    to: 'recipient@example.test', subject: 'Test', html: '<p>Test</p>',
    type: 'receipt', related_id: 'fee-1',
  });
  assert.equal(response.status, 200);
  assert.equal(calls.sends, 1);
});

test('rejects non-PDF attachments from a guardian', async () => {
  const { calls, send } = setup({ rateData: [allowed] });
  const response = await send({
    to: 'recipient@example.test', subject: 'Test', html: '<p>Test</p>',
    attachments: [{ filename: 'file.txt', content: 'dGVzdA==', type: 'text/plain' }],
  });
  assert.equal(response.status, 403);
  assert.equal(calls.sends, 0);
});

test('reports a database logging error without retrying an already sent email', async () => {
  const { calls, send } = setup({ rateData: [allowed], logError: new Error('audit unavailable') });
  assert.equal((await send()).status, 200);
  assert.equal(calls.sends, 1);
  assert.ok(calls.errors.some(([message]) => message === 'Failed to log email:'));
});

test('rejects malformed or oversized attachments before sending', async (t) => {
  const base = { to: 'recipient@example.test', subject: 'Test', html: '<p>Test</p>' };
  for (const [name, attachment, status] of [
    ['null item', null, 400],
    ['missing content', { filename: 'test.pdf' }, 400],
    ['invalid base64', { filename: 'test.pdf', content: '!!!!' }, 400],
    ['invalid filename', { filename: 'test\r\n.pdf', content: 'cGRm' }, 400],
    ['attachment over 10 MiB', { filename: 'test.pdf', content: Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64') }, 400],
  ]) {
    await t.test(name, async () => {
      const { calls, send } = setup({ rateData: [allowed] });
      assert.equal((await send({ ...base, attachments: [attachment] })).status, status);
      assert.equal(calls.sends, 0);
    });
  }
});

test('rejects non-string operation and related ID fields', async () => {
  const { calls, send } = setup({ rateData: [allowed] });
  const base = { to: 'recipient@example.test', subject: 'Test', html: '<p>Test</p>' };
  assert.equal((await send({ ...base, type: {} })).status, 400);
  assert.equal((await send({ ...base, related_id: {} })).status, 400);
  assert.equal((await send({ ...base, attachments: '' })).status, 400);
  assert.equal((await send({ ...base, attachments: null })).status, 400);
  assert.equal(calls.sends, 0);
});

test('accepts a valid attachment at the 10 MiB limit', async () => {
  const { calls, send } = setup({ rateData: [allowed] });
  const response = await send({
    to: 'recipient@example.test', subject: 'Test', html: '<p>Test</p>',
    attachments: [{ filename: 'test.pdf', content: Buffer.alloc(10 * 1024 * 1024).toString('base64'), type: 'application/pdf' }],
  });
  assert.equal(response.status, 200);
  assert.equal(calls.sends, 1);
});

test('rejects an oversized streamed body without relying on content-length', async () => {
  const { calls, handler } = setup({ rateData: [allowed] });
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(8 * 1024 * 1024));
      controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1));
      controller.close();
    },
  });
  const response = await handler(new Request('https://example.test/send-email', {
    method: 'POST', body: stream, duplex: 'half',
  }));
  assert.equal(response.status, 413);
  assert.equal(calls.sends, 0);
});

test('accepts a JSON body exactly at the 16 MiB limit', async () => {
  const { calls, send } = setup({ rateData: [allowed] });
  const body = { to: 'recipient@example.test', subject: 'Test', html: '' };
  const available = 16 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(body));
  body.html = 'x'.repeat(available);
  assert.equal(Buffer.byteLength(JSON.stringify(body)), 16 * 1024 * 1024);
  assert.equal((await send(body)).status, 200);
  assert.equal(calls.sends, 1);
});
