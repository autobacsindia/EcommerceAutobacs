import { createDealApi, dealPaths } from '../src/api/deal';
import { createMockDealApi, mockSellingOrder } from '../src/api/dealMock';
import { createSalesApi, salesPaths } from '../src/api/sales';
import {
  carkartStep, cleanAmount, evenSplit, holdDays, holdProblem, partOrderNumber, payDetailsDraft, payDetailsFields, payDetailsMessage, payDetailsProblem, payState,
  paymentMessage, quotationActions, quotationChip, safePaymentUrl, splitCheck, transferFields, transferProblem,
} from '../src/lib/deal';
import { formForCustomerOf } from '../src/lib/sales';
import type { Http } from '../src/api/http';
import type { OrderRow, PaymentPart } from '../src/api/types';

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  const upload = async (path: string, form: unknown) => { calls.push({ method: 'UPLOAD', path, body: (form as { parts: unknown[] }).parts }); return answer; };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), del: on('DELETE'), upload, authHeader: async () => ({ Authorization: 'Bearer t' }) } as unknown as Http, calls };
}
/** Records what a multipart save carries (a phone file is `{ uri, name, type }`). */
class FakeForm { parts: [string, unknown][] = []; append(k: string, v: unknown) { this.parts.push([k, v]); } }
(globalThis as unknown as { FormData: unknown }).FormData = FakeForm;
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

  test('a payment link carries only its amounts; nothing else is sent', async () => {
    const { http, calls } = fakeHttp();
    const api = createDealApi({ http });
    await api.requestPayment('o1', [42900]);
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
    await api.requestPayment('o9', [42900]);
    const after = mockSellingOrder(row).payment!;
    expect(after.amountToRequest).toBe(0);
    expect(payState({ ...row, payment: after }).canRequestLink).toBe(false);
    await expect(api.requestPayment('o9', [42900])).rejects.toThrow(/add up/);
    await api.cancelPart('o9', after.parts[0].id);
    expect(mockSellingOrder(row).payment!.amountToRequest).toBe(42900);
    await api.cancelOrder('o9');
    expect(mockSellingOrder(row).status).toBe('cancelled');
    await expect(api.cancelOrder('o9')).rejects.toThrow();
  });
});

describe('splitting a payment into several links', () => {
  test('"split evenly" is RV web’s: whole rupees, the last part takes the rest', () => {
    expect(evenSplit(42900, 1)).toEqual([42900]);
    expect(evenSplit(42900, 2)).toEqual([21450, 21450]);
    expect(evenSplit(100000, 3)).toEqual([33333, 33333, 33334]);
    expect(evenSplit(1000.5, 4)).toEqual([250, 250, 250, 250.5]);
    for (const n of [2, 3, 4]) expect(splitCheck(99999.99, evenSplit(99999.99, n).map(String)).ok).toBe(true);
  });

  test('the phone’s sum is a check only: the button is on only when it comes to the server’s amount', () => {
    expect(splitCheck(42900, ['42900'])).toEqual({ values: [42900], left: 0, invalid: false, ok: true });
    expect(splitCheck(42900, ['20000', '22900'])).toMatchObject({ values: [20000, 22900], left: 0, ok: true });
    expect(splitCheck(42900, ['20000', '20000'])).toMatchObject({ left: 2900, ok: false });
    expect(splitCheck(42900, ['30000', '20000'])).toMatchObject({ left: -7100, ok: false });
    // Paise are compared as whole numbers (0.1 + 0.2 is not 0.3 in floats).
    expect(splitCheck(0.3 + 2, ['1.1', '1.2'])).toMatchObject({ left: 0, ok: true });
    // An empty box, a part under ₹1, a non-number, or more than ten parts: nothing is sent.
    expect(splitCheck(42900, ['42900', ''])).toMatchObject({ invalid: true, ok: false });
    expect(splitCheck(42900, ['42899.5', '0.5'])).toMatchObject({ left: 0, invalid: true, ok: false });
    expect(splitCheck(42900, ['1.2.3'])).toMatchObject({ invalid: true, ok: false });
    expect(splitCheck(11, Array.from({ length: 11 }, () => '1'))).toMatchObject({ left: 0, invalid: true, ok: false });
    expect(cleanAmount('₹ 1,20,000.50abc')).toBe('120000.50');
  });

  test('several parts go as one request, exactly RV web’s body', async () => {
    const { http, calls } = fakeHttp();
    await createDealApi({ http }).requestPayment('o1', [20000, 22900]);
    expect(calls).toEqual([{ method: 'POST', path: '/staff/sales/orders/o1/payment-parts', body: { amounts: [20000, 22900] } }]);
  });

  test('the demo server adds the parts up itself and makes nothing when they do not match', async () => {
    const api = createMockDealApi();
    const r: OrderRow = { ...row, id: 'o-split' };
    mockSellingOrder(r);
    await expect(api.requestPayment('o-split', [20000, 20000])).rejects.toThrow(/add up/);
    expect(mockSellingOrder(r).payment!.parts).toEqual([]);
    await api.requestPayment('o-split', [20000, 22900]);
    const p = mockSellingOrder(r).payment!;
    expect(p.parts.map((x) => [x.n, x.amount, x.status])).toEqual([[1, 20000, 'pending'], [2, 22900, 'pending']]);
    expect(p.amountToRequest).toBe(0);
    // One link cancelled: only that amount can be asked again.
    await api.cancelPart('o-split', p.parts[1].id);
    expect(mockSellingOrder(r).payment!.amountToRequest).toBe(22900);
    await expect(api.requestPayment('o-split', [42900])).rejects.toThrow(/add up/);
  });
});

