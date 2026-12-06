import {
  createMoneyApi, moneyPaths, payoutBody, raisedNotice, refundReviewBody, returnRefundBody, supplierPaymentFields,
  type OrderPayment, type RefundPreview, type SupplierDeal,
} from '../src/api/money';
import {
  bankProblem, changeNotes, changeProblem, lineSupplierView, money, partFlags, paymentMoney, paymentsByPart, refundBlock,
  refundReviewActions, refundStatusText, reviewText, type Bank,
} from '../src/lib/money';
import type { SupplierPart, WorkOrder } from '../src/api/types';

type Line = WorkOrder['lines'][number];

const pay = (p: Partial<OrderPayment> = {}): OrderPayment => ({
  id: 'p1', number: 'PR-1', status: 'submitted', statusLabel: 'Waiting for accounts', amount: 1000, itemIds: ['l1'], itemNames: [], payee: 'Om Auto',
  createdAt: '2026-12-01T00:00:00Z', kind: 'supplier', ...p,
});
const line = (p: Partial<Line> = {}): Line => ({
  itemId: 'l1', name: 'Stereo', variantLabel: null, quantity: 1, price: 100, stage: 'to_ship', stageLabel: 'In stock', actions: [], ...p,
});
const part = (p: Partial<SupplierPart> = {}): SupplierPart => ({ id: 'a', what: '', supplierName: 'Om Auto', status: 'active', state: 'to_order', ...p });

describe('paths and bodies are the panel’s own', () => {
  test('refund, return, payment, credit and part paths', () => {
    expect(moneyPaths.lineRefund('o1', 'l 1')).toBe('/staff/work/orders/o1/lines/l%201/refund');
    expect(moneyPaths.sendRefund('o1', 'c1')).toBe('/staff/work/orders/o1/refunds/c1/send');
    expect(moneyPaths.ret('r/1')).toBe('/staff/returns/r%2F1');
    expect(moneyPaths.orderPayments('o1')).toBe('/payment-requests/order/o1');
    expect(moneyPaths.pickSuppliers('  Om & Co ')).toBe('/suppliers?status=active&prefix=Om%20%26%20Co');
    expect(moneyPaths.creditPending()).toBe('/suppliers/credit/pending');
    expect(moneyPaths.creditPending('n 1')).toBe('/suppliers/credit/pending?after=n%201');
    expect(moneyPaths.parts('o1', 'l1')).toBe('/staff/work/orders/o1/lines/l1/parts');
    expect(moneyPaths.part('o1', 'l1', 'p1')).toBe('/staff/work/orders/o1/lines/l1/parts/p1');
    expect(moneyPaths.supplierChanges('x')).toBe('/staff/work/supplier-changes/pending?after=x');
  });

  test('approving a refund sends only { approve: true }; sending back carries the note', () => {
    expect(refundReviewBody({ approve: true, note: 'ignored' })).toEqual({ approve: true });
    expect(refundReviewBody({ approve: false, note: '  wrong item  ' })).toEqual({ approve: false, note: 'wrong item' });
  });

  test('a return refund sends the figure on screen as expectedAmount — never a total worked out here', () => {
    expect(returnRefundBody({ serviceLines: ['s1'], creditNoteNo: ' CN-9 ', expectedAmount: 4050 })).toEqual({
      serviceLines: [{ orderItemId: 's1' }], creditNoteNo: 'CN-9', expectedAmount: 4050,
    });
    expect(returnRefundBody({ serviceLines: [], creditNoteNo: '', expectedAmount: 100, offline: { offlineMethod: 'upi', reference: ' UTR1 ', paidAt: '' } })).toEqual({
      serviceLines: [], creditNoteNo: undefined, expectedAmount: 100, method: 'offline', offlineMethod: 'upi', reference: 'UTR1', paidAt: undefined,
    });
  });

  test('a payout carries the amount shown, one formKey per form, and the rev only when editing', () => {
    const bank: Bank = { accountName: 'A B', accountNumber: '123456789', accountNumberConfirm: '123456789', ifsc: ' sbin0001234 ', bankName: 'SBI', upiId: '' };
    const sent = payoutBody({ bank, serviceLines: [], creditNoteNo: '', expectedAmount: 19100, formKey: 'k1' });
    expect(sent).toMatchObject({ ifsc: 'SBIN0001234', expectedAmount: 19100, formKey: 'k1', accountNumber: '123456789' });
    expect(sent).not.toHaveProperty('rev');
    expect(payoutBody({ bank, serviceLines: ['s'], creditNoteNo: '', expectedAmount: 1, formKey: 'k2', rev: 3 })).toMatchObject({ rev: 3, serviceLines: [{ orderItemId: 's' }] });
  });

  test('supplier payment fields: an order’s item sends no clientId (the server refuses a second open one); a stock payment does', () => {
    const base = { amount: ' 12000 ', description: ' bill 4471 ', reference: '', supplierId: 's1', useCredit: false, clientId: 'c1', marginReason: '' };
    expect(supplierPaymentFields({ ...base, order: { orderId: 'o1', itemIds: ['l1'], partId: 'p2' } })).toEqual([
      ['currency', 'INR'], ['amount', '12000'], ['description', 'bill 4471'], ['supplierId', 's1'],
      ['orderId', 'o1'], ['itemIds', '["l1"]'], ['partId', 'p2'],
    ]);
    expect(supplierPaymentFields({ ...base, reference: 'INV-7', useCredit: true, marginReason: ' launch offer ' })).toEqual([
      ['currency', 'INR'], ['amount', '12000'], ['description', 'bill 4471'], ['reference', 'INV-7'], ['clientId', 'c1'], ['supplierId', 's1'],
      ['useCredit', 'true'], ['marginReason', 'launch offer'],
    ]);
  });

  test('what the list says after raising follows the server’s status', () => {
    expect(raisedNotice({ id: '1', number: 'PR-9', status: 'submitted' })).toBe('PR-9 sent for approval.');
    expect(raisedNotice({ id: '1', number: 'PR-9', status: 'submitted', paidByCredit: true })).toMatch(/Supplier credit pays all of it/);
    expect(raisedNotice({ id: '1', number: 'PR-9', status: 'paid' })).toMatch(/paid fully from supplier credit/);
  });
});

