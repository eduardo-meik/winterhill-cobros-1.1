import { act, renderHook } from '@testing-library/react';
import { useDocumentGeneration } from './useDocumentGeneration';
import { sendEmailViaFunction } from '../../services/email';

jest.mock('../../services/matricula', () => ({
  ensureEnrollmentDocuments: jest.fn().mockResolvedValue(),
  finalizeEnrollmentConfirm: jest.fn().mockResolvedValue({ folio: '<folio>' }),
  syncEnrollmentStudentCourses: jest.fn().mockResolvedValue(),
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
