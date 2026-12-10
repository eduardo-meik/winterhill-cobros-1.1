jest.mock('../pdfGenerator', () => ({}));

import { buildReceiptEmailHtml } from '../receiptGenerator';

describe('buildReceiptEmailHtml', () => {
  it('escapes user-supplied values while preserving receipt content', () => {
    const html = buildReceiptEmailHtml({
      feeId: 'fee-1',
      studentName: '<img src=x onerror=alert(1)>',
      courseName: '1° A & B',
      amount: 100,
      paymentDate: '2026-03-01',
      paymentMethod: 'TRANSFERENCIA',
      notes: '"<script>alert(1)</script>"',
    });

    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('1° A &amp; B');
    expect(html).toContain('&quot;&lt;script&gt;alert(1)&lt;/script&gt;&quot;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Comprobante de Pago');
  });
});
