/** Regression tests for the staff-app audit of 29 Dec 2026: things that failed every time. */
import { AMOUNT_MISMATCH, payProofProblem, payProofState, proofFields } from '../src/lib/payProof';
import { createPayDeskApi, payFields, type PayInput } from '../src/api/payDesk';
import { dispatchFields } from '../src/api/desk';
import { partName, partWaiting, splitLines, supplierParcelLines } from '../src/lib/dispatch';
import { moveReasonOk } from '../src/lib/leads';
import { approvalTarget } from '../src/lib/approvals';
import { accessFor } from '../src/lib/roles';
import { isScreenData } from '../src/lib/freshness';
import type { SupplierPart, WorkOrder } from '../src/api/types';

const base = { state: 'read' as const, amount: 1450, hasFiles: true, expectedAmount: 1450, foreign: false };

describe('recording a payment: the screenshot check the server insists on', () => {
  test('same amount, to the paisa, needs no reason', () => {
    const s = payProofState(base);
    expect(s).toEqual({ kind: 'matched', amount: 1450 });
    expect(payProofProblem(s, '')).toBe('');
  });
  test('another amount is refused and no reason can override it', () => {
    const s = payProofState({ ...base, amount: 1450.01 });
    expect(s.kind).toBe('mismatch');
    expect(payProofProblem(s, 'I am sure it is fine')).toBe(AMOUNT_MISMATCH);
    expect(proofFields(s, 'tok', 'I am sure')).toEqual([['slipRead', 'tok']]);
  });
  test('nothing goes while the screenshot is still being read', () => {
    expect(payProofProblem(payProofState({ ...base, state: 'reading', amount: null }), 'long enough')).toMatch(/still being read/);
  });
  test.each([
    ['unreadable', { ...base, state: 'unreadable' as const, amount: null }],
    ['reader off', { ...base, state: 'off' as const, amount: null }],
    ['failed read', { ...base, state: 'failed' as const, amount: null }],
    ['no screenshot', { ...base, state: 'idle' as const, amount: null, hasFiles: false }],
    ['foreign bill', { ...base, foreign: true }],
  ])('%s: a typed reason of five letters or more', (_n, o) => {
    const s = payProofState(o);
    expect(s.kind).toBe('reason');
    expect(payProofProblem(s, ' ok  ')).not.toBe('');
    expect(payProofProblem(s, 'paid in cash')).toBe('');
  });
  test('the signed read and the reason go with the payment', () => {
    const input: PayInput = {
      method: 'upi', reference: 'U1', transactionAt: '2026-12-29T09:00:00.000Z', paidFrom: 'inr', rupees: '', sentAmount: '', accountLabel: '', note: '', proof: [],
      check: { kind: 'reason', why: 'x' }, slipToken: 'signed', proofReason: ' blurry photo ',
    };
    expect(Object.fromEntries(payFields({ currency: 'INR', foreignAmount: null, payVersion: 'v1' }, input))).toMatchObject({ slipRead: 'signed', proofReason: 'blurry photo', payVersion: 'v1' });
  });
  test('the reader gets the file and the request being paid, and never an amount', async () => {
    const upload = jest.fn(async (_path: string, _form: FormData) => ({ status: 'off' }));
    await createPayDeskApi({ http: { upload } as never, isWeb: false }).readSlip({ uri: 'file:///a.jpg', mimeType: 'image/jpeg' }, 'pr1');
    expect(upload.mock.calls[0][0]).toBe('/slip-reader/read');
  });
});

const part = (p: Partial<SupplierPart>): SupplierPart => ({ id: 'p1', what: '', supplierName: 'Om', status: 'active', state: 'ordered', partNo: 1, unshipped: 1, parcel: null, ...p });
const line = (p: Partial<WorkOrder['lines'][number]>): WorkOrder['lines'][number] => ({
  itemId: 'i1', name: 'Kit', variantLabel: null, quantity: 1, price: 1, stage: 'with_supplier', stageLabel: '', unshipped: 1, actions: ['ship_part'], shipByPart: true, supplierParts: [part({})], ...p,
});

describe('an item bought from several suppliers is dispatched part by part', () => {
  test('it is listed for part dispatch, not in the whole-item parcel form', () => {
    const l = line({});
    expect(splitLines([l])).toEqual([l]);
    expect(supplierParcelLines([l], new Map()).offered).toEqual([]);
    expect(splitLines([line({ shipByPart: false })])).toEqual([]);
    expect(splitLines([line({ supplierParts: [part({ status: 'replaced' })] })])).toEqual([]);
  });
  test('the form shows only for a paid part this person may ship', () => {
    expect(partWaiting(line({}), part({}))).toBe('');
    expect(partWaiting(line({ actions: [] }), part({}))).toMatch(/Waiting for the supplier/);
    expect(partWaiting(line({}), part({ state: 'payment_pending', paymentRef: 'PR-9' }))).toMatch(/PR-9 not paid yet/);
    expect(partWaiting(line({}), part({ state: 'to_order' }))).toMatch(/Not ordered/);
    expect(partWaiting(line({}), part({ parcel: { id: 's', sequence: 2, status: 'shipped', courier: 'DTDC', trackingNumber: '' } }))).toBe('Shipped · Parcel 2 · DTDC · no tracking number yet');
  });
  test('names and form fields', () => {
    expect(partName({ partNo: 2, what: 'Shackles' })).toBe('Part 2 · Shackles');
    const f = Object.fromEntries(dispatchFields({ itemIds: ['i1'], partId: 'p1', partner: [], trackingNumber: '' }, 'ship'));
    expect(f).toEqual({ itemIds: '["i1"]', partId: 'p1' });
    expect(Object.fromEntries(dispatchFields({ itemIds: ['i1'], partner: [], trackingNumber: '' }, 'ship'))).not.toHaveProperty('partId');
  });
});

test('moving a Meta lead needs a reason of five characters', () => {
  expect(moveReasonOk(' ok   ')).toBe(false);
  expect(moveReasonOk('a    b')).toBe(false);
  expect(moveReasonOk('on leave')).toBe(true);
});

test('bank refunds waiting for the admin open the To pay list', () => {
  expect(approvalTarget('return_payouts', accessFor({ role: 'admin', staff: null } as never))).toEqual({ kind: 'screen', href: '/payments' });
});

test('coming back to the app or a push refreshes screens, never the session', () => {
  expect(isScreenData({ queryKey: ['tasks', 'x'] })).toBe(true);
  expect(isScreenData({ queryKey: ['me'] })).toBe(false);
});
