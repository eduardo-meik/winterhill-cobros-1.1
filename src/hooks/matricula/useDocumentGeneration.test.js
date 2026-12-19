import { act, renderHook } from '@testing-library/react';
import { useDocumentGeneration } from './useDocumentGeneration';
import { sendEmailViaFunction } from '../../services/email';
import { approveEnrollmentPaymentPlans, finalizeEnrollmentConfirm, createPrestacionDocument, buildPrestacionPayload } from '../../services/matricula';

jest.mock('../../services/matricula', () => ({
  mergeHtmlDocuments: jest.fn((documents) => documents.join('')),
  ensureEnrollmentDocuments: jest.fn().mockResolvedValue(),
  finalizeEnrollmentConfirm: jest.fn().mockResolvedValue({ folio: '<folio>' }),
  finalizeEnrollmentPreview: jest.fn().mockResolvedValue({ ok: true }),
  approveEnrollmentPaymentPlans: jest.fn().mockResolvedValue(),
  fetchCurrentApprovedPlan: jest.fn().mockResolvedValue(null),
  syncEnrollmentStudentCourses: jest.fn().mockResolvedValue(),
  assignEnrollmentFolio: jest.fn().mockResolvedValue('ENR-2027-0001'),
  sha256: jest.fn().mockResolvedValue('hash-1'),
  createPrestacionDocument: jest.fn().mockResolvedValue({ id: 'doc-1' }),
  saveChequesForEnrollment: jest.fn().mockResolvedValue(),
  buildPrestacionPayload: jest.fn((opts) => ({ ...opts })),
  renderPrestacionWithAnnex: jest.fn((payload, opts) => `<html>CONTRATO[${payload.students.map((s) => s.id).join(',')}]+ANEXO:${opts?.annex || 'none'}</html>`),
  renderSingleDocument: jest.fn((payload, type) => `<html>${type}[${payload.students.map((s) => s.id).join(',')}]</html>`),
  buildEnrollmentPaymentPlan: jest.fn(({ economic }) => {
    const cuotas = Math.max(0, Number(economic?.cantidad_cuotas) || 0);
    const total = Math.max(0, Number(economic?.colegiatura_anual) || 0);
    const aplica = total > 0 && cuotas > 0;
    return {
      n_cuotas: aplica ? cuotas : 0,
      monto_total: aplica ? total : 0,
      monto_por_cuota: aplica ? Math.round(total / cuotas) : 0,
      cuotas: [],
    };
  }),
}));
jest.mock('../../services/pdfGenerator', () => ({
  generatePDFFromHTML: jest.fn().mockResolvedValue(new Blob(['pdf'])),
}));
jest.mock('../../services/email', () => ({
  sendEmailViaFunction: jest.fn().mockResolvedValue({ status: 'sent' }),
  blobToBase64: jest.fn().mockResolvedValue('cGRm'),
}));
jest.mock('../../services/enrollmentReceipt', () => ({
  buildEnrollmentReceiptHtml: jest.fn().mockReturnValue('<p>Comprobante</p>'),
}));
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { loading: jest.fn(), success: jest.fn(), error: jest.fn(), dismiss: jest.fn() },
}));

test('escapes guardian, student and folio data in enrollment emails', async () => {
  const { result } = renderHook(() => useDocumentGeneration({
    guardian: { id: 'guardian', email: 'guardian@example.test', first_name: '<img>', last_name: '& Familia' },
    enrollment: { id: 'enrollment', year: '<año>', meta: {} },
    students: [{ id: 'student', whole_name: '<script>student</script>' }],
    year: '<year>',
    studentEconomicMap: {},
    availableYearCourses: [],
    setEnrollment: jest.fn(),
  }));

  act(() => result.current.setPreviewHtml('<p>Contrato</p>'));
  await act(async () => result.current.handleSendPagareEmail());
  expect(sendEmailViaFunction).toHaveBeenLastCalledWith(expect.objectContaining({
    html: expect.stringContaining('&lt;img&gt; &amp; Familia'),
  }));
  expect(sendEmailViaFunction.mock.lastCall[0].html).toContain('&lt;year&gt;');

  await act(async () => result.current.handleFinalizeConfirm());
  await act(async () => result.current.handleEmailEnrollmentReceipt());
  const html = sendEmailViaFunction.mock.lastCall[0].html;
  expect(html).toContain('&lt;img&gt; &amp; Familia');
  expect(html).toContain('&lt;script&gt;student&lt;/script&gt;');
  expect(html).toContain('&lt;año&gt;');
  expect(html).toContain('&lt;folio&gt;');
  expect(html).not.toContain('<script>');
});

