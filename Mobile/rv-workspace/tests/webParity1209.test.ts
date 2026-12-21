/**
 * The 2026-12-09 catch-up with RV web: admin "To pay" (#946), the admin paying a
 * bank-transfer return refund (RefundPayoutBox), messages sent to customers
 * (#925) and the sales playbook copy (#957).
 */
// Node's own modules (jest runs in Node; the app's tsconfig has no Node types).
declare const require: (m: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
declare const __dirname: string;
const { readFileSync } = require('fs') as { readFileSync: (p: string, enc: 'utf8') => string };
const { join } = require('path') as { join: (...p: string[]) => string };
import { TO_PAY_ACTION, toPayExtras, toPayPath, toPayTarget, type ToPayType } from '../src/api/payDesk';
import { createMoneyApi, payoutPaidBody, payoutPaidProblem } from '../src/api/money';
import { istToday, messagesPath, NO_MESSAGE_FILTERS } from '../src/api/customerMessages';
import * as playbook from '../src/lib/salesPlaybook';
import { PANEL_RULES } from '../src/lib/panelRules';
import { discountLines, playbookLinks } from '../src/lib/playbook';
import { accessFor } from '../src/lib/roles';
import { knownHelpHrefs } from '../src/lib/help';

describe('admin To pay', () => {
  test('each kind opens the app screen that already pays it; affiliate payouts stay on RV web', () => {
    expect(toPayTarget({ type: 'supplier', id: 'p1' })).toEqual({ pathname: '/payments/[id]', params: { id: 'p1' } });
    for (const t of ['expense', 'reimbursement', 'subscription'] as ToPayType[]) expect(toPayTarget({ type: t, id: 'x' })?.pathname).toBe('/payments/[id]');
    expect(toPayTarget({ type: 'refund_bank', id: 'rr2' })).toEqual({ pathname: '/return-refund/[id]', params: { id: 'rr2' } });
    expect(toPayTarget({ type: 'refund_order', id: 'o1' })).toEqual({ pathname: '/refunds' });
    expect(toPayTarget({ type: 'refund_extra', id: 'o1' })).toEqual({ pathname: '/extra-charges' });
    expect(toPayTarget({ type: 'affiliate', id: 'a1' })).toBeNull();
    expect(TO_PAY_ACTION.affiliate).toMatch(/RV web/);
  });
  test('the query: type and cursor only when set', () => {
    expect(toPayPath('', null)).toBe('/admin/to-pay');
    expect(toPayPath('refund_bank', 'abc=')).toBe('/admin/to-pay?type=refund_bank&cursor=abc%3D');
  });
  test('held, unpriced and failed are said apart, never added to the total', () => {
    const r = (n: number) => `₹${n}`;
    expect(toPayExtras({ count: 5, total: 100, onHold: 1, onHoldTotal: 400, failed: 2, unpriced: 1 }, r))
      .toBe('1 on hold (₹400, not counted) · 1 with no rupee amount yet · 2 failed');
    expect(toPayExtras({ count: 1, total: 100, onHold: 0, onHoldTotal: 0, failed: 0, unpriced: 0 }, r)).toBe('');
  });
});

describe('admin pays a bank-transfer return refund', () => {
  test('the body RV web sends: trimmed UTR, date only when picked, the version looked at', () => {
    expect(payoutPaidBody({ reference: ' UTR 4123 ', paidAt: '', via: 'upi', rev: 3 })).toEqual({ reference: 'UTR 4123', paidAt: undefined, via: 'upi', rev: 3 });
  });
  test('no UTR, no record (the server wants 4+ characters too)', () => {
    expect(payoutPaidProblem({ reference: ' 12 ' })).toMatch(/UTR/);
    expect(payoutPaidProblem({ reference: 'UTR1' })).toBe('');
  });
  test('endpoints: reveal, pay and send back', async () => {
    const calls: [string, string, unknown][] = [];
    const http = {
      get: jest.fn(), put: jest.fn(), patch: jest.fn(), del: jest.fn(), upload: jest.fn(),
      post: jest.fn(async (path: string, body: unknown) => { calls.push(['post', path, body]); return { bank: { accountNumber: '123456784821' } }; }),
    };
    const api = createMoneyApi({ http: http as never, isWeb: false });
    await expect(api.revealPayout('rr2')).resolves.toBe('123456784821');
    await api.payPayout('rr2', { reference: 'UTR9', paidAt: '2026-12-09', via: 'bank_transfer', rev: 2 });
    await api.rejectPayout('rr2', ' wrong IFSC ', 2);
    expect(calls.map((c) => c[1])).toEqual(['/staff/returns/rr2/payout/reveal', '/staff/returns/rr2/payout/pay', '/staff/returns/rr2/payout/reject']);
    expect(calls[1][2]).toEqual({ reference: 'UTR9', paidAt: '2026-12-09', via: 'bank_transfer', rev: 2 });
    expect(calls[2][2]).toEqual({ reason: 'wrong IFSC', rev: 2 });
  });
});

describe('messages sent to customers', () => {
  const NOW = new Date('2026-12-08T20:00:00.000Z'); // 9 Dec 01:30 in India
  test('the India day, not the UTC one', () => expect(istToday(NOW)).toBe('2026-12-09'));
  test('filters become the query RV web sends', () => {
    expect(messagesPath(NO_MESSAGE_FILTERS, null, NOW)).toBe('/customer-messages');
    expect(messagesPath({ channel: 'whatsapp', status: 'failed', q: ' ravi@x.com ', period: 'today' }, 'c1', NOW))
      .toBe('/customer-messages?channel=whatsapp&status=failed&q=ravi%40x.com&day=2026-12-09&cursor=c1');
    expect(messagesPath({ ...NO_MESSAGE_FILTERS, period: 'month' }, null, NOW)).toBe('/customer-messages?month=2026-12');
  });
});

describe('sales playbook copy matches RV web', () => {
  const web = readFileSync(join(__dirname, '../../../Front-end/web/src/lib/sales/salesPlaybook.ts'), 'utf8');
  const app = readFileSync(join(__dirname, '../src/lib/salesPlaybook.ts'), 'utf8');
  const body = (s: string) => s.slice(s.indexOf('/** "7–10 days'));
  test('the words are the same', () => expect(body(app)).toBe(body(web)));
  test('the panel limits are the same', () => {
    const rules = readFileSync(join(__dirname, '../../../Front-end/web/src/lib/sales/panelRules.ts'), 'utf8');
    const own = readFileSync(join(__dirname, '../src/lib/panelRules.ts'), 'utf8');
    const values = (s: string) => s.slice(s.indexOf('export const PANEL_RULES'));
    expect(values(own)).toBe(values(rules));
    expect(Object.values(PANEL_RULES).every((n) => n > 0)).toBe(true);
  });
  test('every step link has an app screen; a seller sees them, once each', () => {
    const links = playbook.PANEL_STEPS.flatMap((s) => s.links);
    expect(links.filter((l) => !knownHelpHrefs().includes(l.href))).toEqual([]);
    const seller = accessFor({ role: 'staff', staff: { team: 'sales', teamLabel: 'GTM', isHead: false, canSell: true } });
    for (const s of playbook.PANEL_STEPS) expect(playbookLinks(s.links, seller).length).toBeGreaterThan(0);
    // Website and Meta leads are one Leads screen in the app.
    expect(playbookLinks(playbook.PANEL_STEPS[0].links, seller).map((l) => l.label)).toEqual(['Sales inbox', 'Leads']);
    // Accounts has no sales screens, so no dead buttons.
    const accounts = accessFor({ role: 'staff', staff: { team: 'accounts', teamLabel: 'Accounts', isHead: false, canSell: false } });
    expect(playbookLinks(playbook.PANEL_STEPS[0].links, accounts)).toEqual([]);
  });
  test('the discount steps, and nothing from an older API', () => {
    expect(discountLines([{ maxPercent: 0, keep: 1 }, { maxPercent: 5, keep: 0.85 }, { maxPercent: null, keep: 0.5 }]))
      .toEqual(['No discount: 100% of the points', 'Up to 5% discount: 85% of the points', 'Above 5% discount: 50% of the points']);
    expect(discountLines(undefined)).toEqual([]);
  });
  test('the delivery and return numbers are still the storefront’s', () => {
    const delivery = readFileSync(join(__dirname, '../../../Front-end/web/src/lib/deliveryWindow.ts'), 'utf8');
    const consts = readFileSync(join(__dirname, '../../../Front-end/web/src/lib/constants.ts'), 'utf8');
    expect(delivery).toContain(`GENERAL_DELIVERY_DAYS = '${playbook.GENERAL_DELIVERY_DAYS}'`);
    expect(delivery).toContain(`HEAVY_DELIVERY_DAYS = '${playbook.HEAVY_DELIVERY_DAYS}'`);
    expect(consts).toContain(`RETURN_WINDOW_DAYS = ${playbook.RETURN_WINDOW_DAYS};`);
    expect(consts).toContain(`RETURN_WINDOW_DAYS_OURS = ${playbook.RETURN_WINDOW_DAYS_OURS};`);
  });
});