describe('bank / GPay QR / other pay details', () => {
  const bank = { accountName: ' Roavion Automotive ', accountNumber: '1234 5678 9012', ifsc: ' hdfc0001234 ', bankName: '' };
  const empty = { accountName: '', accountNumber: '', ifsc: '', bankName: '' };

  test('the fields are exactly RV web’s, per method', () => {
    expect(payDetailsFields({ method: 'bank', bank, upiId: 'x@ok', note: ' Mention the order ' })).toEqual([
      ['method', 'bank'],
      ['bank', JSON.stringify({ accountName: ' Roavion Automotive ', accountNumber: '123456789012', ifsc: 'HDFC0001234', bankName: '' })],
      ['note', 'Mention the order'],
    ]);
    // QR: the UPI ID always goes (even empty); bank details only when something is typed.
    expect(payDetailsFields({ method: 'upi_qr', bank: empty, upiId: ' autobacs@okhdfcbank ', note: '' })).toEqual([['method', 'upi_qr'], ['upiId', 'autobacs@okhdfcbank'], ['note', '']]);
    expect(payDetailsFields({ method: 'upi_qr', bank, upiId: '', note: '' }).map(([k]) => k)).toEqual(['method', 'bank', 'upiId', 'note']);
    // Other: only the note — never bank details left over from another choice.
    expect(payDetailsFields({ method: 'other', bank, upiId: 'x@ok', note: 'Cash at our Kochi office' })).toEqual([['method', 'other'], ['note', 'Cash at our Kochi office']]);
  });

  test('nothing is sent with a required box empty', () => {
    const noQr = { picked: false, saved: false };
    expect(payDetailsProblem({ method: 'bank', bank, upiId: '', note: '' }, noQr)).toBe('');
    expect(payDetailsProblem({ method: 'bank', bank: { ...bank, ifsc: ' ' }, upiId: '', note: '' }, noQr)).not.toBe('');
    expect(payDetailsProblem({ method: 'upi_qr', bank: empty, upiId: '', note: '' }, noQr)).toBe('Attach the GPay / UPI QR image.');
    expect(payDetailsProblem({ method: 'upi_qr', bank: empty, upiId: '', note: '' }, { picked: true, saved: false })).toBe('');
    expect(payDetailsProblem({ method: 'upi_qr', bank: empty, upiId: '', note: '' }, { picked: false, saved: true })).toBe('');
    expect(payDetailsProblem({ method: 'other', bank: empty, upiId: '', note: 'ok' }, noQr)).not.toBe('');
    expect(payDetailsProblem({ method: 'other', bank: empty, upiId: '', note: 'Cash' }, noQr)).toBe('');
  });

  test('the form starts from what the server has saved', () => {
    expect(payDetailsDraft(null)).toEqual({ method: 'bank', bank: empty, upiId: '', note: '' });
    const saved = { method: 'upi_qr' as const, bank: null, upiId: 'a@ok', hasQr: true, note: 'n', setBy: 'A', setAt: null };
    expect(payDetailsDraft(saved)).toEqual({ method: 'upi_qr', bank: empty, upiId: 'a@ok', note: 'n' });
  });

  test('the save is one multipart POST: the fields, and the QR picture as `qr` only when one was chosen', async () => {
    const { http, calls } = fakeHttp();
    const api = createDealApi({ http });
    await api.savePayDetails('o/1', [['method', 'other'], ['note', 'Cash']], null);
    await api.savePayDetails('o1', [['method', 'upi_qr'], ['upiId', ''], ['note', '']], { uri: 'file:///qr.jpg', mimeType: 'image/jpeg', name: 'our qr.jpg' });
    expect(calls).toEqual([
      { method: 'UPLOAD', path: '/staff/sales/orders/o%2F1/pay-details', body: [['method', 'other'], ['note', 'Cash']] },
      { method: 'UPLOAD', path: '/staff/sales/orders/o1/pay-details', body: [['method', 'upi_qr'], ['upiId', ''], ['note', ''], ['qr', { name: 'our-qr.jpg', type: 'image/jpeg', bytes: expect.any(Function) }]] },
    ]);
    expect(api.payDetailsQrUrl('o1')).toBe('/api/v1/staff/sales/orders/o1/pay-details/qr');
  });

  test('the payment request PDF is read with the app’s login', async () => {
    const { http } = fakeHttp();
    const downloadPdf = jest.fn(async () => 'file:///cache/x.pdf');
    const api = createDealApi({ http, baseUrl: 'https://api.test/api/v1', downloadPdf });
    await expect(api.paymentRequestPdf({ id: 'o1', orderNumber: 'AB/9' })).resolves.toBe('file:///cache/x.pdf');
    expect(downloadPdf).toHaveBeenCalledWith('https://api.test/api/v1/staff/sales/orders/o1/payment-request', { Authorization: 'Bearer t' }, 'payment-request-AB-9.pdf');
  });

  test('the demo server checks the details and shows them only after saving', async () => {
    const api = createMockDealApi();
    const r: OrderRow = { ...row, id: 'o-details' };
    expect(payState(mockSellingOrder(r))).toMatchObject({ nothingChosen: true, canRecordTransfer: true });
    await expect(api.savePayDetails('o-details', payDetailsFields({ method: 'bank', bank: { ...bank, ifsc: 'BAD' }, upiId: '', note: '' }), null)).rejects.toThrow(/IFSC/);
    await expect(api.savePayDetails('o-details', [['method', 'upi_qr'], ['upiId', ''], ['note', '']], null)).rejects.toThrow(/QR/);
    expect(mockSellingOrder(r).payDetails).toBeNull();
    await api.savePayDetails('o-details', payDetailsFields({ method: 'bank', bank, upiId: '', note: '' }), null);
    expect(mockSellingOrder(r).payDetails).toMatchObject({ method: 'bank', bank: { accountNumber: '123456789012', ifsc: 'HDFC0001234' }, hasQr: false });
    expect(payState(mockSellingOrder(r)).nothingChosen).toBe(false);
  });
});