test('si la matrícula ya estaba finalizada avisa que no hace falta volver a confirmar', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  finalizeEnrollmentConfirm.mockRejectedValueOnce(new Error('ENROLLMENT_COMPLETED: enrollment enr is already completed'));
  const { result } = renderHook(() => useDocumentGeneration({
    guardian: { id: 'guardian', email: 'g@example.test' },
    enrollment: { id: 'enr', year: 2027, meta: {} },
    students: [{ id: 'student', whole_name: 'Alumno' }],
    year: 2027,
    studentEconomicMap: {},
    availableYearCourses: [],
    setEnrollment: jest.fn(),
  }));

  await act(async () => result.current.handleFinalizeConfirm());
  expect(result.current.finalizeAlert?.message).toMatch(/ya fue finalizada/i);
  console.error.mockRestore();
});

test('avisa cuando el alumno ya tiene otra matrícula completada del mismo año', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  finalizeEnrollmentConfirm.mockRejectedValueOnce(new Error(
    'ALUMNO_YA_MATRICULADO: el estudiante FACUNDO AQUEVEQUE SOLANO (RUN 27.126.104-7) ya tiene la matricula 2027 completada con Maria Paz Solano Peñaranda (folio ENR-2027-20261214115205-3cfe4cbc)'
  ));
  const { result } = renderHook(() => useDocumentGeneration({
    guardian: { id: 'guardian', email: 'g@example.test' },
    enrollment: { id: 'enr', year: 2027, meta: {} },
    students: [{ id: 'student', whole_name: 'FACUNDO AQUEVEQUE SOLANO' }],
    year: 2027,
    studentEconomicMap: {},
    availableYearCourses: [],
    setEnrollment: jest.fn(),
  }));

  await act(async () => result.current.handleFinalizeConfirm());

  const message = result.current.finalizeAlert?.message || '';
  expect(message).toContain('No se puede finalizar la matrícula');
  expect(message).toContain('FACUNDO AQUEVEQUE SOLANO');
  expect(message).toContain('ENR-2027-20261214115205-3cfe4cbc');
  console.error.mockRestore();
});

test('handlePrint permite imprimir contrato, pagaré o ambos', async () => {
  jest.useFakeTimers();
  const print = jest.fn();
  const write = jest.fn();
  const openSpy = jest.spyOn(window, 'open').mockReturnValue({
    document: { open: jest.fn(), write, close: jest.fn() },
    focus: jest.fn(),
    print,
  });

  try {
    const { result } = renderHook(() => useDocumentGeneration({
      guardian: { id: 'guardian' },
      enrollment: { id: 'enrollment', year: 2026, meta: {} },
      students: [],
      year: 2026,
      economic: {},
      studentEconomicMap: {},
      availableYearCourses: [],
      prioritario: false,
      paymentMethod: {},
      descuentoInfo: {},
      debtInfo: { total: 0, items: [] },
      setEnrollment: jest.fn(),
      setLoading: jest.fn(),
      setStep: jest.fn(),
      navigate: jest.fn(),
    }));

    act(() => {
      result.current.setPreviewHtml('<html>AMBOS</html>');
      result.current.setPreviewParts({
        contractHtml: '<html>CONTRATO</html>',
        pagareHtml: '<html>PAGARE</html>',
        descuentoHtml: null,
        excluded: {},
        selected: 'contract',
      });
    });

    await act(async () => result.current.handlePrint('contract'));
    expect(write.mock.calls.map(call => call[0]).join('')).toContain('CONTRATO');
    expect(write.mock.calls.map(call => call[0]).join('')).not.toContain('PAGARE');

    write.mockClear();
    await act(async () => result.current.handlePrint('pagare'));
    expect(write.mock.calls.map(call => call[0]).join('')).toContain('PAGARE');
    expect(write.mock.calls.map(call => call[0]).join('')).not.toContain('CONTRATO');

    write.mockClear();
    await act(async () => result.current.handlePrint('all'));
    const both = write.mock.calls.map(call => call[0]).join('');
    expect(both).toContain('CONTRATO');
    expect(both).toContain('PAGARE');
  } finally {
    openSpy.mockRestore();
    jest.useRealTimers();
  }
});

