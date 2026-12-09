jest.mock('../email', () => ({ sendEmailViaFunction: jest.fn().mockResolvedValue({ status: 'sent' }) }));

import { sendEmailViaFunction } from '../email';
import { sendGuardianCompletionEmail } from '../guardianNotifications';

beforeEach(() => jest.clearAllMocks());

test('escapes guardian and student data in the confirmation email', async () => {
  await sendGuardianCompletionEmail({
    guardian: { email: 'guardian@example.test', first_name: '<img src=x>' },
    students: [{ whole_name: '<script>bad()</script>', curso_label: 'A & B' }],
    year: '<2026>',
    portalUrl: 'https://example.test/matricula?x=1&y=2',
  });

  const { html, to } = sendEmailViaFunction.mock.calls[0][0];
  expect(to).toBe('guardian@example.test');
  expect(html).toContain('&lt;img src=x&gt;');
  expect(html).toContain('&lt;script&gt;bad()&lt;/script&gt;');
  expect(html).toContain('A &amp; B');
  expect(html).toContain('&lt;2026&gt;');
  expect(html).toContain('href="https://example.test/matricula?x=1&amp;y=2"');
  expect(html).not.toContain('<script>');
});

test('rejects unsafe portal links without sending an email', async () => {
  await expect(sendGuardianCompletionEmail({
    guardian: { email: 'guardian@example.test' },
    students: [],
    portalUrl: 'javascript:alert(1)',
  })).rejects.toThrow('La URL del portal debe usar HTTP o HTTPS.');
  expect(sendEmailViaFunction).not.toHaveBeenCalled();
});