describe('the API sends the version it saw', () => {
  test('refund review, send, hold/release, credit with rev, credit decision with rev', async () => {
    const post = jest.fn().mockResolvedValue({ order: { id: 'o1' } });
    const api = createMoneyApi({ http: { post } as never });
    await api.reviewRefund('o1', 'l1', { approve: true });
    expect(post).toHaveBeenLastCalledWith('/staff/work/orders/o1/lines/l1/refund', { approve: true });
    await api.sendRefund('o1', 'c1');
    expect(post).toHaveBeenLastCalledWith('/staff/work/orders/o1/refunds/c1/send', {});
    await api.holdPayment('p1', ' bank closed ');
    expect(post).toHaveBeenLastCalledWith('/payment-requests/p1/hold', { note: 'bank closed' });
    await api.releasePayment('p1');
    expect(post).toHaveBeenLastCalledWith('/payment-requests/p1/release', { note: '' });
    await api.setPaymentCredit({ id: 'p1', rev: 2 }, { useCredit: true });
    expect(post).toHaveBeenLastCalledWith('/payment-requests/p1/credit', { useCredit: true, rev: 2 });
    await api.setPaymentCredit({ id: 'p1' }, { creditToUse: 0 });
    expect(post).toHaveBeenLastCalledWith('/payment-requests/p1/credit', { creditToUse: 0 });
    await api.decideCredit({ id: 'e1', rev: 0 }, 'approve', '');
    expect(post).toHaveBeenLastCalledWith('/suppliers/credit/e1/approve', { note: '', rev: 0 });
    await api.cancelPayout('r1', 4);
    expect(post).toHaveBeenLastCalledWith('/staff/returns/r1/payout/cancel', { rev: 4 });
  });

  test('the preview asks for exactly what is ticked; the refund goes to the same return', async () => {
    const post = jest.fn().mockResolvedValue({ preview: { refundNow: 10 } });
    const api = createMoneyApi({ http: { post } as never });
    expect(await api.refundPreview('r1', ['s1'])).toEqual({ refundNow: 10 });
    expect(post).toHaveBeenLastCalledWith('/staff/returns/r1/refund-preview', { serviceLines: [{ orderItemId: 's1' }] });
    await api.sendReturnRefund('r1', { serviceLines: [], creditNoteNo: '', expectedAmount: 10 });
    expect(post).toHaveBeenLastCalledWith('/staff/returns/r1/refund', { serviceLines: [], creditNoteNo: undefined, expectedAmount: 10 });
  });

  test('raising a supplier payment is one multipart POST and returns the server’s request', async () => {
    const upload = jest.fn().mockResolvedValue({ request: { id: 'p9', number: 'PR-9', status: 'submitted', paidByCredit: false, amount: 5 } });
    const api = createMoneyApi({ http: { upload } as never });
    const r = await api.raiseSupplierPayment({ amount: '500', description: 'x', reference: '', supplierId: 's1', useCredit: false, clientId: 'c', marginReason: '', bills: [] });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0]).toBe('/payment-requests/supplier');
    expect(r).toEqual({ id: 'p9', number: 'PR-9', status: 'submitted', paidByCredit: false });
  });

  test('supplier parts: add, edit (PATCH), change, remove, review', async () => {
    const post = jest.fn().mockResolvedValue({ order: { id: 'o1' } });
    const patch = jest.fn().mockResolvedValue({ order: { id: 'o1' } });
    const api = createMoneyApi({ http: { post, patch } as never });
    await api.addPart('o1', 'l1', { supplierName: 'Mount Co', what: 'Mount' });
    expect(post).toHaveBeenLastCalledWith('/staff/work/orders/o1/lines/l1/parts', { supplierName: 'Mount Co', what: 'Mount' });
    await api.editPart('o1', 'l1', 'p1', { what: 'Can' });
    expect(patch).toHaveBeenLastCalledWith('/staff/work/orders/o1/lines/l1/parts/p1', { what: 'Can' });
    await api.changeSupplier('o1', 'l1', 'p1', { supplierName: 'Trek', reasonCode: 'late', reasonNote: '' });
    expect(post).toHaveBeenLastCalledWith('/staff/work/orders/o1/lines/l1/parts/p1/change', { supplierName: 'Trek', reasonCode: 'late', reasonNote: '' });
    await api.removePart('o1', 'l1', 'p1');
    expect(post).toHaveBeenLastCalledWith('/staff/work/orders/o1/lines/l1/parts/p1/remove', {});
    await api.reviewPart('o1', 'l1', 'p1', { decision: 'reject', note: 'no proof' });
    expect(post).toHaveBeenLastCalledWith('/staff/work/orders/o1/lines/l1/parts/p1/review', { decision: 'reject', note: 'no proof' });
  });
});