test('handlePrint incluye el anexo prioritario cuando el alumno es prioritario', async () => {
  jest.useFakeTimers();
  const print = jest.fn();
  const write = jest.fn();
  const openSpy = jest.spyOn(window, 'open').mockReturnValue({
    document: { open: jest.fn(), write, close: jest.fn() },
    focus: jest.fn(),
    print,
  });

  try {
    const { result } = renderHook(() => useDocumentGeneration({
      guardian: { id: 'guardian' },
      enrollment: { id: 'enrollment', year: 2026, meta: {} },
      students: [],
      year: 2026,
      economic: {},
      studentEconomicMap: {},
      availableYearCourses: [],
      prioritario: true,
      paymentMethod: {},
      descuentoInfo: {},
      debtInfo: { total: 0, items: [] },
      setEnrollment: jest.fn(),
      setLoading: jest.fn(),
      setStep: jest.fn(),
      navigate: jest.fn(),
    }));

    act(() => {
      result.current.setPreviewHtml('<html>CONTRATO</html>');
      result.current.setPreviewParts({
        contractHtml: '<html>CONTRATO</html>',
        pagareHtml: null,
        descuentoHtml: null,
        prioritarioHtml: '<html>ANEXO_PRIORITARIO</html>',
        excluded: {},
        selected: 'contract',
      });
    });

    await act(async () => result.current.handlePrint('prioritario'));
    const prioritario = write.mock.calls.map(call => call[0]).join('');
    expect(prioritario).toContain('ANEXO_PRIORITARIO');
    expect(prioritario).not.toContain('CONTRATO');

    write.mockClear();
    await act(async () => result.current.handlePrint('all'));
    const prioritarioBundle = write.mock.calls.map(call => call[0]).join('');
    expect(prioritarioBundle).toContain('CONTRATO');
    expect(prioritarioBundle).toContain('ANEXO_PRIORITARIO');
  } finally {
    openSpy.mockRestore();
    jest.useRealTimers();
  }
});

test('familia mixta: el bundle incluye el pagaré del hermano y el anexo prioritario', async () => {
  jest.useFakeTimers();
  const print = jest.fn();
  const write = jest.fn();
  const openSpy = jest.spyOn(window, 'open').mockReturnValue({
    document: { open: jest.fn(), write, close: jest.fn() },
    focus: jest.fn(),
    print,
  });

  try {
    const { result } = renderHook(() => useDocumentGeneration({
      guardian: { id: 'guardian' },
      enrollment: { id: 'enrollment', year: 2027, meta: {} },
      students: [],
      year: 2027,
      economic: {},
      studentEconomicMap: {},
      availableYearCourses: [],
      prioritario: true,
      allPrioritario: false,
      paymentMethod: {},
      descuentoInfo: {},
      debtInfo: { total: 0, items: [] },
      setEnrollment: jest.fn(),
      setLoading: jest.fn(),
      setStep: jest.fn(),
      navigate: jest.fn(),
    }));

    act(() => {
      result.current.setPreviewHtml('<html>CONTRATO</html>');
      result.current.setPreviewParts({
        contractHtml: '<html>CONTRATO</html>',
        pagareHtml: '<html>PAGARE</html>',
        descuentoHtml: null,
        prioritarioHtml: '<html>ANEXO_PRIORITARIO</html>',
        excluded: {},
        selected: 'contract',
      });
    });

    await act(async () => result.current.handlePrint('all'));
    const bundle = write.mock.calls.map(call => call[0]).join('');
    expect(bundle).toContain('CONTRATO');
    expect(bundle).toContain('PAGARE');
    expect(bundle).toContain('ANEXO_PRIORITARIO');
  } finally {
    openSpy.mockRestore();
    jest.useRealTimers();
  }
});

test('un alumno prioritario queda sin cuotas y el hermano mantiene su plan', async () => {
  const { result } = renderHook(() => useDocumentGeneration({
    guardian: { id: 'guardian' },
    enrollment: { id: 'enrollment', year: 2027, meta: {} },
    students: [
      { id: 'prioritario', whole_name: 'ALUMNO PRIORITARIO' },
      { id: 'paga', whole_name: 'ALUMNO QUE PAGA' },
    ],
    year: 2027,
    economic: { colegiatura_anual: 1000000, cantidad_cuotas: 10, dia_vencimiento: 5 },
    studentEconomicMap: {
      prioritario: { prioritario: true, colegiatura_anual: 1000000, cantidad_cuotas: 10 },
      paga: { colegiatura_anual: 1000000, cantidad_cuotas: 10 },
    },
    prioritario: true,
    paymentMethod: { transferencia: true },
    aggregatedEconomicTotals: { cantidadCuotas: 10, diaVencimiento: 5 },
    debtInfo: { total: 0, items: [] },
    assistedMode: true,
    availableYearCourses: [],
    setEnrollment: jest.fn(),
    setLoading: jest.fn(),
    setStep: jest.fn(),
    navigate: jest.fn(),
  }));

  await act(async () => result.current.handleFinalizePreview());

  const plans = approveEnrollmentPaymentPlans.mock.calls[0]?.[1];
  expect(plans.prioritario).toMatchObject({ n_cuotas: 0, monto_total: 0 });
  expect(plans.paga.n_cuotas).toBe(10);
  expect(plans.paga.monto_total).toBe(1000000);
});

