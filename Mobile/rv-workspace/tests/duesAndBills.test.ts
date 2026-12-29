import { createDuesApi, dueDraft, dueFields, dueNeedsCheck, dueParams, dueProblem, markPaidDraft, markPaidFields, markPaidProblem, type Due } from '../src/api/dues';
import { billDraft, billDue, billFields, billParams, billProblem, createSupplierBillsApi, payBillFields, payBillProblem, type SupplierBill } from '../src/api/supplierBills';
import { looksLikeCardNumber } from '../src/lib/cardNumber';

const due = (over: Partial<Due> = {}): Due => ({
  id: 's1', number: 'SD-1', name: 'Railway', purpose: 'Hosting', team: 'developer', teamLabel: 'Developer', kind: 'monthly', kindLabel: 'Monthly', amount: 20, variableAmount: false, currency: 'USD', approxInr: 1760,
  dueDate: '2026-12-31', dueInDays: 2, overdue: false, payment: { method: 'card', methodLabel: 'Card', cardLast4: '4007', autoDebit: false }, billingUrl: '', notes: '<p>Hi</p>', files: [], status: 'verified', statusLabel: 'Verified',
  rejectReason: '', verifiedByName: '', verifiedAt: null, addedByName: '', archived: false, rev: 4, createdAt: '', current: null, can: { edit: true, delete: true, verify: false, reject: false, markPaid: true }, ...over,
});
const obj = (f: [string, string][]) => Object.fromEntries(f);
const FILE = [{ uri: 'x', mimeType: 'image/jpeg' }] as never;
const NO_TEAMS = { teams: [], team: 'developer' };

describe('subscriptions: the fields RV web sends', () => {
  test('an add sends every field; an edit only what changed, with its version', () => {
    const d = { ...dueDraft(), name: ' Railway ', purpose: 'Hosting', amount: '1,20', dueDate: '2026-12-31', cardLast4: '4007' };
    expect(obj(dueFields(d, undefined, []))).toEqual({
      name: 'Railway', purpose: 'Hosting', kind: 'monthly', variableAmount: 'false', amount: '120', currency: 'USD', dueDate: '2026-12-31',
      payment: '{"method":"card","cardLast4":"4007","autoDebit":false}', billingUrl: '', notes: '',
    });
    expect(obj(dueFields({ ...dueDraft(due()), amount: '25' }, due(), ['f']))).toEqual({ rev: '4', amount: '25', removeFileIds: '["f"]' });
  });
  test('money changes on a verified item go back for a check; a new name does not', () => {
    expect(dueNeedsCheck(due(), { ...dueDraft(due()), amount: '25' })).toBe(true);
    expect(dueNeedsCheck(due(), { ...dueDraft(due()), name: 'X' })).toBe(false);
  });
  test('refused before sending: a card number anywhere, a bad link, no due date', () => {
    const d = dueDraft(due());
    expect(dueProblem(d, due(), NO_TEAMS)).toBe('');
    expect(dueProblem({ ...d, notes: '4111 1111 1111 1111' }, due(), NO_TEAMS)).toMatch(/full card number/);
    expect(dueProblem({ ...d, billingUrl: 'http://x' }, due(), NO_TEAMS)).toMatch(/https/);
    expect(dueProblem({ ...d, dueDate: '' }, due(), NO_TEAMS)).toMatch(/due date/);
    expect(looksLikeCardNumber('UTR 412345678901')).toBe(false);
  });
  test('filters go as RV web sends them', () => {
    expect(dueParams('week', ' a ')).toEqual({ due: 'week', team: '', q: 'a' });
    expect(dueParams('pending', '', 'sales')).toEqual({ status: 'pending', team: 'sales', q: '' });
  });
});

describe('mark paid', () => {
  test('a foreign bill already paid: version, how, when and the rupees; the plan amount is the server’s', () => {
    const d = { ...markPaidDraft(due(), '2026-12-29'), rupees: '1,790', reference: ' R1 ' };
    expect(obj(markPaidFields(due(), d))).toEqual({ rev: '4', alreadyPaid: 'true', paidVia: 'card', paidOn: '2026-12-29', reference: 'R1', rupees: '1790' });
    expect(markPaidProblem(due(), { ...d, rupees: '' })).toMatch(/rupees charged/);
  });
  test('a different amount needs and sends its reason', () => {
    const s = due({ currency: 'INR' });
    const d = { ...markPaidDraft(s, '2026-12-29'), amount: '25' };
    expect(markPaidProblem(s, d)).toMatch(/Say why/);
    expect(obj(markPaidFields(s, { ...d, reason: 'late fee' }))).toMatchObject({ amount: '25', amountReason: 'late fee' });
  });
  test('usage-based: the real amount and its invoice; not paid yet sends no payment details', () => {
    const s = due({ variableAmount: true });
    const d = { ...markPaidDraft(s, '2026-12-29'), alreadyPaid: false, amount: '112' };
    expect(markPaidProblem(s, d)).toMatch(/invoice/);
    expect(markPaidProblem(s, { ...d, files: FILE })).toBe('');
    expect(obj(markPaidFields(s, d))).toEqual({ rev: '4', alreadyPaid: 'false', amount: '112' });
  });
});