describe('customer already paid — attach the receipt', () => {
  const now = new Date('2026-12-07T06:00:00Z');
  const draft = { reference: ' HDFCN52026120712345 ', paidOn: '2026-12-06', note: '' };

  test('the amount is the server’s order total, straight back; `note` only when typed; never `slipRead`', () => {
    expect(transferFields(42900, draft)).toEqual([['amount', '42900'], ['reference', 'HDFCN52026120712345'], ['paidOn', '2026-12-06']]);
    expect(transferFields(42900.5, { ...draft, note: ' company account ' })).toEqual([
      ['amount', '42900.5'], ['reference', 'HDFCN52026120712345'], ['paidOn', '2026-12-06'], ['note', 'company account'],
    ]);
  });

  test('a receipt, a reference and a date not in the future are needed before sending', () => {
    expect(transferProblem(draft, 1, now)).toBe('');
    expect(transferProblem(draft, 0, now)).toBe('Add the payment screenshot or receipt from the customer.');
    expect(transferProblem({ ...draft, reference: '  ' }, 1, now)).not.toBe('');
    expect(transferProblem({ ...draft, reference: 'x'.repeat(41) }, 1, now)).not.toBe('');
    expect(transferProblem({ ...draft, paidOn: '' }, 1, now)).not.toBe('');
    expect(transferProblem({ ...draft, paidOn: '2026-12-07' }, 1, now)).toBe('');
    expect(transferProblem({ ...draft, paidOn: '2026-12-08' }, 1, now)).toMatch(/future/);
  });

  test('one multipart POST: the fields, then each receipt (photo or PDF) as `proof`', async () => {
    const { http, calls } = fakeHttp();
    await createDealApi({ http }).recordBankTransfer('o1', transferFields(42900, draft), [
      { uri: 'file:///a.jpg', mimeType: 'image/jpeg', name: 'shot.jpg' }, { uri: 'file:///b.pdf', mimeType: 'application/pdf', name: 'receipt.pdf' },
    ]);
    expect(calls).toEqual([{
      method: 'UPLOAD', path: '/staff/sales/orders/o1/bank-transfer',
      body: [['amount', '42900'], ['reference', 'HDFCN52026120712345'], ['paidOn', '2026-12-06'],
        ['proof', { name: 'shot.jpg', type: 'image/jpeg', bytes: expect.any(Function) }], ['proof', { name: 'receipt.pdf', type: 'application/pdf', bytes: expect.any(Function) }]],
    }]);
  });

  test('only while unpaid and no link has been paid', () => {
    const open = { status: 'awaiting_payment', paymentStatus: 'pending' };
    const pay = (parts: PaymentPart[]) => ({ parts, amountPaid: 0, amountRequested: 0, amountToRequest: 0 });
    expect(payState({ ...open, payment: pay([part({})]) }).canRecordTransfer).toBe(true);
    expect(payState({ ...open, payment: pay([part({ status: 'paid' })]) }).canRecordTransfer).toBe(false);
    expect(payState({ ...open, bankTransferPending: true, payment: pay([]) }).canRecordTransfer).toBe(false);
    expect(payState({ status: 'processing', paymentStatus: 'paid' }).canRecordTransfer).toBe(false);
    // "How will the customer pay?" is asked only when nothing is chosen yet.
    expect(payState({ ...open, payment: pay([]) }).nothingChosen).toBe(true);
    expect(payState({ ...open, payment: pay([part({ status: 'cancelled' })]) }).nothingChosen).toBe(false);
  });

  test('the demo server: wrong amount refused; recording stops the links and waits for accounts; no second record', async () => {
    const api = createMockDealApi();
    const r: OrderRow = { ...row, id: 'o-transfer' };
    mockSellingOrder(r);
    const file = [{ uri: 'file:///a.jpg', mimeType: 'image/jpeg' }];
    await api.requestPayment('o-transfer', [42900]);
    await expect(api.recordBankTransfer('o-transfer', transferFields(100, draft), file)).rejects.toThrow(/full order amount/);
    await expect(api.recordBankTransfer('o-transfer', transferFields(42900, { ...draft, reference: 'abc' }), file)).rejects.toThrow(/UTR/);
    expect(mockSellingOrder(r).bankTransferPending).toBe(false);
    await api.recordBankTransfer('o-transfer', transferFields(42900, draft), file);
    const o = mockSellingOrder(r);
    expect(o.payment!.parts[0]).toMatchObject({ status: 'cancelled', url: null });
    expect(payState(o)).toMatchObject({ transferWaiting: true, canPay: false, canRequestLink: false, canRecordTransfer: false, paid: false });
    await expect(api.recordBankTransfer('o-transfer', transferFields(42900, draft), file)).rejects.toThrow(/already waiting/);
    await expect(api.requestPayment('o-transfer', [42900])).rejects.toThrow(/paid or closed/);
  });
});