test('familia mixta: contrato prioritario aparte y pagaré solo para el alumno que paga', async () => {
  createPrestacionDocument.mockClear();
  buildPrestacionPayload.mockClear();

  const { result } = renderHook(() => useDocumentGeneration({
    guardian: { id: 'guardian', first_name: 'Flavia', email: 'flavia@example.test' },
    enrollment: { id: 'enrollment', year: 2027, meta: {} },
    students: [
      { id: 'exento', whole_name: 'ALUMNO PRIORITARIO' },
      { id: 'paga', whole_name: 'ALUMNO QUE PAGA' },
    ],
    year: 2027,
    economic: { colegiatura_anual: 1000000, cantidad_cuotas: 10, dia_vencimiento: 5 },
    studentEconomicMap: {
      exento: { prioritario: true, colegiatura_anual: '', cantidad_cuotas: '10' },
      paga: { colegiatura_anual: '1000000', cantidad_cuotas: '10', monto_cuota: '100000' },
    },
    prioritario: true,
    allPrioritario: false,
    paymentMethod: { cheques: false, transferencia: false, efectivo: false, tarjeta: false, pagare: true },
    descuentoPlanilla: false,
    descuentoInfo: {},
    cheques: [],
    availableYearCourses: [],
    aggregatedEconomicTotals: { totalMatricula: 0, totalColegiatura: 1000000, totalDescuento: 0, totalNeto: 1000000, cantidadCuotas: 10, diaVencimiento: 5 },
    debtInfo: { total: 0, items: [] },
    setEnrollment: jest.fn(),
    setLoading: jest.fn(),
    setStep: jest.fn(),
    navigate: jest.fn(),
  }));

  await act(async () => { await result.current.handleGeneratePagare(); });

  const parts = result.current.previewParts;
  expect(parts.contractPrioritarioHtml).toBe('<html>contract[exento]</html>');
  expect(parts.prioritarioHtml).toBe('<html>prioritario[exento]</html>');
  expect(parts.contractHtml).toBe('<html>contract[paga]</html>');
  expect(parts.pagareHtml).toBe('<html>pagare[paga]</html>');

  // Cada contrato se arma solo con su grupo de alumnos.
  const callOpts = buildPrestacionPayload.mock.calls.map(([opts]) => opts);
  expect(callOpts.map((opts) => opts.students.map((s) => s.id).join(','))).toEqual(['paga', 'exento']);
  expect(callOpts[0].paymentMethod.pagare).toBe(true);
  expect(callOpts[1].paymentMethod).toBeUndefined();
  expect(callOpts[1].economic).toEqual({});

  // Se guardan los dos contratos: PRESTACION (con el pagaré del que paga) y PRESTACION_PRIORITARIO.
  expect(createPrestacionDocument).toHaveBeenCalledTimes(2);
  expect(createPrestacionDocument).toHaveBeenCalledWith(expect.objectContaining({ finalContent: '<html>CONTRATO[paga]+ANEXO:pagare</html>' }));
  expect(createPrestacionDocument).toHaveBeenCalledWith(expect.objectContaining({ type: 'PRESTACION_PRIORITARIO', finalContent: '<html>contract[exento]</html>' }));

  jest.useFakeTimers();
  const print = jest.fn();
  const write = jest.fn();
  const openSpy = jest.spyOn(window, 'open').mockReturnValue({ document: { open: jest.fn(), write, close: jest.fn() }, focus: jest.fn(), print });
  try {
    await act(async () => result.current.handlePrint('contractPrioritario'));
    const soloExento = write.mock.calls.map((call) => call[0]).join('');
    expect(soloExento).toContain('contract[exento]');
    expect(soloExento).not.toContain('paga');

    write.mockClear();
    await act(async () => result.current.handlePrint('all'));
    const todo = write.mock.calls.map((call) => call[0]).join('');
    expect(todo.indexOf('contract[exento]')).toBeLessThan(todo.indexOf('prioritario[exento]'));
    expect(todo.indexOf('prioritario[exento]')).toBeLessThan(todo.indexOf('contract[paga]'));
    expect(todo.indexOf('contract[paga]')).toBeLessThan(todo.indexOf('pagare[paga]'));
  } finally {
    openSpy.mockRestore();
    jest.useRealTimers();
  }
});