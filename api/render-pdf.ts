import type { VercelRequest, VercelResponse } from '@vercel/node';
import chromium from '@sparticuz/chromium';
import puppeteerCore, { type Browser } from 'puppeteer-core';

chromium.setGraphicsMode = false;

const isDev = process.env.NODE_ENV !== 'production' && !process.env.AWS_REGION;
const DEFAULT_ASSET_BASE = process.env.PDF_ASSET_BASE_URL;
const MAX_BODY_BYTES = 10 * 1024 * 1024;

class PayloadTooLargeError extends Error {}

export const config = {
  api: {
    bodyParser: false,
  },
};

type MarginInput =
  | number
  | {
      top?: number;
      right?: number;
      bottom?: number;
      left?: number;
    };

type PdfRequestPayload = {
  html: string;
  assetBaseUrl?: string;
  options?: {
    format?: string;
    landscape?: boolean;
    margin?: MarginInput;
    printBackground?: boolean;
  };
  metadata?: {
    title?: string;
    subject?: string;
    author?: string;
    keywords?: string;
    creator?: string;
  };
  watermark?: string;
  includeHeader?: boolean;
  includeSignatureSection?: boolean;
  guardianRun?: string;
  folioNumber?: string;
};

let browserPromise: Promise<Browser> | null = null;

const MAX_ACTIVE = Math.max(1, Number(process.env.PDF_MAX_ACTIVE) || 1);
const MAX_QUEUE = Math.max(0, Number(process.env.PDF_MAX_QUEUE ?? 5));
const MAX_PER_USER = Math.max(1, Number(process.env.PDF_MAX_PER_USER) || 2);
const QUEUE_TIMEOUT_MS = Math.max(1000, Number(process.env.PDF_QUEUE_TIMEOUT_MS) || 30000);
const PRIVATE_HOST = /^(localhost|.*\.local|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1|\[::1\])/i;

let activeRenders = 0;
const queue: Array<{ userId: string; resolve: (release: () => void) => void; reject: (error: Error) => void; timer: any }> = [];
const pendingPerUser = new Map<string, number>();

function pendingFor(userId: string): number {
  return pendingPerUser.get(userId) ?? 0;
}

function drainQueue() {
  while (activeRenders < MAX_ACTIVE && queue.length > 0) {
    const entry = queue.shift()!;
    clearTimeout(entry.timer);
    activeRenders += 1;
    entry.resolve(() => {
      activeRenders -= 1;
      pendingPerUser.set(entry.userId, pendingFor(entry.userId) - 1);
      drainQueue();
    });
  }
}

function acquireSlot(userId: string): Promise<() => void> {
  if (pendingFor(userId) >= MAX_PER_USER) {
    return Promise.reject(Object.assign(new Error('per-user limit'), { code: 'PER_USER' }));
  }
  if (queue.length >= MAX_QUEUE) {
    return Promise.reject(Object.assign(new Error('queue full'), { code: 'QUEUE_FULL' }));
  }
  return new Promise((resolve, reject) => {
    const entry = { userId, resolve, reject, timer: null as any };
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

function isBlockedUrl(rawUrl: string): boolean {
  if (/^(data|blob|about):/i.test(rawUrl)) return false;
  if (!/^https?:\/\//i.test(rawUrl)) return true;
  try {
    return PRIVATE_HOST.test(new URL(rawUrl).hostname);
  } catch {
    return true;
  }
}

async function authenticate(authorization?: string): Promise<{ id: string } | null> {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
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
  const user: any = await response.json().catch(() => null);
  return user?.id ? { id: user.id } : null;
}

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    if (isDev) {
      const puppeteerModule: any = await import('puppeteer');
      const puppeteer = puppeteerModule?.default ?? puppeteerModule;
      browserPromise = puppeteer.launch({
        headless: 'new',
        args: ['--font-render-hinting=none'],
      });
    } else {
      const executablePath = await chromium.executablePath();
      browserPromise = puppeteerCore.launch({
        args: chromium.args,
        defaultViewport: null,
        executablePath,
        headless: 'shell',
      });
    }
  }
  return browserPromise!;
}

function readRequestBody(req: VercelRequest): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(buffer);
    });

    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => reject(err));
  });
}

