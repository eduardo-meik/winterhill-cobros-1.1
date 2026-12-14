/**
 * Pruebas de cierre de sprint contra el entorno publicado.
 * Cubren los cuatro requerimientos del cliente: tarjeta de estudiantes del apoderado,
 * buscador flexible, proceso 2027 y estudiantes prioritarios que no figuran como deudores.
 *
 * Requiere .env con VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY.
 * Ejecutar con: npx playwright test
 */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');

function loadEnv() {
  const envPath = path.join(process.cwd(), '.env');
  const env = {};
  fs.readFileSync(envPath, 'utf8').replace(/\r/g, '').split('\n').forEach(line => {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (!match) return;
    env[match[1].trim()] = match[2].trim().replace(/^["']|["']$/g, '');
  });
  return env;
}

const env = loadEnv();
const BASE_URL = process.env.E2E_BASE_URL || 'https://gestion.colegiowinterhill.cl';
const ADMIN_USER_ID = env.E2E_ADMIN_USER_ID || 'bd72b98b-e2e7-43a1-a225-21c0fbbbf918';
const SEED_MARK = 'E2E-BECA-SEED';
const UPDATE_SEED_MARK = 'E2E-UPDATE-SEED';
const ACADEMIC_YEAR = Number(process.env.E2E_ACADEMIC_YEAR || 2026);

let admin;
let sessionValue;
let guardian;
let student;

// La app lee la sesión de Supabase desde localStorage, igual que create-student-video.cjs.
async function buildSession() {
  const { data: userData, error: userError } = await admin.auth.admin.getUserById(ADMIN_USER_ID);
  if (userError) throw userError;
  const email = userData?.user?.email;
  if (!email) throw new Error('El usuario E2E no tiene email');

  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
    options: { redirectTo: `${BASE_URL}/auth/callback` },
  });
  if (linkError) throw linkError;

  const hashedToken = linkData?.properties?.hashed_token;
  if (!hashedToken) throw new Error('Supabase no devolvió hashed_token');

  const { data: sessionData, error: sessionError } = await admin.auth.verifyOtp({
    token_hash: hashedToken,
    type: 'magiclink',
  });
  if (sessionError) throw sessionError;
  const session = sessionData?.session;
  if (!session?.access_token || !session?.refresh_token) throw new Error('Sin sesión válida');

  const captured = {};
  const client = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storage: {
        getItem: key => (key in captured ? captured[key] : null),
        setItem: (key, value) => { captured[key] = value; },
        removeItem: key => { delete captured[key]; },
      },
      storageKey: 'supabase.auth.token',
    },
  });
  const { error: setError } = await client.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  if (setError) throw setError;

  const serialized = captured['supabase.auth.token'];
  if (!serialized) throw new Error('No se pudo serializar la sesión');
  return { serialized, email };
}

async function pickGuardianWithStudents() {
  // Se piden pocos apoderados y se consulta el vínculo uno por uno: un `.in()` con
  // cientos de UUID deja la URL demasiado larga y la petición falla.
  const { data: guardians, error: guardiansError } = await admin
    .from('guardians')
    .select('id, first_name, last_name, run, apellido_paterno, apellido_materno')
    .not('apellido_paterno', 'is', null)
    .not('apellido_materno', 'is', null)
    .limit(300);
  if (guardiansError) throw guardiansError;

  const accented = guardians.filter(g => /[ÁÉÍÓÚÑÜ]/i.test(`${g.apellido_paterno} ${g.apellido_materno}`));
  const candidates = [...accented, ...guardians.filter(g => !accented.includes(g))].slice(0, 12);

  for (const candidate of candidates) {
    const { data: links, error: linkError } = await admin
      .from('student_guardian')
      .select('student_id')
      .eq('guardian_id', candidate.id)
      .limit(1);
    if (linkError) throw linkError;
    if (!links?.length) continue;

    const { data: students, error: studentsError } = await admin
      .from('students')
      .select('id, whole_name, run, estado_std')
      .eq('id', links[0].student_id)
      .limit(1);
    if (studentsError) throw studentsError;
    if (students?.length) return { guardian: candidate, student: students[0] };
  }

  throw new Error('Ningún apoderado de la muestra tiene estudiantes vinculados');
}

