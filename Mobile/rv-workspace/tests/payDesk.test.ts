import { actBody, amountText, billAmount, createPayDeskApi, fileLabel, kindLine, payByLine, payFields, payPaths, payProblem, type PayFile, type PayInput } from '../src/api/payDesk';

const NOW = Date.parse('2026-12-08T10:00:00.000Z');
const input = (over: Partial<PayInput> = {}): PayInput => ({
  method: 'bank', reference: ' UTR123 ', transactionAt: '2026-12-08T09:00:00.000Z', paidFrom: 'inr', rupees: '', sentAmount: '', accountLabel: '', note: '', proof: [], check: { kind: 'matched', amount: 1 }, slipToken: '', proofReason: '', ...over,
});
const RUPEE = { currency: 'INR', foreignAmount: null, rupeesPending: false, payVersion: 'v1' };
const THB = { currency: 'THB', foreignAmount: 22950, rupeesPending: true, payVersion: 'v2' };

describe('record a payment: the same fields as RV web, and never an amount for a rupee request', () => {
  test('a rupee request sends how, the reference, when and the figures the screen showed — no amount', () => {
    expect(Object.fromEntries(payFields(RUPEE, input({ rupees: '999', note: ' ok ' })))).toEqual({
      method: 'bank', reference: 'UTR123', transactionAt: '2026-12-08T09:00:00.000Z', note: 'ok', payVersion: 'v1',
    });
  });
  test('a foreign bill from the rupee account sends the bank debit', () => {
    expect(Object.fromEntries(payFields(THB, input({ rupees: ' 56227 ' })))).toMatchObject({ rupees: '56227', payVersion: 'v2' });
    expect(Object.fromEntries(payFields(THB, input({ rupees: '56227' })))).not.toHaveProperty('paidFrom');
  });
  test('a foreign bill from a foreign account sends what was sent and no rupees', () => {
    const f = Object.fromEntries(payFields(THB, input({ paidFrom: 'foreign', rupees: '5', sentAmount: '22,950', accountLabel: ' HR Thai ' })));
    expect(f).toMatchObject({ paidFrom: 'foreign', sentAmount: '22950', accountLabel: 'HR Thai' });
    expect(f).not.toHaveProperty('rupees');
  });
  test('refused before sending: no time, a future time, missing rupees on an unpriced foreign bill, a bad number', () => {
    expect(payProblem(RUPEE, input(), NOW)).toBe('');
    expect(payProblem(RUPEE, input({ transactionAt: '' }), NOW)).toMatch(/date and time/);
    expect(payProblem(RUPEE, input({ transactionAt: '2026-12-08T11:00:00.000Z' }), NOW)).toMatch(/future/);
    expect(payProblem(THB, input(), NOW)).toMatch(/rupees the bank debited/);
    expect(payProblem(THB, input({ rupees: '12.345' }), NOW)).toMatch(/number/);
    expect(payProblem(THB, input({ rupees: '56227.50' }), NOW)).toBe('');
    expect(payProblem(THB, input({ paidFrom: 'foreign' }), NOW)).toMatch(/THB amount sent/);
    expect(payProblem(THB, input({ paidFrom: 'foreign', sentAmount: '22,950' }), NOW)).toBe('');
  });
});

describe('approve / decline / hold bodies', () => {
  test('approve pins the version on screen and says so when the lower margin is accepted', () => {
    expect(actBody({ rev: 3 }, 'approve', '', true)).toEqual({ note: '', rev: 3, acceptBelowMargin: true });
    expect(actBody({ rev: 3 }, 'approve', '', false)).toEqual({ note: '', rev: 3 });
  });
  test('decline and hold send only the reason', () => {
    expect(actBody({ rev: 3 }, 'decline', ' wrong bill ', true)).toEqual({ note: 'wrong bill' });
    expect(actBody({ rev: 3 }, 'hold', 'funds Friday', false)).toEqual({ note: 'funds Friday' });
  });
});

describe('what the screen shows', () => {
  test('money: rupees, or the foreign bill while its rupees are unknown', () => {
    expect(amountText({ amount: 24500, currency: 'INR' })).toBe('₹24,500');
    expect(amountText({ amount: 0, currency: 'THB', foreignAmount: 22950, rupeesPending: true })).toBe('THB 22,950');
    expect(billAmount({ currency: 'INR', foreignAmount: null })).toBe('');
  });
  test('pay by: bank, UPI, card, not given', () => {
    expect(payByLine({ method: 'bank', accountName: 'Om Auto', accountNumber: '5020', ifsc: 'HDFC0001', bankName: 'HDFC' })).toBe('Bank · Om Auto, A/c 5020, IFSC HDFC0001 (HDFC)');
    expect(payByLine({ method: 'upi', upiId: 'a@upi' })).toBe('UPI · a@upi');
    expect(payByLine({ method: 'upi' })).toMatch(/QR/);
    expect(payByLine({ method: 'card', cardLabel: 'HDFC credit •••• 1234' })).toBe('Card · HDFC credit •••• 1234');
    expect(payByLine({ name: 'x', method: '' })).toMatch(/Not given yet/);
    expect(payByLine(null)).toMatch(/Not given yet/);
  });
  test('heading and file names', () => {
    expect(kindLine({ kind: 'supplier', partLabel: 'Advance' })).toBe('Supplier payment — Advance');
    expect(kindLine({ kind: 'expense', categoryLabel: 'Courier' })).toBe('Courier expense');
    expect(kindLine({ kind: 'expense', categoryLabel: 'Reimbursement – Fuel', reimbursement: { type: 'fuel' } })).toBe('Reimbursement – Fuel');
    const files: PayFile[] = [{ id: 'a', kind: 'bill' }, { id: 'b', kind: 'bill' }, { id: 'c', kind: 'proof' }];
    expect(fileLabel(files, files[1])).toBe('Bill / invoice 2');
    expect(fileLabel(files, files[2])).toBe('Payment screenshot');
  });
});

describe('the calls go to the panel’s own endpoints', () => {
  const calls: { how: string; path: string; body?: unknown }[] = [];
  const request = { id: 'p 1', number: 'PR-1' };
  const http = {
    get: async (path: string) => { calls.push({ how: 'get', path }); return { request }; },
    post: async (path: string, body: unknown) => { calls.push({ how: 'post', path, body }); return { request }; },
    upload: async (path: string, body: unknown) => { calls.push({ how: 'upload', path, body }); return { request }; },
  };
  const api = createPayDeskApi({ http: http as never, isWeb: false });
  beforeEach(() => { calls.length = 0; });

  test('open, approve, pay', async () => {
    await api.get('p 1');
    await api.act({ id: 'p 1', rev: 2 }, 'approve');
    await api.pay({ id: 'p 1', ...RUPEE }, input());
    expect(calls.map((c) => `${c.how} ${c.path}`)).toEqual([
      'get /payment-requests/p%201', 'post /payment-requests/p%201/approve', 'upload /payment-requests/p%201/pay',
    ]);
    expect(calls[1].body).toEqual({ note: '', rev: 2 });
  });
  test('file paths carry /api/v1 for the download helpers', () => {
    expect(payPaths.slip('a')).toBe('/api/v1/payment-requests/a/slip');
    expect(payPaths.file('a', 'f/1')).toBe('/api/v1/payment-requests/a/files/f%2F1');
  });
});