const bill = (over: Partial<SupplierBill> = {}): SupplierBill => ({
  id: 'b1', number: 'SB-1', supplier: { id: 'sup', name: 'Om' }, billNumber: '44', billDate: '', dueDate: '2026-12-31', dueInDays: 2, amount: 12000, paid: 0, waiting: 0, owed: 12000, leftToAsk: 10000,
  state: 'unpaid', stateLabel: 'Not paid', overdue: false, description: 'mats', order: null, files: [], payments: [], createdByName: '', createdAt: '', rev: 2, can: { pay: true, edit: true, cancel: true }, ...over,
});

describe('bills we owe', () => {
  test('add: the supplier and the form’s id; edit: the version and the reason', () => {
    expect(obj(billFields({ ...billDraft(), supplier: { id: 'sup', name: 'Om' }, amount: '1,200' }, undefined, 'cid-1'))).toEqual({
      billNumber: '', billDate: '', dueDate: '', amount: '1200', description: '', orderId: '', supplierId: 'sup', clientId: 'cid-1',
    });
    expect(obj(billFields({ ...billDraft(bill()), reason: ' typo ' }, bill(), 'cid-1'))).toEqual({
      billNumber: '44', billDate: '', dueDate: '2026-12-31', amount: '12000', description: 'mats', orderId: '', rev: '2', reason: 'typo',
    });
    expect(billProblem(billDraft())).toMatch(/supplier/);
    expect(billProblem({ ...billDraft(bill()), amount: 'abc' })).toMatch(/rupees/);
    expect(billProblem({ ...billDraft(bill()), amount: '' })).toBe('');
  });
  test('pay: the bill, the amount, the credit tick only, and the form’s id; never more than is left', () => {
    expect(payBillFields('b1', { amount: '5,000', description: '', useCredit: true }, 'cid')).toEqual([['supplierBillId', 'b1'], ['amount', '5000'], ['useCredit', 'true'], ['clientId', 'cid']]);
    expect(payBillProblem(bill(), '10000.01')).toMatch(/Only ₹10,000 is left/);
    expect(payBillProblem(bill(), '10000')).toBe('');
  });
  test('filters and due words', () => {
    expect(billParams('overdue', 'x')).toEqual({ show: '', due: 'overdue', supplier: 'x' });
    expect(billParams('paid', '')).toEqual({ show: 'paid', due: '', supplier: '' });
    expect(billDue(bill({ dueInDays: -1 }))).toBe('1 day overdue');
    expect(billDue(bill({ state: 'paid' }))).toBe('');
  });
});

test('the endpoints', async () => {
  const calls: string[] = [];
  const http = {
    get: async (p: string) => { calls.push(`GET ${p}`); return { bills: [], items: [] }; },
    post: async (p: string, b: unknown) => { calls.push(`POST ${p} ${JSON.stringify(b)}`); return {}; },
    upload: async (p: string, f: FormData, m = 'POST') => { calls.push(`${m} ${p} ${[...f.keys()].join(',')}`); return { request: {}, bill: {}, item: {} }; },
  };
  const dues = createDuesApi({ http: http as never, isWeb: false });
  const bills = createSupplierBillsApi({ http: http as never, isWeb: false });
  await dues.list({ due: 'week', q: '' }, 'c1');
  await dues.markPaid('s1', [['rev', '4']], []);
  await dues.act({ id: 's1', rev: 4 }, 'verify', '');
  await dues.act({ id: 's1', rev: 4 }, 'reject', ' no ');
  await bills.list('owed', '', null);
  await bills.setAmount({ id: 'b1', rev: 2 }, '1,000');
  await bills.pay([['supplierBillId', 'b1']], []);
  expect(calls).toEqual([
    'GET /subscription-dues?due=week&cursor=c1', 'POST /subscription-dues/s1/mark-paid rev', 'POST /subscription-dues/s1/verify {"rev":4}', 'POST /subscription-dues/s1/reject {"rev":4,"reason":"no"}',
    'GET /supplier-bills', 'PUT /supplier-bills/b1 amount,rev', 'POST /payment-requests/supplier supplierBillId',
  ]);
});