describe('refunds', () => {
  test('refund buttons follow the server’s line actions', () => {
    expect(refundReviewActions(['approve', 'reject'])).toEqual({ approve: true, reject: true });
    expect(refundReviewActions(['wait', 'refund'])).toEqual({ approve: false, reject: false });
    expect(refundReviewActions(undefined)).toEqual({ approve: false, reject: false });
  });

  test('status wording is RV web’s', () => {
    expect(refundStatusText('failed')).toBe('Refund failed — retry it');
    expect(refundStatusText('completed')).toBe('Refunded');
    expect(refundStatusText('something_new')).toBe('something_new');
    expect(refundStatusText(null)).toBe('');
  });

  const preview = (p: Partial<RefundPreview> = {}): RefundPreview => ({
    breakdown: { goodsNet: 100, shippingShare: 0, service: 0, pickupDeduction: 0, restocking: 0, total: 100 },
    refundNow: 100, orderTotal: 500, hasOurFault: false, fullRefundOnly: false, paidBy: null, serviceLineOptions: [], canSend: true, limit: 25000, ...p,
  });

  test('why "Send refund" is off: bank rule, the limit, nothing to refund, a missing reference', () => {
    expect(refundBlock(preview(), { offline: false, reference: '' })).toBe('');
    expect(refundBlock(preview({ fullRefundOnly: true }), { offline: false, reference: '' })).toMatch(/only refunds the full order/);
    expect(refundBlock(preview({ fullRefundOnly: true, refundNow: 500 }), { offline: false, reference: '' })).toBe('');
    expect(refundBlock(preview({ canSend: false }), { offline: false, reference: '' })).toBe('Refunds above ₹25,000 are sent by the accounts head or an admin.');
    expect(refundBlock(preview({ refundNow: 0 }), { offline: false, reference: '' })).toMatch(/nothing to refund/);
    expect(refundBlock(preview(), { offline: true, reference: '  ' })).toMatch(/UTR/);
    expect(refundBlock(preview(), { offline: true, reference: 'UTR 1' })).toBe('');
  });

  test('bank details are checked in the order they read', () => {
    const ok: Bank = { accountName: 'Asha K', accountNumber: '123456789', accountNumberConfirm: '123456789', ifsc: 'sbin0001234', bankName: 'SBI', upiId: '' };
    expect(bankProblem(ok)).toBe('');
    expect(bankProblem({ ...ok, accountName: 'A' })).toMatch(/holder/);
    expect(bankProblem({ ...ok, accountNumber: '12345' })).toMatch(/6 to 18 digits/);
    expect(bankProblem({ ...ok, accountNumberConfirm: '123456780' })).toMatch(/do not match/);
    expect(bankProblem({ ...ok, ifsc: 'SBIN1001234' })).toMatch(/IFSC/);
    expect(bankProblem({ ...ok, bankName: '' })).toMatch(/bank’s name/);
    expect(bankProblem({ ...ok, upiId: 'nope' })).toMatch(/UPI/);
    expect(bankProblem({ ...ok, upiId: 'asha@okaxis' })).toBe('');
  });
});