function toMillimeters(value?: number, fallback = '20mm'): string {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return `${value}mm`;
  }
  return fallback;
}

function normalizeMargin(input?: MarginInput): { top: string; right: string; bottom: string; left: string } {
  if (typeof input === 'number') {
    const mm = toMillimeters(input);
    return { top: mm, right: mm, bottom: mm, left: mm };
  }

  if (input && typeof input === 'object') {
    return {
      top: toMillimeters(input.top),
      right: toMillimeters(input.right),
      bottom: toMillimeters(input.bottom),
      left: toMillimeters(input.left),
    };
  }

  const fallback = '20mm';
  return { top: fallback, right: fallback, bottom: fallback, left: fallback };
}

function injectBaseHref(html: string, assetBaseUrl?: string): string {
  const base = assetBaseUrl?.trim() || DEFAULT_ASSET_BASE || '';
  if (!base) return html;

  if (/<base\s[^>]*href=/i.test(html)) {
    return html;
  }

  const normalized = base.endsWith('/') ? base : `${base}/`;
  const baseTag = `<base href="${normalized}">`;

  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n${baseTag}`);
  }

  return `<head>${baseTag}</head>${html}`;
}

async function renderPdf(payload: PdfRequestPayload): Promise<Buffer> {
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      if (isBlockedUrl(request.url())) {
        request.abort().catch(() => {});
      } else {
        request.continue().catch(() => {});
      }
    });

    const htmlWithBase = injectBaseHref(payload.html, payload.assetBaseUrl);

    await page.setContent(htmlWithBase, { waitUntil: 'networkidle0' });
    try {
      await page.emulateMediaType('print');
    } catch {
      // Ignore if emulateMediaType is not available in current runtime
    }

    const options = payload.options ?? {};
    const margin = normalizeMargin(options.margin);
    const format = (options.format || 'A4').toString().toUpperCase();
    const landscape = !!options.landscape;
    const printBackground = options.printBackground !== false;

    const pdfBuffer = await page.pdf({
      format: format as any,
      landscape,
      printBackground,
      preferCSSPageSize: true,
      margin,
    });

    return Buffer.from(pdfBuffer);
  } finally {
    await page.close();
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  let user;
  try {
    user = await authenticate(req.headers?.authorization as string | undefined);
  } catch (error) {
    console.error('[render-pdf] Authentication check failed', error);
    res.status(503).json({ error: 'No se pudo verificar la sesión. Intente nuevamente en unos minutos.' });
    return;
  }
  if (!user) {
    res.status(401).json({ error: 'Su sesión expiró. Vuelva a iniciar sesión e intente nuevamente.' });
    return;
  }

  let payload: PdfRequestPayload;

  try {
    const raw = await readRequestBody(req);
    payload = raw ? (JSON.parse(raw) as PdfRequestPayload) : ({} as PdfRequestPayload);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.status(413).json({ error: 'El documento es demasiado grande para generarse (máximo 10 MB).' });
      return;
    }
    console.error('[render-pdf] Invalid request payload', error);
    res.status(400).json({ error: 'Los datos del documento no son válidos. Recargue la página e intente nuevamente.' });
    return;
  }

  if (!payload?.html || typeof payload.html !== 'string') {
    res.status(400).json({ error: 'Faltan los datos del documento para generar el PDF. Recargue la página e intente nuevamente.' });
    return;
  }

  let release: () => void;
  try {
    release = await acquireSlot(user.id);
  } catch (error: any) {
    if (error?.code === 'TIMEOUT') {
      res.status(503).json({ error: 'El servicio de documentos está ocupado. Espere unos segundos e intente nuevamente.' });
      return;
    }
    res.status(429).json({ error: 'Hay demasiadas solicitudes de documentos en este momento. Espere unos minutos e intente nuevamente.' });
    return;
  }

  try {
    const pdfBuffer = await renderPdf(payload);
    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdfBuffer);
  } catch (error) {
    console.error('[render-pdf] Failed to render PDF', error);
    res.status(500).json({ error: 'No se pudo generar el documento PDF. Intente nuevamente; si el problema continúa, contacte a la administración.' });
  } finally {
    release();
  }
}
