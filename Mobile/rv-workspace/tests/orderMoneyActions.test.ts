import {
  bankFormBody, bankFormProblem, correctionPayoutProblem, correctionProblem, correctionTargets, createOrderMoneyApi, orderMoneyPaths, paidOutsideProblem,
  differenceText, extraEditProblem, swapAsk, swapFields, swapProblem, razorpayCheckText, receivedEditFields, receivedEditProblem, type BankForm, type CorrectionForm, type PaidOutside, type PriceCorrections, type ReceivedEdit,
  dealEditProblem, dealPartFields, dealPayProblem, newDealFields, newDealProblem, type NewDeal,
  type SwapForm, type SwapPreview, type SwapProduct,
} from '../src/api/orderMoney';
import { createMockOrderMoneyApi } from '../src/api/orderMoneyMock';
import '../src/api/moneyMock';
import { mockProductChanges, mockWorkOrder } from '../src/api/mock';
import type { Http } from '../src/api/http';

/** Records every call and answers with `reply`. */
export function fakeHttp(reply: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return reply; };
  const http = { get: on('GET'), post: on('POST'), put: on('PUT'), del: on('DELETE'), upload: on('UPLOAD') } as unknown as Http;
  return { calls, api: createOrderMoneyApi({ http, isWeb: true }) };
}

describe('Check Razorpay', () => {
  test('posts to the panel’s route with nothing in it', async () => {
    const { calls, api } = fakeHttp();
    await api.checkRazorpay('o 1');
    expect(calls).toEqual([{ method: 'POST', path: '/orders/o%201/refunds/check-razorpay', body: {} }]);
  });
  test('says what the server found', () => {
    expect(razorpayCheckText({ recorded: [1] })).toMatchObject({ tone: 'ok', changed: true });
    expect(razorpayCheckText({ settled: [1], message: 'Recorded ₹500.' }).text).toBe('Recorded ₹500.');
    expect(razorpayCheckText({ unmatched: [1] })).toMatchObject({ tone: 'bad', changed: false });
    expect(razorpayCheckText({ recorded: [], settled: [], unmatched: [] }).text).toBe('Everything already matches Razorpay.');
  });
});

describe('customer bank details', () => {
  const form: BankForm = { accountName: ' Test Person ', accountNumber: '1234 5678-90', confirmAccountNumber: '1234567890', ifsc: 'hdfc0001234', bankName: ' HDFC ' };
  const view = { success: true, account: { accountName: 'Test Person', accountNumber: 'XXXXXXXX7890', last4: '7890', ifsc: 'HDFC0001234', bankName: 'HDFC', savedBy: 'A', updatedAt: 'x' }, canReveal: true, canSave: true, hasMobile: true };

  test('the web’s checks, in order', () => {
    expect(bankFormProblem({ ...form, accountName: 'T' })).toMatch('name');
    expect(bankFormProblem({ ...form, accountNumber: '123' })).toMatch('6 to 18');
    expect(bankFormProblem({ ...form, confirmAccountNumber: '1234567891' })).toMatch('do not match');
    expect(bankFormProblem({ ...form, ifsc: 'HDFC1001234' })).toMatch('IFSC');
    expect(bankFormProblem(form)).toBe('');
  });
  test('the number travels in the body, never in a URL', async () => {
    const { calls, api } = fakeHttp(view);
    await api.saveCustomerBank('o1', form);
    await api.removeCustomerBank('o1');
    await api.customerBank('o1');
    await api.customerBankNumber('o1');
    expect(calls[0]).toEqual({ method: 'PUT', path: orderMoneyPaths.customerBank('o1'), body: bankFormBody(form) });
    expect(calls[0].body).toMatchObject({ accountName: 'Test Person', accountNumber: '1234567890', ifsc: 'HDFC0001234' });
    expect(calls.map((c) => c.path).join(' ')).not.toMatch(/\d{6}/);
    expect(calls[3].path).toBe('/staff/customer-bank/order/o1?reveal=1');
  });
  test('sending the same details twice sends the same body (the server replaces, it does not add)', async () => {
    const { calls, api } = fakeHttp(view);
    await api.saveCustomerBank('o1', form);
    await api.saveCustomerBank('o1', form);
    expect(calls[0]).toEqual(calls[1]);
  });
});