describe('supplier payments on an order line', () => {
  const order = { canShip: true };

  test('"Request supplier payment": procurement, a payable stage, and no open payment already', () => {
    expect(lineSupplierView(order, line(), []).canRaise).toBe(true);
    expect(lineSupplierView(order, line({ stage: 'with_supplier' }), []).canRaise).toBe(true);
    expect(lineSupplierView(order, line({ stage: 'stock_check', actions: ['ordered'] }), []).canRaise).toBe(true);
    expect(lineSupplierView(order, line({ stage: 'stock_check', actions: ['in_stock'] }), []).canRaise).toBe(false);
    expect(lineSupplierView(order, line({ stage: 'own_stock' }), []).canRaise).toBe(false);
    expect(lineSupplierView(order, line({ stage: 'shipped' }), []).canRaise).toBe(false);
    expect(lineSupplierView({ canShip: false }, line(), []).canRaise).toBe(false);
    expect(lineSupplierView({}, line(), []).canRaise).toBe(false);
  });

  test('an open payment covers the line; a declined or cancelled one does not; expenses and other lines are ignored', () => {
    expect(lineSupplierView(order, line(), [pay()]).canRaise).toBe(false);
    expect(lineSupplierView(order, line(), [pay({ status: 'paid' })]).canRaise).toBe(false);
    expect(lineSupplierView(order, line(), [pay({ status: 'declined' })])).toMatchObject({ canRaise: true, mine: [{ id: 'p1' }] });
    expect(lineSupplierView(order, line(), [pay({ status: 'cancelled' })]).canRaise).toBe(true);
    expect(lineSupplierView(order, line(), [pay({ kind: 'expense' })])).toMatchObject({ canRaise: true, mine: [] });
    expect(lineSupplierView(order, line(), [pay({ itemIds: ['l2'] })])).toMatchObject({ canRaise: true, mine: [] });
  });

  test('a split line pays per part; a made-to-order deal holds its own payments (shown on its first item)', () => {
    expect(lineSupplierView(order, line({ split: true }), []).canRaise).toBe(false);
    const deal = { id: 'd1', itemIds: ['l1', 'l2'] } as SupplierDeal;
    expect(lineSupplierView(order, line(), [], [deal])).toMatchObject({ canRaise: false, dealShownHere: true });
    expect(lineSupplierView(order, line({ itemId: 'l2' }), [], [deal])).toMatchObject({ canRaise: false, dealShownHere: false });
    expect(lineSupplierView(order, line({ itemId: 'l3' }), [], [deal]).deal).toBeNull();
  });

  test('amounts are only formatted', () => {
    expect(money(29000)).toBe('₹29,000');
    expect(money(29400, 'THB')).toBe('THB 29,400');
    expect(paymentMoney({ amount: 1250 })).toBe('₹1,250');
    expect(paymentMoney({ amount: 0, currency: 'THB', foreignAmount: 10000 })).toBe('THB 10,000');
    expect(paymentMoney({ amount: 24300, currency: 'THB', foreignAmount: 10000 })).toBe('THB 10,000 (₹24,300 debited)');
  });
});

