import { createPayDeskApi, type PayDetail } from '../src/api/payDesk';
import type { ExpenseOptions } from '../src/api/teams';
import { changedMeanwhile, createMoneySender } from '../src/lib/moneySend';
import { editDraft, editFields, editProblem, editQuestion, linksBody, paidDraft, paidFields, paidMethods, paidProblem, type EditDraft } from '../src/lib/payEdit';
import { bankCodeProblem, isMasked, nextLast4, payeeDraft, payeePayload, payeeProblem } from '../src/lib/payee';

const TODAY = '2026-12-29';
const O: ExpenseOptions = {
  categories: [{ value: 'tools', label: 'Tools', noteRequired: true }, { value: 'rent', label: 'Rent' }, { value: 'reimbursement', label: 'Reimbursement' }, { value: 'custom', label: 'Custom' }],
  reimbursement: { types: [{ value: 'fuel', label: 'Fuel' }], fuelRatePerKm: 15, maxKm: 500, billRequiredAbove: 500, maxAgeDays: 45, lastPayee: null },
  custom: { modes: [{ value: 'upi', label: 'UPI' }], maxRows: 30, maxRoundOff: 0.99, gstRates: [18], labels: [] },
};
const rec = (over: Partial<PayDetail> = {}): PayDetail => ({
  id: 'p1', number: 'PR-0412', kind: 'expense', status: 'submitted', statusLabel: 'Waiting', requestedBy: 'Asha', amount: 1450, currency: 'INR', category: 'rent',
  description: '<p>Office <strong>rent</strong></p>', payee: { name: 'Om', method: 'upi', upiId: 'om@upi', phone: '98' }, files: [], history: [], createdAt: '2026-12-28T00:00:00Z', can: { edit: true }, rev: 3, ...over,
});
const draft = (r: PayDetail, over: Partial<EditDraft> = {}) => ({ ...editDraft(r, TODAY), reason: ' Wrong amount ', ...over });
const obj = (f: [string, string][]) => Object.fromEntries(f);

describe('edit a request: the fields RV web sends', () => {
  test('an expense: amount, currency, category, payee, reason, the version on screen and the form id', () => {
    const r = rec();
    expect(obj(editFields(r, draft(r, { amount: '1,800' }), O, 'key-1', false))).toEqual({
      description: '<p>Office <strong>rent</strong></p>', reason: 'Wrong amount', rev: '3', formKey: 'key-1', currency: 'INR', amount: '1800', category: 'rent',
      payee: JSON.stringify({ name: 'Om', method: 'upi', upiId: 'om@upi', phone: '98' }),
    });
  });
  test('details changed here go as typed; untouched formatted details go back as saved', () => {
    const r = rec();
    expect(obj(editFields(r, draft(r, { description: 'January rent' }), O, 'k', false)).description).toBe('January rent');
  });
  test('fuel sends km and never an amount', () => {
    const r = rec({ category: 'reimbursement', reimbursement: { type: 'fuel', on: '2026-12-20', km: 42, ratePerKm: 12, from: 'A', to: 'B' } });
    const d = draft(r);
    const f = obj(editFields(r, d, O, 'k', false));
    expect(JSON.parse(f.reimbursement)).toEqual({ type: 'fuel', on: '2026-12-20', km: '42', from: 'A', to: 'B' });
    expect(f).not.toHaveProperty('amount');
    expect(editQuestion(r, d, O)).toBe('Save PR-0412 as 42 km (about ₹504) to Om?');
  });
  test('with supplier credit the BILL is edited, in its own currency', () => {
    const r = rec({ kind: 'supplier', category: '', amount: 8800, bill: 12000, credit: { amount: 3200 } });
    const d = draft(r);
    expect(d.amount).toBe('12000');
    const f = obj(editFields(r, d, O, 'k', false));
    expect(f.amount).toBe('12000');
    expect(f).not.toHaveProperty('currency');
    expect(f).not.toHaveProperty('category');
    expect(editQuestion(r, d, O)).toBe('Save PR-0412 as a bill of ₹12,000 to Om?');
  });
  test('a foreign bill sends the bill, never rupees', () => {
    const r = rec({ kind: 'supplier', currency: 'THB', foreignAmount: 22950, amount: 0, rupeesPending: true });
    const f = obj(editFields(r, draft(r), O, 'k', false));
    expect(f).toMatchObject({ currency: 'THB', foreignAmount: '22950' });
    expect(f).not.toHaveProperty('amount');
  });
  test('a hidden account number is never sent back; a saved supplier goes by id only', () => {
    const bank = rec({ payee: { name: 'Om', method: 'bank', accountName: 'Om', accountNumber: 'XXXX5678', ifsc: 'HDFC0001234' } });
    expect(obj(editFields(bank, draft(bank), O, 'k', false))).not.toHaveProperty('payee');
    const f = obj(editFields(bank, draft(bank, { supplier: { id: 's1', name: 'Om Auto' } }), O, 'k', false));
    expect(f.supplierId).toBe('s1');
    expect(f).not.toHaveProperty('payee');
  });
  test('refused before sending: no reason, bad amount, missing details, two QR codes', () => {
    const r = rec();
    expect(editProblem(r, draft(r), O, TODAY)).toBe('');
    expect(editProblem(r, draft(r, { reason: '' }), O, TODAY)).toMatch(/why/);
    expect(editProblem(r, draft(r, { amount: '18.999' }), O, TODAY)).toMatch(/number/);
    expect(editProblem(r, draft(r, { category: 'tools', description: '' }), O, TODAY)).toMatch(/details/);
    const q = rec({ files: [{ id: 'f', kind: 'qr' }] });
    const qr = [{ uri: 'x', mimeType: 'image/jpeg' }] as never;
    expect(editProblem(q, draft(q, { qr }), O, TODAY)).toMatch(/old QR/);
    expect(editProblem(q, draft(q, { qr, removed: ['f'] }), O, TODAY)).toBe('');
  });
});

