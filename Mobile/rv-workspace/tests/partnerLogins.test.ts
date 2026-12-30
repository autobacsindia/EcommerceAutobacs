import { createPartnersApi, documentFileName, partnerPaths } from '../src/api/partners';
import { createMockPartnersApi } from '../src/api/partnersMock';
import { fillLogin, loginBody, loginMessage, loginProblem } from '../src/lib/partners';
import type { Http } from '../src/api/http';

const typed = { companyName: ' Demo Parts ', contactName: 'Asha', email: ' asha@example.test ', phone: '98000 00301', city: '' };

describe('making a supplier login', () => {
  test('sends RV web’s body; the supplier only when linking', async () => {
    const calls: unknown[] = [];
    const http = { post: async (path: string, body: unknown) => { calls.push([path, body]); return {}; } } as unknown as Http;
    const api = createPartnersApi(http);
    await api.createLogin(loginBody('link', 's1', typed));
    await api.createLogin(loginBody('new', 's1', typed));
    await api.resetLogin('a/1');
    const base = { companyName: 'Demo Parts', contactName: 'Asha', email: 'asha@example.test', phone: '98000 00301', city: '' };
    expect(calls).toEqual([
      ['/procurement/partners/accounts', { mode: 'link', supplierId: 's1', ...base }],
      ['/procurement/partners/accounts', { mode: 'new', ...base }],
      ['/procurement/partners/accounts/a%2F1/reset-password', {}],
    ]);
  });

  test('says what is missing before it can be sent', () => {
    expect(loginProblem('link', null, typed)).toBe('Choose the supplier.');
    expect(loginProblem('new', null, typed)).toBe('');
    expect(loginProblem('new', null, { ...typed, email: 'asha' })).toMatch(/valid email/);
    expect(loginProblem('new', null, { ...typed, phone: '98000' })).toMatch(/10-digit/);
    expect(loginProblem('new', null, { ...typed, companyName: 'D' })).toMatch(/company/);
  });

  test('choosing a supplier fills only the empty boxes', () => {
    expect(fillLogin({ ...typed, phone: '' }, { name: 'Other', phone: '9800000302' })).toEqual({ ...typed, phone: '9800000302' });
  });

  test('a second login for the same email is refused; the message carries what the server gave', async () => {
    const api = createMockPartnersApi();
    const made = await api.createLogin(loginBody('new', null, typed));
    expect(loginMessage(made)).toContain(`Email: ${made.credentials.email}`);
    await expect(api.createLogin(loginBody('new', null, typed))).rejects.toMatchObject({ status: 409 });
    await expect(api.resetLogin('nobody')).rejects.toMatchObject({ status: 404 });
    expect((await api.account(made.account.id)).mustChangePassword).toBe(true);
  });
});

describe('papers and stock history', () => {
  test('a paper is downloaded with the app’s login, named by its type', async () => {
    const seen: unknown[] = [];
    const http = { authHeader: async () => ({ Authorization: 'x' }) } as unknown as Http;
    const api = createPartnersApi(http, { baseUrl: 'https://api.test/api/v1', download: async (...a) => { seen.push(a); return 'file://x'; } });
    await api.document('a1', 'gst-certificate', 'application/pdf');
    expect(seen).toEqual([['https://api.test/api/v1/procurement/partners/accounts/a1/documents/gst-certificate', { Authorization: 'x' }, 'gst-certificate.pdf']]);
    expect(documentFileName('cancelled-cheque', 'image/jpeg')).toBe('cancelled-cheque.jpg');
  });

  test('stock history pages by the server’s cursor', async () => {
    expect(partnerPaths.stockMoves('l1')).toBe('/procurement/partners/listings/l1/stock-moves');
    expect(partnerPaths.stockMoves('l1', 'c 2')).toBe('/procurement/partners/listings/l1/stock-moves?after=c%202');
    const api = createMockPartnersApi();
    const first = await api.stockMoves('pl1', null);
    const second = await api.stockMoves('pl1', first.nextCursor);
    expect(new Set([...first.items, ...second.items].map((m) => m.id)).size).toBe(12);
    expect(second.nextCursor).toBeNull();
  });
});
