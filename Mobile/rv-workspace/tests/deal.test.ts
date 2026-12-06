import { createDealApi, dealPaths } from '../src/api/deal';
import { createMockDealApi, mockSellingOrder } from '../src/api/dealMock';
import { createSalesApi, salesPaths } from '../src/api/sales';
import { holdDays, holdProblem, partOrderNumber, payDetailsMessage, payState, paymentMessage, quotationActions, safePaymentUrl } from '../src/lib/deal';
import { formForCustomerOf } from '../src/lib/sales';
import type { Http } from '../src/api/http';
import type { OrderRow, PaymentPart } from '../src/api/types';

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), del: on('DELETE') } as unknown as Http, calls };
}
const part = (p: Partial<PaymentPart>): PaymentPart => ({ id: 'p1', n: 1, amount: 500, status: 'pending', url: 'https://rzp.io/i/x', expiresAt: null, paidAt: null, ...p });
const row: OrderRow = {
  id: 'o9', orderNumber: 'AB-9', createdAt: '', status: 'awaiting_payment', paymentStatus: 'pending', totalAmount: 42900, items: [],
  customer: { name: 'Rahul Nair', email: '', phone: '9800000003' }, shippingAddress: null, salesPerson: 'x',
};

describe('after a quotation exists: the panel’s own requests', () => {
  test('accept, cancel, hold, resume send exactly what RV web sends', async () => {
    const { http, calls } = fakeHttp({ orderId: 'o1' });
    const api = createSalesApi(http);
    await expect(api.acceptQuotation('q/1')).resolves.toEqual({ orderId: 'o1' });
    await api.cancelQuotation('q1');
    await api.holdQuotation('q1', { until: '2026-12-10', note: '  family ' });
    await api.resumeQuotation('q1');
    expect(calls).toEqual([
      { method: 'POST', path: '/staff/sales/quotations/q%2F1/accept', body: {} },
      { method: 'POST', path: '/staff/sales/quotations/q1/cancel', body: {} },
      { method: 'POST', path: '/staff/sales/quotations/q1/hold', body: { until: '2026-12-10', note: 'family' } },
      { method: 'POST', path: '/staff/sales/quotations/q1/resume', body: {} },
    ]);
    expect(salesPaths.acceptQuotation('q1')).toBe('/staff/sales/quotations/q1/accept');
  });

  test('a payment link carries only the server’s amount, as one part; nothing else is sent', async () => {
    const { http, calls } = fakeHttp();
    const api = createDealApi(http);
    await api.requestPayment('o1', 42900);
    await api.cancelPart('o1', 'p/1');
    await api.holdOrder('o1', { until: '2026-12-10', note: '' });
    await api.resumeOrder('o1');
    await api.cancelOrder('o1');
    expect(calls).toEqual([
      { method: 'POST', path: '/staff/sales/orders/o1/payment-parts', body: { amounts: [42900] } },
      { method: 'POST', path: '/staff/sales/orders/o1/payment-parts/p%2F1/cancel', body: {} },
      { method: 'POST', path: '/staff/sales/orders/o1/hold', body: { until: '2026-12-10', note: '' } },
      { method: 'POST', path: '/staff/sales/orders/o1/resume', body: {} },
      { method: 'POST', path: '/staff/sales/orders/o1/cancel', body: {} },
    ]);
    expect(dealPaths.cancel('o1')).toBe('/staff/sales/orders/o1/cancel');
  });
});

