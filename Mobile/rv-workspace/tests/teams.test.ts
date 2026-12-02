// Node built-ins, typed here (the app's tsconfig has no Node types).
declare const __dirname: string;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require('fs') as { readFileSync(path: string, enc: 'utf8'): string };
const join = (...parts: string[]) => parts.join('/');
import { createTeamsApi, expenseFields, teamPaths } from '../src/api/teams';
import { customPayload, emptyCustom, figures } from '../src/lib/customPayment';

jest.mock('react-native', () => ({ Alert: { alert: jest.fn() }, Linking: { openURL: jest.fn() } }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { openTeamChat, RV_CHATS_URL } = require('../src/lib/chatLink') as typeof import('../src/lib/chatLink');

describe('every-team request paths (the panel’s own endpoints)', () => {
  test('my delays + cursor', () => {
    expect(teamPaths.delays()).toBe('/staff/delays/me');
    expect(teamPaths.delays('c1')).toBe('/staff/delays/me?cursor=c1');
  });
  test('payments: "all" sends no status; cursor passes through', () => {
    expect(teamPaths.payments('open')).toBe('/payment-requests?status=open');
    expect(teamPaths.payments('all', 'x')).toBe('/payment-requests?cursor=x');
  });
  test('roav points + reviews', () => {
    expect(teamPaths.roavPoints('2026-11')).toBe('/incentives/me?month=2026-11');
    expect(teamPaths.roavOrders('2026-11', 'c')).toBe('/incentives/me/orders?month=2026-11&cursor=c');
    expect(teamPaths.reviews({ mine: true, status: 'all' })).toBe('/google-reviews/mine');
    expect(teamPaths.reviews({ mine: false, status: 'pending' })).toBe('/google-reviews?status=pending');
  });
});

describe('raise an expense: the same fields as RV web', () => {
  const base = { category: 'courier', description: '  DTDC  ', clientId: 'ws-1', payee: { name: ' Shop ', method: '' as const } };

  test('plain expense sends the typed amount and an empty payee method', () => {
    const f = Object.fromEntries(expenseFields({ ...base, amount: ' 1450 ' }));
    expect(f).toEqual({
      currency: 'INR', amount: '1450', description: 'DTDC', clientId: 'ws-1', category: 'courier',
      payee: JSON.stringify({ name: 'Shop', method: '' }),
    });
  });

  test('UPI payee carries id and phone; custom sends rows, never an amount', () => {
    const d = { ...emptyCustom(), mode: 'upi', label: 'Office repair', rows: [{ key: 'r', description: 'Tap', qty: '2', rate: '150', gstPct: '18', discount: '' }] };
    const custom = customPayload(d, figures(d));
    const f = Object.fromEntries(expenseFields({ ...base, category: 'custom', custom, payee: { name: 'A', method: 'upi', upiId: 'a@ok ', phone: '' } }));
    expect(f.amount).toBeUndefined();
    expect(JSON.parse(f.custom)).toMatchObject({ clientTotal: '354.00', label: 'Office repair' });
    expect(JSON.parse(f.payee)).toEqual({ name: 'A', method: 'upi', upiId: 'a@ok', phone: '' });
  });

  test('raiseExpense posts multipart to /payment-requests/expenses with each bill as "bill"', async () => {
    const appended: [string, unknown][] = [];
    const Orig = globalThis.FormData;
    globalThis.FormData = class { append(k: string, v: unknown) { appended.push([k, v]); } } as unknown as typeof FormData;
    const upload = jest.fn().mockResolvedValue({ request: { id: 'r1', number: 'PR-1' } });
    const api = createTeamsApi({ http: { upload } as never, isWeb: false });
    await expect(api.raiseExpense({ ...base, amount: '10', bills: [{ uri: 'file:///b.jpg', mimeType: 'image/jpeg' }] })).resolves.toEqual({ id: 'r1', number: 'PR-1' });
    globalThis.FormData = Orig;
    expect(upload.mock.calls[0][0]).toBe('/payment-requests/expenses');
    expect(appended.filter(([k]) => k === 'bill')).toHaveLength(1);
  });

  test('review decisions send the version the screen showed (a stale one is refused)', async () => {
    const post = jest.fn().mockResolvedValue({});
    const api = createTeamsApi({ http: { post } as never, isWeb: false });
    await api.verifyReview({ id: 'g1', version: 3 }, { stars: 5, points: 20 });
    await api.rejectReview({ id: 'g1', version: 3 }, '  blurry ');
    expect(post).toHaveBeenNthCalledWith(1, '/google-reviews/g1/verify', { stars: 5, points: 20, expectedVersion: 3 });
    expect(post).toHaveBeenNthCalledWith(2, '/google-reviews/g1/reject', { reason: 'blurry', expectedVersion: 3 });
  });
});

test('custom payment preview is the SAME code as RV web (the server refuses a total that differs)', () => {
  const app = readFileSync(join(__dirname, '../src/lib/customPayment.ts'), 'utf8').split('\n').slice(2).join('\n');
  const web = readFileSync(join(__dirname, '../../../Front-end/web/src/components/payments/customPayment.ts'), 'utf8');
  expect(app).toBe(web);
});

describe('team chat link-out', () => {
  test('opens RV Chats', async () => {
    const open = jest.fn().mockResolvedValue(undefined);
    await expect(openTeamChat(open)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith(RV_CHATS_URL);
  });
  test('not installed: says so instead of failing silently', async () => {
    const { Alert } = jest.requireMock('react-native') as { Alert: { alert: jest.Mock } };
    await expect(openTeamChat(jest.fn().mockRejectedValue(new Error('no app')))).resolves.toBe(false);
    expect(Alert.alert).toHaveBeenCalled();
  });
});