describe('refund marked by hand', () => {
  const f: PaidOutside = { offlineMethod: 'bank_transfer', reference: ' UTR123 ', paidAt: '2026-12-28' };
  test('what must be filled in', () => {
    expect(paidOutsideProblem({ ...f, offlineMethod: '' }, '2026-12-29')).toMatch('how');
    expect(paidOutsideProblem({ ...f, reference: ' 1 ' }, '2026-12-29')).toMatch('UTR');
    expect(paidOutsideProblem({ ...f, paidAt: '2026-12-30' }, '2026-12-29')).toMatch('day');
    expect(paidOutsideProblem(f, '2026-12-29')).toBe('');
  });
  test('sends the server’s own amount; the answer is the order', async () => {
    const { calls, api } = fakeHttp({ order: { id: 'o1' } });
    expect(await api.markRefunded('o1', 'c1', f, 2500.5)).toEqual({ id: 'o1' });
    await api.markNotRefunded('o1', 'c1', ' wrong order ');
    expect(calls).toEqual([
      { method: 'POST', path: '/staff/work/orders/o1/refunds/c1/mark-refunded', body: { offlineMethod: 'bank_transfer', reference: 'UTR123', paidAt: '2026-12-28', amount: 2500.5 } },
      { method: 'POST', path: '/staff/work/orders/o1/refunds/c1/mark-not-refunded', body: { reason: 'wrong order' } },
    ]);
  });
  test('demo: the second one is refused, and it can be taken back', async () => {
    const api = createMockOrderMoneyApi();
    const before = mockWorkOrder('o5').cancellations!.find((c) => c.canMarkRefunded)!;
    await expect(api.markRefunded('o5', before.id, f, 1)).rejects.toMatchObject({ status: 400 });
    const done = await api.markRefunded('o5', before.id, f, before.refundAmount!);
    expect(done.cancellations![0]).toMatchObject({ refundStatus: 'completed', canSendRefund: false });
    await expect(api.markRefunded('o5', before.id, f, before.refundAmount!)).rejects.toMatchObject({ status: 409 });
    expect((await api.markNotRefunded('o5', before.id, 'mistake')).cancellations![0].refundStatus).toBe('pending');
    await expect(api.markNotRefunded('o5', before.id, 'mistake')).rejects.toMatchObject({ status: 409 });
  });
});

describe('price corrections', () => {
  const view: PriceCorrections = {
    corrections: [], lines: [{ lineId: 'l1', name: 'Stereo', units: 1, paid: 900, maxCorrection: 200 }, { lineId: 'l2', name: 'Mat', units: 0, paid: 0, maxCorrection: 0 }],
    deliveryFees: { charged: 300, maxCorrection: 150.5 }, summary: { orderTotal: 1, sentBack: 0, toSend: 0, stillRefundable: 1 },
    reasons: [{ value: 'missed_offer', label: 'Missed offer' }], canRaise: true, canRaiseFees: true,
  };
  const f: CorrectionForm = { target: 'l1', reason: 'missed_offer', amount: '200', note: 'offer missed' };

  test('only what the server allows can be chosen, up to its own ceiling', () => {
    expect(correctionTargets(view).map((t) => [t.value, t.max])).toEqual([['delivery_fee', 150.5], ['l1', 200], ['l2', 0]]);
    expect(correctionTargets({ ...view, canRaise: false }).map((t) => t.value)).toEqual(['delivery_fee']);
    expect(correctionTargets({ ...view, canRaiseFees: false }).map((t) => t.value)).toEqual(['l1', 'l2']);
    expect(correctionProblem(f, view)).toBe('');
    expect(correctionProblem({ ...f, amount: '200.01' }, view)).toBe('At most ₹200.');
    expect(correctionProblem({ ...f, target: 'l2' }, view)).toMatch('Nothing is left');
    expect(correctionProblem({ ...f, note: 'no' }, view)).toMatch('note');
    for (const amount of ['', '0', '-5', '1e3', '10.555']) expect(correctionProblem({ ...f, amount }, view)).toMatch('rupees');
  });

  test('a retry of the same form carries the same clientKey; a delivery fee has no line', async () => {
    const { calls, api } = fakeHttp({ correction: { id: 'c1' } });
    await api.raiseCorrection('o1', f, 'ws-key-12345678');
    await api.raiseCorrection('o1', f, 'ws-key-12345678');
    expect(calls[0]).toEqual({ method: 'POST', path: '/staff/orders/o1/price-corrections', body: { clientKey: 'ws-key-12345678', amount: 200, note: 'offer missed', reason: 'missed_offer', lineId: 'l1' } });
    expect(calls[1]).toEqual(calls[0]);
    await api.raiseCorrection('o1', { ...f, target: 'delivery_fee' }, 'k');
    expect(calls[2].body).toEqual({ clientKey: 'k', amount: 200, note: 'offer missed', reason: 'delivery_fee' });
  });

  test('payout: the reference must fit the method', async () => {
    const p = { method: 'bank_transfer', reference: ' UTR9 ', paidAt: '2026-12-28', creditNoteNo: '' };
    expect(correctionPayoutProblem(p, '2026-12-29')).toBe('');
    expect(correctionPayoutProblem({ ...p, method: 'razorpay' }, '2026-12-29')).toMatch('rfnd_');
    expect(correctionPayoutProblem({ ...p, method: 'razorpay', reference: 'rfnd_Abc12345' }, '2026-12-29')).toBe('');
    expect(correctionPayoutProblem({ ...p, paidAt: '2027-01-01' }, '2026-12-29')).toMatch('day');
    const { calls, api } = fakeHttp({ correction: {} });
    await api.payCorrection('o1', 'c1', p);
    await api.rejectCorrection('o1', 'c1', ' not agreed ');
    await api.cancelCorrection('o1', 'c1', 'entered twice');
    await api.approveCorrection('o1', 'c1');
    await api.correctionQueue('a b');
    expect(calls.map((c) => [c.path, c.body])).toEqual([
      ['/staff/orders/o1/price-corrections/c1/pay', { method: 'bank_transfer', reference: 'UTR9', paidAt: '2026-12-28' }],
      ['/staff/orders/o1/price-corrections/c1/reject', { note: 'not agreed' }],
      ['/staff/orders/o1/price-corrections/c1/cancel', { reason: 'entered twice' }],
      ['/staff/orders/o1/price-corrections/c1/approve', {}],
      ['/staff/price-corrections?tab=approval&cursor=a%20b', undefined],
    ]);
  });

  test('demo: raised twice with one key is one record; approve and pay repeat safely; reject after that is refused', async () => {
    const api = createMockOrderMoneyApi();
    const n = (await api.priceCorrections('o1')).corrections.length;
    const a = await api.raiseCorrection('o1', f, 'one-key');
    expect((await api.raiseCorrection('o1', { ...f, amount: '50' }, 'one-key')).amount).toBe(a.amount);
    expect((await api.priceCorrections('o1')).corrections).toHaveLength(n + 1);
    await api.approveCorrection('o1', a.id);
    expect((await api.approveCorrection('o1', a.id)).status).toBe('approved');
    await expect(api.rejectCorrection('o1', a.id, 'too late')).rejects.toMatchObject({ status: 409 });
    const p = { method: 'upi', reference: 'U1', paidAt: '2026-12-28', creditNoteNo: '' };
    await api.payCorrection('o1', a.id, p);
    expect((await api.payCorrection('o1', a.id, p)).status).toBe('paid');
  });
});