describe('a Carkart request', () => {
  const p = (unclaimed: boolean, shared: boolean) => ({ unclaimed, shared });
  const q = (partner: { unclaimed: boolean; shared: boolean } | null, status = 'open', state = 'not_needed') => ({ status, partner, approval: { state } });
  test('take it, get a discount approved, share it — in that order', () => {
    expect(carkartStep(q(p(true, false)))).toBe('take');
    expect(carkartStep(q(p(true, false), 'expired'))).toBe('take');
    expect(carkartStep(q(p(true, false), 'cancelled'))).toBeNull();
    expect(carkartStep(q(p(false, false), 'open', 'pending'))).toBe('approval');
    expect(carkartStep(q(p(false, false), 'open', 'approved'))).toBe('share');
    expect(carkartStep(q(p(false, true)))).toBe('shared');
    expect(carkartStep(q(p(false, false), 'expired'))).toBeNull();
    expect(carkartStep(q(null))).toBeNull();
  });
  test('its chip says the buyer cannot see it yet', () => {
    expect(quotationChip(q(p(true, false)))?.label).toBe('New request');
    expect(quotationChip(q(p(false, false)))?.label).toBe('Not shared with the buyer yet');
    expect(quotationChip(q(p(false, true)))).toBeNull();
    expect(quotationChip(q(null))).toBeNull();
  });
  test('the requests', async () => {
    expect(salesPaths.carkart('a/b', 'claim')).toBe('/staff/sales/quotations/a%2Fb/claim');
    expect(salesPaths.carkart('x', 'share')).toBe('/staff/sales/quotations/x/share');
  });
});