describe('correct a paid record', () => {
  const paid = rec({ status: 'paid', payment: { method: 'bank', reference: 'UTR1', transactionAt: '2026-12-27T10:00:00.000Z', paidAt: '2026-12-27T11:00:00.000Z' } });
  const now = Date.parse('2026-12-29T00:00:00Z');
  test('sends how, reference, time, reason and the form id, never the amount or payee', () => {
    const d = { ...paidDraft(paid), reference: ' UTR2 ', reason: 'typo', removed: ['x'] };
    expect(obj(paidFields(paid, d, 'tok', 'k1'))).toEqual({
      method: 'bank', reference: 'UTR2', transactionAt: '2026-12-27T10:00:00.000Z', reason: 'typo', formKey: 'k1', removeFileIds: '["x"]', slipRead: 'tok',
    });
  });
  test('only a foreign bill may correct its rupees', () => {
    const f = rec({ ...paid, currency: 'THB', foreignAmount: 100, amount: 245 });
    expect(obj(paidFields(f, { ...paidDraft(f), rupees: '250' }, '', 'k')).rupees).toBe('250');
    expect(obj(paidFields(f, paidDraft(f), '', 'k'))).not.toHaveProperty('rupees');
  });
  test('nothing changed, no reason, a future time, and a screenshot still being read are refused', () => {
    expect(paidProblem(paid, paidDraft(paid), 'idle', now)).toMatch(/Nothing to save/);
    const d = { ...paidDraft(paid), reference: 'UTR2' };
    expect(paidProblem(paid, d, 'idle', now)).toMatch(/why/);
    expect(paidProblem(paid, { ...d, transactionAt: '2027-01-01T00:00:00Z', reason: 'typo' }, 'idle', now)).toMatch(/future/);
    expect(paidProblem(paid, { ...d, reason: 'typo', add: [{ uri: 'x' }] as never }, 'reading', now)).toMatch(/still being read/);
    expect(paidProblem(paid, { ...d, reason: 'typo' }, 'idle', now)).toBe('');
  });
  test('Razorpay is not offered on a payment added by hand', () => {
    expect(paidMethods({ manual: null }).some((m) => m.value === 'razorpay')).toBe(true);
    expect(paidMethods({ manual: { addedByName: 'A', addedAt: '', paidFrom: '', paidBy: '', relatedPayment: null } }).some((m) => m.value === 'razorpay')).toBe(false);
  });
});