describe('extra charges', () => {
  const f: ReceivedEdit = { rev: 2, amount: '700', purpose: 'packing', lineId: 'l1', reason: 'Packing crate', receivedOn: '2026-12-28', reference: ' ', proof: [] };
  const lines = [{ lineId: 'l1', name: 'A', quantity: 1, price: 1 }, { lineId: 'l2', name: 'B', quantity: 1, price: 2 }];

  test('editing money received sends the rev it was opened on, and an emptied reference', () => {
    expect(receivedEditFields(f)).toEqual([['amount', '700'], ['purpose', 'packing'], ['reason', 'Packing crate'], ['receivedOn', '2026-12-28'], ['reference', ''], ['rev', '2']]);
    expect(receivedEditFields({ ...f, purpose: 'product' })[2]).toEqual(['item', 'l1']);
  });
  test('what must be filled in', () => {
    expect(receivedEditProblem(f, lines, '2026-12-29')).toBe('');
    expect(receivedEditProblem({ ...f, purpose: 'product', lineId: '' }, lines, '2026-12-29')).toMatch('product');
    expect(receivedEditProblem({ ...f, amount: '0' }, lines, '2026-12-29')).toMatch('rupees');
    expect(receivedEditProblem({ ...f, receivedOn: '2026-12-30' }, lines, '2026-12-29')).toMatch('day');
    expect(extraEditProblem({ amount: '10', reason: 'Fitting', editReason: '' })).toMatch('why');
    expect(extraEditProblem({ amount: '10', reason: 'Fitting', editReason: 'typo' })).toBe('');
  });
  test('paths and bodies', async () => {
    const { calls, api } = fakeHttp({ extra: { id: 'x' } });
    await api.editExtra('x1', { amount: '10.5', reason: ' Fitting ', editReason: ' typo ' });
    await api.voidExtra('x1', ' entered twice ');
    await api.extraPriceChange('x1');
    await api.extraPriceChange('x1', 'l2');
    await api.editReceived('x1', f);
    expect(calls.slice(0, 4)).toEqual([
      { method: 'PUT', path: '/staff/extra-charges/x1', body: { amount: 10.5, reason: 'Fitting', editReason: 'typo' } },
      { method: 'POST', path: '/staff/extra-charges/x1/void', body: { reason: 'entered twice' } },
      { method: 'POST', path: '/staff/extra-charges/x1/price-change', body: {} },
      { method: 'POST', path: '/staff/extra-charges/x1/price-change', body: { item: 'l2' } },
    ]);
    expect(calls[4]).toMatchObject({ method: 'UPLOAD', path: '/staff/extra-charges/x1/received' });
  });
  test('demo: a second save on the old rev is refused; voiding twice is one void; a decided request cannot be edited', async () => {
    const api = createMockOrderMoneyApi();
    await api.editReceived('xe3', { ...f, rev: 0 });
    await expect(api.editReceived('xe3', { ...f, rev: 0 })).rejects.toMatchObject({ status: 409 });
    const v = await api.voidExtra('xe3', 'wrong order');
    expect(await api.voidExtra('xe3', 'again')).toEqual(v);
    await expect(api.editExtra('xe2', { amount: '1', reason: 'xxxxx', editReason: 'xxx' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('another product instead of one out of stock', () => {
  const product: SwapProduct = { id: 'p1', name: 'Cam', price: 500, available: true, variants: [{ id: 'v1', label: 'Black', price: 500, available: true }] };
  const f: SwapForm = { quantity: '2', variantId: 'v1', absorb: false, absorbReason: '', agreedHow: 'phone', agreedDate: '2026-12-28', agreedTime: '10:30', agreedNote: '', proof: [] };
  const preview: SwapPreview = { old: { name: 'Old', quantity: 1, amount: 0 }, next: { name: 'Cam', quantity: 2, unitPrice: 500, amount: 1000 }, difference: 1000, settlement: 'extra', canAbsorb: true, orderTotal: { now: 0, after: 0 }, notes: [] };
  const now = Date.parse('2026-12-29T00:00:00Z');

  test('no preview is asked for until the choice is complete', () => {
    expect(swapAsk(null, f)).toBeNull();
    expect(swapAsk(product, { ...f, variantId: '' })).toBeNull();
    for (const quantity of ['0', '', '1.5', '101', '-1']) expect(swapAsk(product, { ...f, quantity })).toBeNull();
    expect(swapAsk(product, f)).toEqual({ product: 'p1', variantId: 'v1', quantity: 2, absorb: false });
  });
  test('nothing can be confirmed without the server’s amounts, the agreement, and a reason for the old price', () => {
    expect(swapProblem(f, undefined, now)).not.toBe('');
    expect(swapProblem(f, preview, now)).toBe('');
    expect(swapProblem({ ...f, agreedHow: '' }, preview, now)).toMatch('agreed');
    expect(swapProblem({ ...f, agreedDate: '2026-12-30' }, preview, now)).toMatch('future');
    expect(swapProblem({ ...f, absorb: true }, preview, now)).toMatch('old price');
  });
  test('the difference sent is the one shown, with the form’s key', () => {
    const ask = swapAsk(product, f)!;
    expect(swapFields(ask, 1000, f, 'key-12345')).toEqual([
      ['product', 'p1'], ['quantity', '2'], ['expectedDifference', '1000'], ['agreedHow', 'phone'], ['agreedAt', '2026-12-28T05:00:00.000Z'], ['clientKey', 'key-12345'], ['variantId', 'v1'],
    ]);
    expect(swapFields({ ...ask, absorb: true }, 1000, { ...f, absorbReason: ' our delay ' }, 'k').slice(-2)).toEqual([['absorb', 'true'], ['absorbReason', 'our delay']]);
    expect([differenceText(5), differenceText(-5), differenceText(0)]).toEqual(['₹5 more to pay', '₹5 to go back', 'No difference']);
  });
  test('paths', async () => {
    const { calls, api } = fakeHttp({ preview, products: [] });
    await api.swapSearch('a b');
    await api.swapPreview('o1', 'l1', swapAsk(product, f)!);
    await api.swapProduct('o1', 'l1', swapAsk(product, f)!, 1000, f, 'k');
    await api.settleSwap('o1', 'pc1', 'undo', ' no longer ');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /staff/work/change-product/search?q=a%20b', 'POST /staff/work/orders/o1/lines/l1/change-product/preview', 'UPLOAD /staff/work/orders/o1/lines/l1/change-product', 'POST /staff/orders/o1/product-changes/pc1/settle',
    ]);
    expect(calls[3].body).toEqual({ action: 'undo', reason: 'no longer' });
  });
  test('demo: a moved price is refused, the same key twice is one change, settling twice is refused', async () => {
    const api = createMockOrderMoneyApi();
    const ask = { product: 'sw1', variantId: null, quantity: 1, absorb: false };
    const p = await api.swapPreview('o1', 'l2', ask);
    await expect(api.swapProduct('o1', 'l2', ask, p.difference - 1, f, 'swap-key')).rejects.toMatchObject({ status: 409 });
    await api.swapProduct('o1', 'l2', ask, p.difference, f, 'swap-key');
    await api.swapProduct('o1', 'l2', ask, p.difference, f, 'swap-key');
    const view = mockProductChanges('o1');
    expect(view.changes).toHaveLength(1);
    await api.settleSwap('o1', view.changes[0].id, 'undo', 'customer said no');
    await expect(api.settleSwap('o1', view.changes[0].id, 'undo', 'customer said no')).rejects.toMatchObject({ status: 409 });
  });
});

describe('made to order: a supplier paid in parts', () => {
  const deal = (over: Partial<NewDeal> = {}): NewDeal => ({
    orderId: 'o1', itemIds: ['l1'], currency: 'INR', agreedTotal: '10000', amount: '4000', completionDate: '2027-01-20', description: ' Bumper ', reference: '',
    supplierId: 's1', saveSupplier: false, useCredit: false, marginReason: '', bills: [], qr: [], ...over,
  });

  test('what must be filled in; the advance cannot pass the agreed total', () => {
    expect(newDealProblem(deal())).toBe('');
    expect(newDealProblem(deal({ agreedTotal: '' }))).toMatch('total agreed');
    expect(newDealProblem(deal({ amount: '0' }))).toMatch('advance');
    expect(newDealProblem(deal({ amount: '10001' }))).toMatch('cannot be more than the agreed total (₹10,000)');
    expect(newDealProblem(deal({ completionDate: '' }))).toMatch('finish');
    expect(dealPayProblem(deal({ amount: '6001' }), 6000)).toBe('At most ₹6,000 can be asked for now.');
    expect(dealEditProblem({ agreedTotal: '9000', completionDate: '', note: 'ok' })).toMatch('why');
  });
  test('the new deal and its advance are one request; no bank details of a saved supplier are sent', () => {
    const sent = Object.fromEntries(newDealFields(deal()));
    expect(sent).toEqual({ currency: 'INR', agreedTotal: '10000', advance: '4000', completionDate: '2027-01-20', note: 'Bumper', orderId: 'o1', itemIds: '["l1"]', description: 'Bumper', supplierId: 's1' });
  });
  test('a part goes in the deal’s own currency, with the deal and not the items', () => {
    expect(Object.fromEntries(dealPartFields('d1', deal()))).toMatchObject({ amount: '4000', dealId: 'd1' });
    const foreign = Object.fromEntries(dealPartFields('d1', deal({ currency: 'THB', useCredit: true, marginReason: ' agreed ' })));
    expect(foreign).toMatchObject({ currency: 'THB', foreignAmount: '4000', useCredit: 'true', marginReason: 'agreed' });
    expect(foreign).not.toHaveProperty('amount');
    expect(foreign).not.toHaveProperty('itemIds');
  });
  test('paths; the answer is the payment raised', async () => {
    const { calls, api } = fakeHttp({ request: { id: 'p', number: 'PR-1', status: 'submitted' } });
    expect(await api.createDeal(deal())).toMatchObject({ number: 'PR-1' });
    await api.payDealPart('d1', deal());
    await api.editDeal('d1', { agreedTotal: ' 9000 ', completionDate: '2027-01-21', note: ' late ' });
    await api.removeDeal('d1');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'UPLOAD /payment-requests/deals', 'UPLOAD /payment-requests/supplier', 'PUT /payment-requests/deals/d1', 'POST /payment-requests/deals/d1/remove',
    ]);
    expect(calls[2].body).toEqual({ agreedTotal: '9000', completionDate: '2027-01-21', note: 'late' });
  });
  test('demo: a repeat of the deal, of a part, or of a removal is refused', async () => {
    const api = createMockOrderMoneyApi();
    await api.createDeal(deal({ itemIds: ['l2'] }));
    await expect(api.createDeal(deal({ itemIds: ['l2'] }))).rejects.toMatchObject({ status: 409 });
    await expect(api.payDealPart('deal-l2', deal())).rejects.toMatchObject({ status: 409 });
    await expect(api.removeDeal('deal-l2')).rejects.toMatchObject({ status: 409 });
    await expect(api.editDeal('deal-l2', { agreedTotal: '10', completionDate: '', note: 'less' })).rejects.toMatchObject({ status: 409 });
  });
});
