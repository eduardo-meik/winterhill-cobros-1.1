const express = require('express');
const cors = require('cors');
const puppeteer = require('puppeteer');
const puppeteerCore = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const app = express();
const PORT = process.env.PORT || 3000;

const MAX_ACTIVE = Math.max(1, Number(process.env.PDF_MAX_ACTIVE) || 1);
const MAX_QUEUE = Math.max(0, Number(process.env.PDF_MAX_QUEUE ?? 5));
const MAX_PER_USER = Math.max(1, Number(process.env.PDF_MAX_PER_USER) || 2);
const QUEUE_TIMEOUT_MS = Math.max(1000, Number(process.env.PDF_QUEUE_TIMEOUT_MS) || 30000);
const MAX_HTML_LENGTH = 2 * 1024 * 1024;

let activeRenders = 0;
const queue = [];
const pendingPerUser = new Map();

// Enable CORS for all origins
app.use(cors({
  origin: '*', // Allow any origin
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json({ limit: '10mb' }));

function pendingFor(userId) {
  return pendingPerUser.get(userId) || 0;
}

function drainQueue() {
  while (activeRenders < MAX_ACTIVE && queue.length > 0) {
    const entry = queue.shift();
    clearTimeout(entry.timer);
    activeRenders += 1;
    entry.resolve(() => {
      activeRenders -= 1;
      pendingPerUser.set(entry.userId, pendingFor(entry.userId) - 1);
      drainQueue();
    });
  }
}

function acquireSlot(userId) {
  if (pendingFor(userId) >= MAX_PER_USER) {
    return Promise.reject(Object.assign(new Error('per-user limit'), { code: 'PER_USER' }));
  }
  if (queue.length >= MAX_QUEUE) {
    return Promise.reject(Object.assign(new Error('queue full'), { code: 'QUEUE_FULL' }));
  }
  return new Promise((resolve, reject) => {
    const entry = { userId, resolve, reject, timer: null };
    entry.timer = setTimeout(() => {
      const index = queue.indexOf(entry);
      if (index >= 0) {
        queue.splice(index, 1);
        pendingPerUser.set(userId, pendingFor(userId) - 1);
      }
      reject(Object.assign(new Error('queue timeout'), { code: 'TIMEOUT' }));
    }, QUEUE_TIMEOUT_MS);
    queue.push(entry);
    pendingPerUser.set(userId, pendingFor(userId) + 1);
    drainQueue();
  });
}

const PRIVATE_HOST = /^(localhost|.*\.local|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1|\[::1\])/i;

function isBlockedUrl(rawUrl) {
  if (/^(data|blob|about):/i.test(rawUrl)) return false;
  if (!/^https?:\/\//i.test(rawUrl)) return true;
  try {
    return PRIVATE_HOST.test(new URL(rawUrl).hostname);
  } catch {
    return true;
  }
}

async function authenticate(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;

  const staticToken = process.env.PDF_SERVICE_TOKEN;
  if (staticToken && token === staticToken) return { id: 'service' };

  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !anonKey) return null;

  const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const user = await response.json().catch(() => null);
  return user && user.id ? { id: user.id } : null;
}


function normalizeMargin(rawMargin) {
  const fallback = { top: '20mm', right: '15mm', bottom: '20mm', left: '15mm' };
  if (rawMargin == null) return fallback;

  if (typeof rawMargin === 'number') {
    const mm = `${rawMargin}mm`;
    return { top: mm, right: mm, bottom: mm, left: mm };
  }

  if (typeof rawMargin === 'string') {
    return {
      top: rawMargin,
      right: rawMargin,
      bottom: rawMargin,
      left: rawMargin,
    };
  }

  if (typeof rawMargin === 'object') {
    return {
      top: rawMargin.top || fallback.top,
      right: rawMargin.right || fallback.right,
      bottom: rawMargin.bottom || fallback.bottom,
      left: rawMargin.left || fallback.left,
    };
  }

  return fallback;
}

let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = launchBrowser().catch((error) => {
      browserPromise = null;
      throw error;
    });
  }
  return browserPromise;
}

