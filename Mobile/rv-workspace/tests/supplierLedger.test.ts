import { createSupplierLedgerApi, entryEditBody, entryEditDraft, entryEditProblem, entryFields, entryProblem, refundFields, refundProblem, type EntryDraft, type LedgerEntry, type RefundDraft } from '../src/api/supplierLedger';

const obj = (f: [string, string][]) => Object.fromEntries(f);
const e = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: 'e1', kind: 'repaid', kindLabel: 'Refund received', status: 'pending', statusLabel: 'Waiting', supplier: { id: 's', name: 'Om' }, currency: 'INR', amount: 500, signedAmount: -500, amountText: '₹500', order: null, paymentRequest: null,
  date: '2026-12-20', reference: 'U1', note: 'n', createdByName: '', createdAt: '', decidedByName: '', decisionNote: '', rev: 2, correctionOf: null, correctedAmount: null, correctedAmountText: '', correctionPending: false, edits: [],
  can: { approve: false, decline: false, cancel: false, edit: true }, ...over,
});
const add: EntryDraft = { type: 'credit_given', currency: 'INR', amount: '1,500', date: '2026-12-29', reason: 'CN-112', reference: '', paymentNumber: '', order: null, products: [], proof: [] };
const refund: RefundDraft = { amount: '1,000', date: '2026-12-29', method: 'upi', reference: 'U9', note: '', proof: [] };

describe('supplier credit: the fields RV web sends', () => {
  test('add an entry, with its order and products by id, and the form’s key', () => {
    expect(obj(entryFields(add, 'k'))).toEqual({ type: 'credit_given', currency: 'INR', amount: '1500', date: '2026-12-29', reason: 'CN-112', reference: '', paymentNumber: '', formKey: 'k' });
    expect(obj(entryFields({ ...add, order: { id: 'o1', number: '#1' }, products: [{ id: 'p1', name: 'Mat', sku: '' }] }, 'k'))).toMatchObject({ orderId: 'o1', productIds: '["p1"]' });
    expect(entryProblem(add)).toBe('');
    expect(entryProblem({ ...add, reason: ' ' })).toMatch(/why/);
    expect(entryProblem({ ...add, amount: '0' })).toMatch(/amount/);
    expect(entryProblem({ ...add, currency: 'RS' })).toMatch(/currency/);
  });
  test('edit while waiting: in place, with the version; the amount only when changed', () => {
    const d = { ...entryEditDraft(e()), reason: 'typo' };
    expect(entryEditBody(e(), d, 'k')).toEqual({ reason: 'typo', rev: 2, formKey: 'k', note: 'n', reference: 'U1', currency: 'INR', date: '2026-12-20' });
    expect(entryEditBody(e(), { ...d, amount: '600' }, 'k')).toMatchObject({ amount: 600 });
    expect(entryEditProblem(e(), { ...d, amount: '0' })).toMatch(/amount/);
    expect(entryEditProblem(e(), { ...d, reason: '' })).toMatch(/why/);
  });
  test('edit once approved: no date or currency; compared with the corrected amount; 0 cancels it out', () => {
    const a = e({ status: 'approved', correctedAmount: 450 });
    const d = { ...entryEditDraft(a), reason: 'x' };
    expect(d.amount).toBe('450');
    expect(entryEditBody(a, d, 'k')).toEqual({ reason: 'x', rev: 2, formKey: 'k', note: 'n', reference: 'U1' });
    expect(entryEditProblem(a, { ...d, amount: '0' })).toBe('');
    expect(entryEditBody(a, { ...d, amount: '0' }, 'k').amount).toBe(0);
  });
  test('supplier refunded: never more than is left; a reference unless cash', () => {
    expect(obj(refundFields('pr1', refund, 'tok', 'k'))).toEqual({ paymentRequestId: 'pr1', amount: '1000', date: '2026-12-29', method: 'upi', reference: 'U9', note: '', formKey: 'k', slipRead: 'tok' });
    expect(refundProblem(refund, 1000, 'idle')).toBe('');
    expect(refundProblem(refund, 999, 'idle')).toMatch(/Only 999/);
    expect(refundProblem({ ...refund, reference: '' }, 1000, 'idle')).toMatch(/UTR/);
    expect(refundProblem({ ...refund, reference: '', method: 'cash' }, 1000, 'idle')).toBe('');
    expect(refundProblem({ ...refund, proof: [{ uri: 'x' }] as never }, 1000, 'reading')).toMatch(/still being read/);
  });
});

test('the endpoints, with the version on every decision', async () => {
  const calls: string[] = [];
  const http = {
    get: async (p: string) => { calls.push(`GET ${p}`); return {}; },
    post: async (p: string, b: unknown) => { calls.push(`POST ${p} ${JSON.stringify(b)}`); return {}; },
    upload: async (p: string, f: FormData) => { calls.push(`UPLOAD ${p} ${f.get('formKey')}`); return {}; },
  } as never;
  const api = createSupplierLedgerApi({ http, isWeb: false });
  await api.supplier('s', 'a1');
  await api.add('s', [['formKey', 'k']], []);
  await api.writeOff('s', { currency: 'INR', amount: 5, note: 'n', formKey: 'k' });
  await api.decide({ id: 'e1', rev: 2 }, 'approve', '');
  await api.claim({ paymentRequestId: 'p', amount: 5, note: '' });
  await api.refunded([['formKey', 'k2']], []);
  expect(calls).toEqual([
    'GET /suppliers/s/credit?after=a1', 'UPLOAD /suppliers/s/credit/entries k', 'POST /suppliers/s/credit/write-offs {"currency":"INR","amount":5,"note":"n","formKey":"k"}',
    'POST /suppliers/credit/e1/approve {"note":"","rev":2}', 'POST /suppliers/credit/claims {"paymentRequestId":"p","amount":5,"note":""}', 'UPLOAD /suppliers/credit/order-refunds k2',
  ]);
});
