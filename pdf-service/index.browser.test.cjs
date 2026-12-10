const assert = require('node:assert/strict');
const test = require('node:test');

process.env.PDF_SERVICE_TOKEN = process.env.PDF_SERVICE_TOKEN || 'local-test-token';
const app = require('./index');

const token = process.env.PDF_SERVICE_TOKEN;

async function startServer() {
  return new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
}

async function stopServer(server) {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (app.closeBrowser) await app.closeBrowser();
}

async function post(server, init) {
  const url = `http://127.0.0.1:${server.address().port}/api/render-pdf`;
  return fetch(url, init);
}

test('rejects anonymous PDF requests', async () => {
  const server = await startServer();
  try {
    const response = await post(server, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: '<p>should not render</p>' }),
    });
    assert.equal(response.status, 401);
  } finally {
    await stopServer(server);
  }
});

test('rejects an invalid bearer token', async () => {
  const server = await startServer();
  try {
    const response = await post(server, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer not-the-token' },
      body: JSON.stringify({ html: '<p>should not render</p>' }),
    });
    assert.equal(response.status, 401);
  } finally {
    await stopServer(server);
  }
});

test('rejects oversized HTML before rendering', async () => {
  const server = await startServer();
  try {
    const response = await post(server, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ html: 'x'.repeat(2 * 1024 * 1024 + 1) }),
    });
    assert.equal(response.status, 413);
  } finally {
    await stopServer(server);
  }
});

test('renders a PDF through the authenticated service using the configured Chrome', async () => {
  assert.ok(process.env.PUPPETEER_EXECUTABLE_PATH, 'Set PUPPETEER_EXECUTABLE_PATH to a trusted Chrome executable');
  const server = await startServer();

  try {
    const response = await post(server, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ html: '<!doctype html><p>PDF service check</p><img src="http://127.0.0.1:1/blocked.png">' }),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/pdf/);
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  } finally {
    await stopServer(server);
  }
});