async function closeBrowser() {
  const current = browserPromise;
  browserPromise = null;
  if (!current) return;
  const browser = await current.catch(() => null);
  if (browser) await browser.close().catch(() => {});
}

async function launchBrowser() {
  const commonArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
  ];

  // Strategy 1: bundled Chrome from puppeteer (works in local/dev environments).
  try {
    return await puppeteer.launch({
      headless: 'new',
      args: commonArgs,
    });
  } catch (puppeteerErr) {
    console.warn('[pdf-service] puppeteer.launch failed, trying @sparticuz/chromium fallback:', puppeteerErr?.message);
  }

  // Strategy 2: Chromium binary optimized for serverless/container environments.
  const executablePath = await chromium.executablePath();
  return puppeteerCore.launch({
    executablePath,
    args: [...chromium.args, ...commonArgs],
    defaultViewport: chromium.defaultViewport,
    headless: 'shell',
  });
}

app.post('/api/render-pdf', async (req, res) => {
  let user;
  try {
    user = await authenticate(req);
  } catch (error) {
    console.error('[pdf-service] Authentication check failed:', error?.message);
    return res.status(503).json({ error: 'No se pudo verificar la sesión. Intente nuevamente en unos minutos.' });
  }
  if (!user) {
    return res.status(401).json({ error: 'Su sesión expiró. Vuelva a iniciar sesión e intente nuevamente.' });
  }

  const body = req.body || {};
  const html = body.html || body.htmlContent;

  if (!html || typeof html !== 'string') {
    return res.status(400).json({ error: 'Faltan los datos del documento para generar el PDF. Recargue la página e intente nuevamente.' });
  }
  if (html.length > MAX_HTML_LENGTH) {
    return res.status(413).json({ error: 'El documento supera el tamaño máximo permitido (2 MB).' });
  }

  let release;
  try {
    release = await acquireSlot(user.id);
  } catch (error) {
    if (error.code === 'TIMEOUT') {
      return res.status(503).json({ error: 'El servicio de documentos está ocupado. Espere unos segundos e intente nuevamente.' });
    }
    return res.status(429).json({ error: 'Hay demasiadas solicitudes de documentos en este momento. Espere unos minutos e intente nuevamente.' });
  }

  // Extract options from body.options or body root to support both formats
  const options = body.options || {};
  
  const format = options.format || body.format || 'Letter';
  const landscape = options.landscape || (body.orientation === 'landscape');
  const printBackground = options.printBackground !== undefined ? options.printBackground : true;
  const margin = normalizeMargin(options.margin || body.margin);

  const displayHeaderFooter = options.displayHeaderFooter === true;
  const headerTemplate = typeof options.headerTemplate === 'string' ? options.headerTemplate : '';
  const footerTemplate = typeof options.footerTemplate === 'string' ? options.footerTemplate : '';

  const metadata = body.metadata || {};

  let page;
  try {
    const browser = await getBrowser();
    page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      if (isBlockedUrl(request.url())) {
        request.abort().catch(() => {});
      } else {
        request.continue().catch(() => {});
      }
    });

    if (metadata && metadata.title) {
      await page.evaluateOnNewDocument(title => {
        document.title = title;
      }, metadata.title);
    }

    await page.setContent(html, { waitUntil: 'domcontentloaded' });

    const pdfBuffer = await page.pdf({
      format,
      landscape,
      printBackground,
      margin,
      displayHeaderFooter,
      headerTemplate,
      footerTemplate,
      preferCSSPageSize: true,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="documento.pdf"');
    return res.send(pdfBuffer);
  } catch (error) {
    console.error('Error generating PDF:', error);
    return res.status(500).json({ error: 'No se pudo generar el documento PDF. Intente nuevamente; si el problema continúa, contacte a la administración.' });
  } finally {
    if (page) await page.close().catch(() => {});
    release();
  }
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/', (req, res) => {
  res.send('PDF Service is running. Use POST /api/render-pdf to generate PDFs.');
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`PDF service listening on port ${PORT}`);
  });
}

module.exports = app;
module.exports.closeBrowser = closeBrowser;