test('links: the task goes only when changed', () => {
  const r = { task: { id: 't', code: 'T-42', title: '' } };
  expect(linksBody(r, { project: ' PRJ-1 ', task: 'T-42', reference: '' })).toEqual({ project: 'PRJ-1', reference: '' });
  expect(linksBody(r, { project: '', task: '', reference: 'INV' })).toEqual({ project: '', reference: 'INV', task: '' });
});

describe('payee details', () => {
  test('bank: one code only, no spaces; phone kept', () => {
    const d = { ...payeeDraft(null, 'bank'), name: ' Om ', accountName: 'Om', accountNumber: '50 20', ifsc: 'hdfc0001234', phone: '9' };
    expect(payeePayload(d)).toEqual({ name: 'Om', method: 'bank', accountName: 'Om', accountNumber: '5020', ifsc: 'HDFC0001234', swift: '', bankName: '', phone: '9' });
  });
  test('checks: codes, a supplier needs details, an expense may leave them out', () => {
    expect(bankCodeProblem('ifsc', 'HDFC')).toMatch(/11 characters/);
    expect(bankCodeProblem('swift', 'KASITHBK')).toBe('');
    expect(payeeProblem(payeeDraft(null, 'bank'), { optional: true })).toBe('');
    expect(payeeProblem({ ...payeeDraft(null, 'bank'), name: 'Om' }, { optional: false })).toMatch(/account holder/);
    expect(payeeProblem({ ...payeeDraft(null, 'upi'), name: 'Om' }, { optional: false })).toMatch(/UPI/);
    expect(payeeProblem({ ...payeeDraft(null, 'upi'), name: 'Om' }, { optional: false, hasQr: true })).toBe('');
    expect(isMasked({ accountNumber: 'XXXXXX1234' })).toBe(true);
  });
  test('a pasted full card number is refused, not cut down', () => {
    expect(nextLast4('4111111111114821')).toHaveProperty('error');
    expect(nextLast4('4821')).toEqual({ value: '4821' });
  });
});

describe('one save at a time, the same id until it is saved', () => {
  test('a second tap while sending does nothing; a retry reuses the id; a save moves on', () => {
    let n = 0;
    const s = createMoneySender(() => `id-${++n}`);
    expect(s.start()).toBe(true);
    expect(s.start()).toBe(false);
    expect(s.going).toBe(true);
    s.end(false);
    expect(s.id).toBe('id-1');
    expect(s.start()).toBe(true);
    expect(s.id).toBe('id-1');
    s.end(true);
    expect(s.id).toBe('id-2');
  });
  test('only a 409 counts as changed meanwhile', () => {
    expect(changedMeanwhile({ status: 409 })).toBe(true);
    expect(changedMeanwhile({ status: 0 })).toBe(false);
    expect(changedMeanwhile(null)).toBe(false);
  });
});

test('the calls go to the panel’s own endpoints', async () => {
  const calls: string[] = [];
  const http = {
    post: async (p: string, b: unknown) => { calls.push(`POST ${p} ${JSON.stringify(b)}`); return { request: {} }; },
    upload: async (p: string, f: FormData, m = 'POST') => { calls.push(`${m} ${p} ${f.get('formKey')}`); return { request: {} }; },
  };
  const api = createPayDeskApi({ http: http as never, isWeb: false });
  await api.edit('a', [['formKey', 'k']], { bills: [], qr: [] });
  await api.editPaid('a', [['formKey', 'k']], []);
  await api.linkOrder('a', null);
  await api.setLinks('a', { project: '' });
  expect(calls).toEqual(['PUT /payment-requests/a k', 'PUT /payment-requests/a/payment k', 'POST /payment-requests/a/order {"orderId":null}', 'POST /payment-requests/a/links {"project":""}']);
});