describe('supplier parts', () => {
  test('a payment belongs to its own part, else to the item’s first part', () => {
    const parts = [part({ id: 'a' }), part({ id: 'b' })];
    const by = paymentsByPart(parts, [pay({ id: 'x', partId: 'b' }), pay({ id: 'y', partId: null }), pay({ id: 'z', partId: 'gone' }), pay({ id: 'e', kind: 'expense' })], 'l1');
    expect(by.get('a')!.map((r) => r.id)).toEqual(['y', 'z']);
    expect(by.get('b')!.map((r) => r.id)).toEqual(['x']);
  });

  test('pay a part only while it is to order with nothing open; remove only an unpaid part when another remains', () => {
    const p = part();
    expect(partFlags({ canEdit: true, part: p, pays: [], activeCount: 2 })).toEqual({ canPay: true, canRemove: true });
    expect(partFlags({ canEdit: true, part: p, pays: [], activeCount: 1 })).toEqual({ canPay: true, canRemove: false });
    expect(partFlags({ canEdit: true, part: p, pays: [pay()], activeCount: 2 })).toEqual({ canPay: false, canRemove: false });
    expect(partFlags({ canEdit: true, part: p, pays: [pay({ status: 'declined' })], activeCount: 2 })).toEqual({ canPay: true, canRemove: true });
    expect(partFlags({ canEdit: true, part: part({ state: 'ordered' }), pays: [pay({ status: 'paid' })], activeCount: 2 })).toEqual({ canPay: false, canRemove: false });
    expect(partFlags({ canEdit: false, part: p, pays: [], activeCount: 2 })).toEqual({ canPay: false, canRemove: false });
  });

  test('changing a supplier needs a name and a reason; an approved, unpaid payment blocks it', () => {
    const f = { supplierName: 'Trek', reasonCode: 'late', reasonNote: '' };
    expect(changeProblem(f, [])).toBe('');
    expect(changeProblem({ ...f, supplierName: ' ' }, [])).toMatch(/new supplier/);
    expect(changeProblem({ ...f, reasonCode: '' }, [])).toMatch(/why/);
    expect(changeProblem({ ...f, reasonCode: 'other' }, [])).toMatch(/Say why/);
    expect(changeProblem({ ...f, reasonCode: 'other', reasonNote: 'closed down' }, [])).toBe('');
    expect(changeProblem(f, [pay({ status: 'approved' })])).toMatch(/PR-1 is already approved.*put it on hold and decline it/);
    expect(changeProblem(f, [pay({ status: 'on_hold' })])).toMatch(/decline it first/);
    expect(changeProblem(f, [pay({ status: 'submitted' }), pay({ status: 'paid' })])).toBe('');
  });

  test('what happens to the part’s payments is said before sending', () => {
    expect(changeNotes([pay({ status: 'submitted' }), pay({ number: 'PR-2', status: 'paid' }), pay({ status: 'declined' })])).toEqual([
      'PR-1 is waiting for approval — it will be cancelled.',
      'PR-2 is paid — it stays paid. The supplier refund is claimed on RV web.',
    ]);
  });

  test('review wording', () => {
    expect(reviewText({ status: 'pending', byName: '', at: null, note: '' })).toBe('Waiting for accounts');
    expect(reviewText({ status: 'approved', byName: 'Fathima', at: null, note: '' })).toBe('Approved by Fathima');
    expect(reviewText({ status: 'rejected', byName: '', at: null, note: 'x' })).toBe('Rejected');
  });
});