describe('buttons follow RV web', () => {
  test('quotation: accept only when open and not waiting for a discount approval', () => {
    expect(quotationActions({ status: 'open', approval: { state: 'not_needed' } })).toEqual({ editable: true, canCancel: true, canHold: true, canAccept: true, needsApproval: false });
    expect(quotationActions({ status: 'open', approval: { state: 'approved' } }).canAccept).toBe(true);
    for (const state of ['needed', 'pending', 'rejected']) {
      expect(quotationActions({ status: 'open', approval: { state } })).toMatchObject({ canAccept: false, needsApproval: true, canCancel: true });
    }
    expect(quotationActions({ status: 'expired' })).toMatchObject({ canAccept: false, canCancel: true, canHold: true });
    for (const status of ['accepted', 'cancelled']) {
      expect(quotationActions({ status })).toEqual({ editable: false, canCancel: false, canHold: false, canAccept: false, needsApproval: false });
    }
  });

  test('order: no link once paid, closed, or a bank transfer is with accounts; cancel only while nothing is paid', () => {
    const pay = (amountToRequest: number, parts: PaymentPart[] = []) => ({ parts, amountPaid: 0, amountRequested: 0, amountToRequest });
    const open = { status: 'awaiting_payment', paymentStatus: 'pending' };
    expect(payState({ ...open, payment: pay(42900) })).toMatchObject({ canPay: true, canRequestLink: true, toRequest: 42900, canCancelOrder: true });
    // Everything is already covered by a waiting link: no second one (the server would refuse it too).
    expect(payState({ ...open, payment: pay(0, [part({})]) })).toMatchObject({ canRequestLink: false, canCancelOrder: true, liveCount: 1 });
    expect(payState({ ...open, payment: pay(100, [part({ status: 'paid' }), part({ id: 'p2', status: 'cancelled' })]) }))
      .toMatchObject({ anyPaid: true, canCancelOrder: false, canRequestLink: true, liveCount: 1 });
    expect(payState({ ...open, bankTransferPending: true, payment: pay(42900) })).toMatchObject({ transferWaiting: true, canPay: false, canRequestLink: false, canCancelOrder: false });
    expect(payState({ status: 'processing', paymentStatus: 'paid', payment: pay(0) })).toMatchObject({ paid: true, open: false, canRequestLink: false, canCancelOrder: false });
    expect(payState({ status: 'cancelled', paymentStatus: 'pending', payment: pay(42900) })).toMatchObject({ open: false, canRequestLink: false });
    // No payment figures from the server → nothing to request.
    expect(payState(open)).toMatchObject({ toRequest: 0, canRequestLink: false });
  });

  test('hold: today to 60 days on, three days out to start', () => {
    const now = new Date('2026-12-07T06:00:00Z');
    expect(holdDays(now)).toEqual({ min: '2026-12-07', max: '2027-02-05', initial: '2026-12-10' });
    expect(holdProblem('2026-12-10', now)).toBe('');
    expect(holdProblem('2026-12-06', now)).not.toBe('');
    expect(holdProblem('2027-03-01', now)).not.toBe('');
    expect(holdProblem('soon', now)).not.toBe('');
  });
});

describe('what the customer is sent', () => {
  test('the payment message is RV web’s, around the server’s link', () => {
    expect(paymentMessage({ customerName: ' Rahul Nair ', orderNumber: partOrderNumber('AB-9', 1, 2), amount: '₹500', url: 'https://rzp.io/i/x' })).toBe(
      'Hi Rahul, thank you for choosing Autobacs India.\nOrder AB-9 (payment 1 of 2) — amount payable ₹500.\nPay securely with Razorpay (UPI, card or net banking): https://rzp.io/i/x\nThis link is valid for 48 hours.',
    );
    expect(paymentMessage({ orderNumber: 'AB-9', amount: '₹1', url: 'https://x.test' })).toMatch(/^Hi there,/);
  });

  test('only an https link is ever shared', () => {
    expect(safePaymentUrl('https://rzp.io/i/x')).toBe('https://rzp.io/i/x');
    for (const bad of [null, undefined, '', 'http://rzp.io/i/x', 'javascript:alert(1)', 'https://a b']) expect(safePaymentUrl(bad)).toBeNull();
  });

  test('bank details message matches the server’s lines', () => {
    const d = { method: 'bank' as const, bank: { accountName: 'Roavion', accountNumber: '123', ifsc: 'HDFC0001', bankName: '' }, upiId: '', hasQr: false, note: 'Mention the order number', setBy: '', setAt: null };
    expect(payDetailsMessage({ orderNumber: 'AB-9', totalAmount: 42900, customer: { name: 'Rahul' } }, d, '₹42,900')).toBe([
      'Hi Rahul, thank you for your order AB-9. Amount to pay: ₹42,900.', '', 'Pay by bank transfer (NEFT / RTGS / IMPS):',
      'Account name: Roavion', 'Account number: 123', 'IFSC: HDFC0001', '', 'Mention the order number', '',
      'After paying, please send us the payment screenshot or the UTR / transaction number.',
    ].join('\n'));
  });

  test('"new order for this customer" copies the customer and address, never items or prices', () => {
    const f = formForCustomerOf({ customer: { name: 'Rahul', phone: '98', email: '' }, shippingAddress: { city: 'Thrissur', state: 'Kerala' } });
    expect(f.customer).toEqual({ name: 'Rahul', email: '', phone: '98', alternatePhone: '' });
    expect(f.address).toMatchObject({ city: 'Thrissur', state: 'Kerala', addressLine1: '' });
    expect(f.lines).toEqual([]);
    expect(f.saleType).toBe('');
  });
});

describe('the demo server', () => {
  test('a second link for the same amount is refused; cancelling frees it', async () => {
    const api = createMockDealApi();
    expect(mockSellingOrder(row).payment).toMatchObject({ amountToRequest: 42900, parts: [] });
    await api.requestPayment('o9', 42900);
    const after = mockSellingOrder(row).payment!;
    expect(after.amountToRequest).toBe(0);
    expect(payState({ ...row, payment: after }).canRequestLink).toBe(false);
    await expect(api.requestPayment('o9', 42900)).rejects.toThrow(/add up/);
    await api.cancelPart('o9', after.parts[0].id);
    expect(mockSellingOrder(row).payment!.amountToRequest).toBe(42900);
    await api.cancelOrder('o9');
    expect(mockSellingOrder(row).status).toBe('cancelled');
    await expect(api.cancelOrder('o9')).rejects.toThrow();
  });
});
