/**
 * Benchmark reproducible de tiempos de carga de las tablas: Aranceles, Estudiantes y Apoderados.
 *
 * Mide contra producción:
 *  - REST: las mismas peticiones que hace cada modulo (con JWT de staff => incluye RLS).
 *  - UI:   goto -> primera fila visible (frio) y navegacion SPA por el menu (1a y 2a visita, con peticiones a Supabase).
 *
 * Uso: npm run bench:modules   (o: node e2e/playwright/bench-modules.cjs)
 * Requiere .env con VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY y E2E_ADMIN_USER_ID.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');

const ROOT = path.join(__dirname, '..', '..');
const env = {};
fs.readFileSync(path.join(ROOT, '.env'), 'utf8').replace(/\r/g, '').split('\n').forEach((line) => {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
});
const BASE_URL = process.env.E2E_BASE_URL || 'https://gestion.colegiowinterhill.cl';
const ADMIN_USER_ID = env.E2E_ADMIN_USER_ID || 'bd72b98b-e2e7-43a1-a225-21c0fbbbf918';
const YEAR = String(process.env.BENCH_YEAR || new Date().getFullYear());
const REST = `${env.VITE_SUPABASE_URL}/rest/v1`;

const APP_SELECT = {
  fee: '*,student:students(id,first_name,apellido_paterno,apellido_materno,whole_name,run,curso:cursos(id,nom_curso))',
  students: '*,curso:cursos(id,nom_curso,nivel,year_academico)',
  guardians: '*',
};
// Select acotado de referencia (el que usaba Aranceles por REST antes del RPC get_fee_year).
const FEE_SELECT = 'id,student_id,year_academico,numero_cuota,amount,due_date,payment_date,status,payment_method,num_boleta,mov_bancario,notes,created_at,institucion_financiera,student:students(id,first_name,apellido_paterno,apellido_materno,whole_name,run,curso:cursos(id,nom_curso))';
const ORDER = { fee: ['created_at.asc', 'id.asc'], students: ['apellido_paterno.asc', 'id.asc'], guardians: ['last_name.asc', 'id.asc'] };
const PAGE = { fee: 2000, students: 1000, guardians: 1000 };

async function staffToken(admin) {
  const { data: userData, error: userError } = await admin.auth.admin.getUserById(ADMIN_USER_ID);
  if (userError) throw userError;
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: userData.user.email, options: { redirectTo: `${BASE_URL}/auth/callback` } });
  if (linkError) throw linkError;
  const { data: sessionData, error: sessionError } = await admin.auth.verifyOtp({ token_hash: linkData.properties.hashed_token, type: 'magiclink' });
  if (sessionError) throw sessionError;
  const captured = {};
  const client = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true, autoRefreshToken: true, detectSessionInUrl: false,
      storage: { getItem: (k) => (k in captured ? captured[k] : null), setItem: (k, v) => { captured[k] = v; }, removeItem: (k) => { delete captured[k]; } },
      storageKey: 'supabase.auth.token',
    },
  });
  const { error } = await client.auth.setSession({ access_token: sessionData.session.access_token, refresh_token: sessionData.session.refresh_token });
  if (error) throw error;
  return captured['supabase.auth.token'];
}

async function timedFetch(url, token, withCount) {
  const headers = { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` };
  if (withCount) headers.Prefer = 'count=exact';
  const t0 = performance.now();
  const res = await fetch(url, { headers });
  const body = await res.text();
  const ms = performance.now() - t0;
  if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 200)}`);
  return { ms, bytes: body.length, rows: JSON.parse(body).length, total: Number((res.headers.get('content-range') || '').split('/')[1] || 0) };
}

// Mismo recorrido que el hook actual: paginas secuenciales, count en cada una.
async function benchAppQuery(table, token) {
  const params = new URLSearchParams({ select: APP_SELECT[table] });
  ORDER[table].forEach((o) => params.append('order', o));
  let start = 0; let total = null; let pages = 0; let bytes = 0;
  const t0 = performance.now();
  do {
    const r = await timedFetch(`${REST}/${table}?${params}&limit=${PAGE[table]}&offset=${start}`, token, true);
    total = r.total; bytes += r.bytes; pages += 1; start += r.rows;
    if (r.rows === 0) break;
  } while (start < total);
  return { ms: performance.now() - t0, pages, rows: start, bytes };
}

// Referencia REST por anio (fase 1): count solo en la pagina 1 y el resto en paralelo.
async function benchFeeByYear(year, token, withCount = true) {
  const params = new URLSearchParams({ select: FEE_SELECT });
  ORDER.fee.forEach((o) => params.append('order', o));
  const t0 = performance.now();
  const first = await timedFetch(`${REST}/fee?${params}&year_academico=eq.${year}&limit=1000&offset=0`, token, withCount);
  const total = first.total || first.rows;
  const rest = [];
  for (let o = 1000; o < total; o += 1000) rest.push(timedFetch(`${REST}/fee?${params}&year_academico=eq.${year}&limit=1000&offset=${o}`, token, false));
  const more = await Promise.all(rest);
  return {
    ms: performance.now() - t0,
    pages: 1 + more.length,
    rows: first.rows + more.reduce((a, r) => a + r.rows, 0),
    bytes: first.bytes + more.reduce((a, r) => a + r.bytes, 0),
  };
}

// Fase 2: RPC get_fee_year (una sola peticion, SECURITY DEFINER con chequeo de staff).
async function benchFeeRpc(year, token) {
  const t0 = performance.now();
  const res = await fetch(`${REST}/rpc/get_fee_year`, {
    method: 'POST',
    headers: { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_year: year }),
  });
  const body = await res.text();
  const ms = performance.now() - t0;
  if (!res.ok) return { ms, error: `${res.status} ${body.slice(0, 140)}` };
  return { ms, rows: JSON.parse(body).length, bytes: body.length };
}

const initScript = ([token, year]) => {
  window.localStorage.setItem('supabase.auth.token', token);
  window.localStorage.setItem('winterhill_academic_year', year);
};

async function waitForRows(page, h1, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const s = await page.evaluate(() => {
      const body = document.body.innerText || '';
      return {
        h: (document.querySelector('h1')?.innerText || '').trim(),
        rows: document.querySelectorAll('tbody tr').length,
        // Estado vacío legítimo (p. ej. Aranceles 2027 con el filtro "un alumno por página").
        empty: /No hay pagos para mostrar|No se encontraron/.test(body),
      };
    }).catch(() => null);
    if (s && s.h === h1 && (s.rows > 0 || s.empty)) return Date.now() - t0;
    await page.waitForTimeout(50);
  }
  return -1;
}

async function benchCold(browser, sessionValue, route, h1) {
  const ctx = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 1000 } });
  await ctx.addInitScript(initScript, [sessionValue, YEAR]);
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  const ms = await waitForRows(page, h1, 180000);
  const elapsed = ms < 0 ? -1 : Date.now() - t0;
  await ctx.close();
  return elapsed;
}

(async () => {
  const admin = createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const sessionValue = await staffToken(admin);
  const staff = JSON.parse(sessionValue).access_token || (JSON.parse(sessionValue).currentSession || {}).access_token;

  console.log(`Benchmark contra ${BASE_URL} (anio academico ${YEAR})\n`);
  console.log('== REST (JWT staff, incluye RLS) ==');
  const feeAllYears = await benchAppQuery('fee', staff);
  console.log(`${'Aranceles  (referencia: fee de TODOS los anios)'.padEnd(60)} ${feeAllYears.ms.toFixed(0).padStart(6)} ms | ${feeAllYears.rows} filas | ${feeAllYears.pages} peticiones | ${(feeAllYears.bytes / 1024).toFixed(0)} KB`);
  const byYear = await benchFeeByYear(YEAR, staff, true);
  console.log(`${('Aranceles  (REST por anio, fase 1: referencia)').padEnd(60)} ${byYear.ms.toFixed(0).padStart(6)} ms | ${byYear.rows} filas | ${byYear.pages} peticiones | ${(byYear.bytes / 1024).toFixed(0)} KB`);
  const rpc = await benchFeeRpc(YEAR, staff);
  console.log(`${('Aranceles  (RPC get_fee_year, fase 2: anio ' + YEAR + ')').padEnd(60)} ${rpc.error ? 'no disponible: ' + rpc.error : `${rpc.ms.toFixed(0).padStart(6)} ms | ${rpc.rows} filas | 1 peticion | ${(rpc.bytes / 1024).toFixed(0)} KB`}`);
  for (const [table, label] of [['students', 'Estudiantes  (app: select=* + curso)'], ['guardians', 'Apoderados  (app: select=*)']]) {
    const r = await benchAppQuery(table, staff);
    console.log(`${label.padEnd(60)} ${r.ms.toFixed(0).padStart(6)} ms | ${r.rows} filas | ${r.pages} peticiones | ${(r.bytes / 1024).toFixed(0)} KB`);
  }

  console.log('\n== UI (Chromium, goto -> primera fila visible) ==');
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [route, h1] of [['/payments', 'Aranceles'], ['/students', 'Estudiantes'], ['/guardians', 'Apoderados']]) {
      const ms = await benchCold(browser, sessionValue, route, h1);
      console.log(`${('frio ' + route).padEnd(44)} ${ms < 0 ? 'timeout' : ms + ' ms'}`);
    }
    const ctx = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 1000 } });
    await ctx.addInitScript(initScript, [sessionValue, YEAR]);
    const page = await ctx.newPage();
    let apiRequests = 0;
    page.on('request', (r) => { if (r.url().includes('.supabase.co/')) apiRequests += 1; });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    for (const round of ['1a', '2a']) {
      for (const [name, h1] of [['Estudiantes', 'Estudiantes'], ['Apoderados', 'Apoderados'], ['Aranceles', 'Aranceles']]) {
        await page.waitForTimeout(800);
        apiRequests = 0;
        const t0 = Date.now();
        await page.getByRole('button', { name, exact: true }).first().click();
        const ms = await waitForRows(page, h1, 180000);
        const elapsed = Date.now() - t0;
        await page.waitForTimeout(600);
        console.log(`${(`SPA ${round} visita ${name}`).padEnd(44)} ${ms < 0 ? 'timeout' : elapsed + ' ms'} | ${apiRequests} peticiones a Supabase`);
      }
    }
    await ctx.close();
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
