/** Courier expense from the phone (lib/courierExpense.ts + api/ops.ts): the same rules and body as RV web's CourierExpenseForm. */
import type { Http } from '../src/api/http';
import { createOpsApi, opsPaths } from '../src/api/ops';
import { COURIER_TABS } from '../src/lib/couriers';
import {
  courierAmountText, courierDraft, courierExpenseFields, courierExpenseProblem, courierMissing, courierNameText, courierSavedText, needsReason, paidAlreadyLine,
  type CourierExpense, type CourierExpenseDraft,
} from '../src/lib/courierExpense';

const none = { bills: 0, proofs: 0 };
const draft = (over: Partial<CourierExpenseDraft> = {}): CourierExpenseDraft => ({ ...courierDraft(), ...over });
const full = { partner: { id: 'c1', name: 'DTDC Express' }, amount: '850' };
const saved = (over: Partial<CourierExpense> = {}): CourierExpense => ({
  id: 'p1', number: 'PR-0600', status: 'submitted', amount: 850, description: '<p>Two <strong>parcels</strong></p>', payee: { name: 'DTDC Express' },
  courierPartner: { id: 'c1' }, order: { id: 'o1', number: '#DD97FE16' }, rev: 2, missing: [],
  paidAlready: { method: 'upi', on: '2026-12-26T18:30:00.000Z', reference: 'UPI55' }, ...over,
});
const obj = (f: [string, string][]) => Object.fromEntries(f);

describe('what may be saved', () => {
  test('nothing is a must, but an empty form is refused', () => {
    expect(courierExpenseProblem(draft(), none)).toMatch(/at least one thing/);
    for (const over of [{ partner: full.partner }, { amount: '850' }, { order: { id: 'o', number: '#1' } }, { remarks: 'docket 22' }, { method: 'upi' }, { paidOn: '2026-12-27' }]) {
      expect(courierExpenseProblem(draft(over), none)).toBe('');
    }
    expect(courierExpenseProblem(draft(), { bills: 1, proofs: 0 })).toBe('');
    expect(courierExpenseProblem(draft(), { bills: 0, proofs: 1 })).toBe('');
    // "Not paid yet": leftover payment details do not count (they are not sent).
    expect(courierExpenseProblem(draft({ paid: false, method: 'upi' }), none)).toMatch(/at least one thing/);
  });
  test.each([['0', /in rupees/], ['-5', /in rupees/], ['abc', /in rupees/], ['1e3', /in rupees/], ['10.555', /two decimals/], ['1,250.50', /^$/], ['850.', /^$/]])('amount %p', (amount, want) => {
    expect(courierExpenseProblem(draft({ amount }), none)).toMatch(want);
  });
  test('says what is missing', () => {
    expect(courierMissing(draft())).toBe('courier partner and amount');
    expect(courierMissing(draft({ amount: '850' }))).toBe('courier partner');
    expect(courierMissing(draft(full))).toBe('');
  });
  test('once with accounts: a reason, and its partner and amount stay', () => {
    const r = saved();
    expect(needsReason(r)).toBe(true);
    expect(needsReason(saved({ status: 'incomplete' }))).toBe(false);
    expect(courierExpenseProblem(courierDraft(r), none, r)).toMatch(/Say why/);
    expect(courierExpenseProblem({ ...courierDraft(r), reason: 'wrong bill' }, none, r)).toBe('');
    expect(courierExpenseProblem({ ...courierDraft(r), amount: '', reason: 'wrong bill' }, none, r)).toMatch(/needs its amount/);
  });
});

describe('what is sent', () => {
  test('a new one: every field, one client id, the team only from the admin', () => {
    const f = obj(courierExpenseFields(draft({ ...full, amount: '1,250.50', method: 'upi', paidOn: '2026-12-27', reference: ' UPI55 ', remarks: ' two parcels ' }), 'k1'));
    expect(f).toEqual({
      courierPartnerId: 'c1', amount: '1250.5', orderId: '', paid: 'true', paidOn: '2026-12-27', method: 'upi', reference: 'UPI55', description: 'two parcels', clientId: 'k1',
    });
    expect(obj(courierExpenseFields(draft(full), 'k1', { team: 'operations' })).team).toBe('operations');
  });
  test('"Not paid yet" sends no payment details — the server refuses the two together', () => {
    expect(obj(courierExpenseFields(draft({ ...full, paid: false, method: 'upi', paidOn: '2026-12-27', reference: 'X' }), 'k1')))
      .toMatchObject({ paid: 'false', paidOn: '', method: '', reference: '' });
  });
  test('an edit opens on what was saved, and sends rev, form key and reason; unchanged remarks are left out', () => {
    const r = saved();
    const d = courierDraft(r);
    // 26 Dec 18:30 UTC is 27 December in India.
    expect(d).toMatchObject({ partner: { id: 'c1', name: 'DTDC Express' }, amount: '850', paid: true, paidOn: '2026-12-27', method: 'upi', reference: 'UPI55' });
    const f = obj(courierExpenseFields({ ...d, reason: ' wrong bill ' }, 'k2', { existing: r, team: 'operations' }));
    expect(f).toMatchObject({ rev: '2', formKey: 'k2', reason: 'wrong bill', orderId: 'o1' });
    for (const k of ['clientId', 'team', 'description']) expect(f).not.toHaveProperty(k);
    const filling = saved({ status: 'incomplete', paidAlready: null });
    expect(courierDraft(filling).paid).toBe(false);
    expect(obj(courierExpenseFields({ ...d, remarks: 'new' }, 'k3', { existing: filling }))).toMatchObject({ description: 'new' });
    expect(obj(courierExpenseFields(d, 'k3', { existing: filling }))).not.toHaveProperty('reason');
  });
  test('POST for a new one, PUT with its id for an edit; the server’s record comes back', async () => {
    const upload = jest.fn().mockResolvedValue({ request: { id: 'p1' } });
    const api = createOpsApi({ http: { upload } as unknown as Http, isWeb: false });
    expect(await api.saveCourierExpense([['amount', '850']], { bills: [], proofs: [] })).toEqual({ id: 'p1' });
    await api.saveCourierExpense([], { bills: [], proofs: [] }, 'p1');
    expect(upload.mock.calls.map((c) => [c[0], c[2]])).toEqual([['/courier-partners/expenses', 'POST'], ['/courier-partners/expenses/p1', 'PUT']]);
    expect(upload.mock.calls[0][1].get('amount')).toBe('850');
  });
  test('searches', () => {
    expect(opsPaths.couriers('active', null, 'dtdc')).toBe('/courier-partners?status=active&q=dtdc');
    expect(opsPaths.orderLookup('#DD 97')).toBe('/payment-requests/order-lookup?q=%23DD+97');
  });
});

test('what the person reads', () => {
  expect(courierSavedText(saved({ status: 'incomplete', missing: ['Courier partner', 'Amount'] }))).toMatch(/Still missing: courier partner, amount/);
  expect(courierSavedText(saved())).toMatch(/already paid/);
  expect(courierSavedText(saved({ paidAlready: null }))).toMatch(/then the admin pays/);
  expect(courierAmountText({ status: 'incomplete', amount: 0 })).toBe('Amount missing');
  expect(courierAmountText({ status: 'paid', amount: 850 })).toBe('₹850');
  expect(courierNameText({ payee: { name: '' } })).toBe('Courier not chosen');
  expect(paidAlreadyLine({ method: '', on: null, reference: '' }, String)).toBe('method not given · no reference given · date not given');
  expect(COURIER_TABS.map((t) => t.value)).toContain('incomplete');
});