/** Estudiante sin cuotas impagas: sirve para sembrar una cuota y saber que el cambio es solo nuestro. */
async function pickStudentWithoutDebt() {
  const { data: fees, error } = await admin
    .from('fee')
    .select('student_id, status, es_beca, amount, due_date, owner_id, guardian_id, year_academico, student_nombre_text, student_run_text, curso_nombre_text')
    .eq('year_academico', ACADEMIC_YEAR)
    .limit(5000);
  if (error) throw error;

  const byStudent = new Map();
  for (const fee of fees) {
    const entry = byStudent.get(fee.student_id) || { unpaid: 0, sample: fee };
    if (fee.status !== 'paid' && fee.status !== 'cancelled') entry.unpaid += 1;
    byStudent.set(fee.student_id, entry);
  }

  const clean = [...byStudent.entries()].find(([, entry]) => entry.unpaid === 0);
  if (!clean) throw new Error('No hay estudiantes sin deuda para sembrar la prueba de becas');
  return clean[1].sample;
}

async function removeSeedFees() {
  const { error } = await admin.from('fee').delete().eq('notes', SEED_MARK);
  if (error) throw error;
  await admin.from('fee').delete().eq('notes', UPDATE_SEED_MARK);
}

/** Cuota impaga con fecha pasada: la pantalla la muestra Vencida aunque en la base siga pending. */
async function seedOverdueFee(sample) {
  const past = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
  const { data, error } = await admin
    .from('fee')
    .insert({
      student_id: sample.student_id,
      guardian_id: sample.guardian_id,
      owner_id: sample.owner_id,
      amount: 9999998,
      due_date: past,
      status: 'pending',
      year_academico: ACADEMIC_YEAR,
      year: ACADEMIC_YEAR,
      numero_cuota: 98,
      notes: UPDATE_SEED_MARK,
      es_beca: false,
      student_nombre_text: sample.student_nombre_text,
      student_run_text: sample.student_run_text,
      curso_nombre_text: sample.curso_nombre_text,
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}

async function studentNameById(studentId) {
  const { data, error } = await admin
    .from('students')
    .select('whole_name')
    .eq('id', studentId)
    .limit(1);
  if (error) throw error;
  return data?.[0]?.whole_name || '';
}

async function seedFee(sample, { esBeca }) {
  const { data, error } = await admin
    .from('fee')
    .insert({
      student_id: sample.student_id,
      guardian_id: sample.guardian_id,
      owner_id: sample.owner_id,
      amount: 9999999,
      due_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      status: 'pending',
      year_academico: ACADEMIC_YEAR,
      year: ACADEMIC_YEAR,
      numero_cuota: 99,
      notes: SEED_MARK,
      es_beca: esBeca,
      student_nombre_text: sample.student_nombre_text,
      student_run_text: sample.student_run_text,
      curso_nombre_text: sample.curso_nombre_text,
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}

function statValue(page, title) {
  return page.getByText(title, { exact: true }).locator('xpath=following-sibling::p[1]');
}

function toNumber(text) {
  const digits = String(text || '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

/** Recarga el dashboard y devuelve las métricas: las tarjetas solo se pintan cuando los datos llegaron. */
async function readStats(page) {
  await page.reload();
  await expect(page.getByText('Top Deudores')).toBeVisible();
  await expect(page.getByText('Deuda Total', { exact: true })).toBeVisible();
  return {
    totalDebt: toNumber(await statValue(page, 'Deuda Total').textContent()),
    activeDebtors: toNumber(await statValue(page, 'Deudores Activos').textContent()),
  };
}

/** Estudiante con cuotas impagas del año indicado, para probar el modal de pago. */
async function pickStudentWithPendingFee(year) {
  const { data: fees, error } = await admin
    .from('fee')
    .select('student_id, numero_cuota, year_academico')
    .eq('year_academico', year)
    .eq('status', 'pending')
    .limit(1);
  if (error) throw error;
  if (!fees?.length) throw new Error(`Sin cuotas pendientes en ${year} para probar`);

  const { data: students, error: studentsError } = await admin
    .from('students')
    .select('id, whole_name, run')
    .eq('id', fees[0].student_id)
    .limit(1);
  if (studentsError) throw studentsError;
  return students[0];
}

/** Botón de resultado del buscador de apoderados: "NOMBRE APELLIDOS / RUN: ...". */
function resultButton(page, text) {
  return page.getByRole('button', { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') });
}

test.beforeAll(async () => {
  admin = createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  sessionValue = await buildSession();
  const picked = await pickGuardianWithStudents();
  guardian = picked.guardian;
  student = picked.student;
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(([key, value]) => {
    window.localStorage.setItem(key, value);
  }, ['supabase.auth.token', sessionValue.serialized]);
});

test.afterAll(async () => {
  await removeSeedFees();
});

test('la sesión de staff entra al dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Deudores Activos')).toBeVisible();
});

test('el buscador encuentra al apoderado por RUN', async ({ page }) => {
  await page.goto('/matricula');
  await expect(page.getByText('Modo asistido').first()).toBeVisible();

  await page.getByLabel('Buscar apoderado por nombre, RUN o email').fill(guardian.run);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();

  await expect(resultButton(page, guardian.apellido_paterno).first()).toBeVisible();
});

test('el buscador acepta nombre y apellido en orden invertido', async ({ page }) => {
  await page.goto('/matricula');
  await expect(page.getByText('Modo asistido').first()).toBeVisible();

  const reversed = `${guardian.apellido_paterno} ${guardian.first_name}`.toLowerCase();
  await page.getByLabel('Buscar apoderado por nombre, RUN o email').fill(reversed);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();

  await expect(resultButton(page, guardian.apellido_paterno).first()).toBeVisible();
});

test('el buscador ignora tildes y mayúsculas', async ({ page }) => {
  const hasAccent = /[ÁÉÍÓÚÑÜ]/i.test(`${guardian.apellido_paterno} ${guardian.apellido_materno}`);
  test.skip(!hasAccent, 'El apoderado elegido no tiene tildes en el apellido');

  const plain = `${guardian.apellido_paterno}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  await page.goto('/matricula');
  await expect(page.getByText('Modo asistido').first()).toBeVisible();

  await page.getByLabel('Buscar apoderado por nombre, RUN o email').fill(plain.toUpperCase());
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();

  await expect(resultButton(page, guardian.apellido_paterno).first()).toBeVisible();
});

test('el buscador acepta dos términos en cualquier orden', async ({ page }) => {
  await page.goto('/matricula');
  await expect(page.getByText('Modo asistido').first()).toBeVisible();

  const scrambled = `${guardian.apellido_materno} ${guardian.first_name}`.toLowerCase();
  await page.getByLabel('Buscar apoderado por nombre, RUN o email').fill(scrambled);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();

  await expect(resultButton(page, guardian.apellido_paterno).first()).toBeVisible();
});

test('la tarjeta de estudiantes muestra los alumnos matriculados del apoderado', async ({ page }) => {
  await page.goto('/matricula');
  await expect(page.getByText('Modo asistido').first()).toBeVisible();

  await page.getByLabel('Buscar apoderado por nombre, RUN o email').fill(guardian.run);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await resultButton(page, `${guardian.first_name} ${guardian.last_name}`).first().click();

  await expect(page.getByText('Mis Matrículas').first()).toBeVisible();
  await page.getByRole('button', { name: /Iniciar Nueva Matrícula/ }).first().click();
  await expect(page.getByText('Mis Alumnos Asociados').first()).toBeVisible();

  await expect(page.getByText(student.whole_name, { exact: false }).first()).toBeVisible();
  await expect(page.getByText('Sin estudiantes matriculados asociados')).toBeHidden();
  await expect(page.getByText(/No se pudieron cargar los estudiantes/)).toBeHidden();
});

test('el proceso 2027 está disponible en los selectores de año', async ({ page }) => {
  await page.goto('/reporting');
  await expect(page.getByRole('heading', { name: 'Reportes' })).toBeVisible();

  const yearOptions = (await page.locator('select option').allTextContents()).map(option => option.trim());
  expect(yearOptions.some(option => option.includes('2027'))).toBe(true);
});

test('el año elegido en el header manda en el módulo de matrícula', async ({ page }) => {
  const nextYear = new Date().getFullYear() + 1;
  await page.goto('/matricula');
  await expect(page.getByText('Modo asistido').first()).toBeVisible();

  // Solo cambia el año: no selecciona apoderado, así que no crea matrículas en la base.
  await page.locator('#year-selector').selectOption(String(nextYear));

  await expect(page.getByRole('heading', { name: `Matrícula ${nextYear}` })).toBeVisible();
});

test('Aranceles marca como Vencido las cuotas cuya fecha ya pasó', async ({ page }) => {
  await page.goto('/payments');
  await expect(page.getByRole('heading', { name: 'Aranceles' })).toBeVisible();

  // Antes del arreglo ninguna cuota mostraba Vencido: el estado guardado nunca cambia.
  await expect(page.locator('table').getByText('Vencido').first()).toBeVisible({ timeout: 30000 });
});

test('Registrar Pago lista las cuotas del año aunque el header esté en otro', async ({ page }) => {
  const year = new Date().getFullYear();
  const studentWithFee = await pickStudentWithPendingFee(year);

  await page.goto('/payments');
  await expect(page.getByRole('heading', { name: 'Aranceles' })).toBeVisible();

  // El cajero deja el header en el proceso siguiente: el modal debe seguir cobrando.
  await page.locator('#year-selector').selectOption(String(year + 1));
  await page.getByRole('button', { name: /Registrar Pago/ }).click();

  await page.getByPlaceholder('Buscar por nombre, RUN o curso...').fill(studentWithFee.run);
  await page.getByText(studentWithFee.whole_name, { exact: false }).first().click();

  const cuotaSelect = page.locator('select[name="numero_cuota"]');
  await expect(cuotaSelect).toBeVisible({ timeout: 30000 });
  const options = await cuotaSelect.locator('option').allTextContents();
  expect(options.some(text => text.includes(`· ${year} ·`))).toBe(true);
});

test('una cuota de beca no convierte al estudiante en deudor', async ({ page }) => {  const sample = await pickStudentWithoutDebt();
  await removeSeedFees();

  await page.goto('/');
  const base = await readStats(page);

  // Control: una cuota normal del mismo monto sí mueve las métricas. Sin esto la prueba
  // de la beca pasaría aunque la cuota nunca se hubiera cargado.
  const controlId = await seedFee(sample, { esBeca: false });
  const withControl = await readStats(page);
  expect(withControl.totalDebt - base.totalDebt).toBeGreaterThan(9_000_000);
  expect(withControl.activeDebtors - base.activeDebtors).toBeGreaterThanOrEqual(1);
  await admin.from('fee').delete().eq('id', controlId);

  // La misma cuota marcada como beca no suma deuda ni crea un deudor. Las bandas
  // toleran que otra cuota real cambie de estado mientras corre la prueba.
  const becaId = await seedFee(sample, { esBeca: true });
  const withBeca = await readStats(page);
  expect(withBeca.totalDebt - base.totalDebt).toBeLessThan(1_000_000);
  expect(withBeca.activeDebtors - base.activeDebtors).toBeLessThanOrEqual(0);
  await expect(page.getByText('$9.999.999')).toBeHidden();

  await admin.from('fee').delete().eq('id', becaId);
});

test('se puede actualizar una cuota impaga vencida', async ({ page }) => {
  const sample = await pickStudentWithoutDebt();
  await admin.from('fee').delete().eq('notes', UPDATE_SEED_MARK);
  const feeId = await seedOverdueFee(sample);
  const studentName = await studentNameById(sample.student_id);

  // Al guardar, la app ofrece imprimir el recibo: lo descartamos.
  page.on('dialog', dialog => dialog.dismiss());

  try {
    await page.goto('/payments');
    await expect(page.getByRole('heading', { name: 'Aranceles' })).toBeVisible();

    await page.getByLabel('Buscar pagos por nombre').fill(studentName);

    // La cuota sembrada está impaga y con fecha pasada: la pantalla la muestra Vencida
    // mientras en la base sigue pending. Antes del fix, guardar fallaba con
    // "La cuota cambió de estado".
    const seededRow = page.locator('tr').filter({ hasText: /9[.,]999[.,]998/ }).first();
    await expect(seededRow).toBeVisible({ timeout: 20000 });
    await seededRow.getByRole('button', { name: 'Ver Detalles' }).click();

    await page.getByRole('button', { name: 'Editar Pago' }).click();
    await page.locator('select[name="status"]').selectOption('paid');
    await page.getByRole('button', { name: 'Guardar Cambios' }).click();

    await expect(page.getByText('Pago actualizado exitosamente')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(/cambi[oó] de estado/i)).toBeHidden();

    // La lista se refresca al guardar: la cuota ya pagada sale de "Por Cobrar" y
    // reabrirla no muestra el estado viejo (antes quedaba en caché hasta 5 min).
    await expect(seededRow).toBeHidden({ timeout: 45000 });

    const { data, error } = await admin.from('fee').select('status').eq('id', feeId).single();
    if (error) throw error;
    expect(data.status).toBe('paid');
  } finally {
    await admin.from('fee').delete().eq('id', feeId);
  }
});