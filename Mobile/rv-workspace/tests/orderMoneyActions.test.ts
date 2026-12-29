import {
  bankFormBody, bankFormProblem, createOrderMoneyApi, orderMoneyPaths, paidOutsideProblem, razorpayCheckText, type BankForm, type PaidOutside,
} from '../src/api/orderMoney';
import { createMockOrderMoneyApi } from '../src/api/orderMoneyMock';
import '../src/api/moneyMock';
import { mockWorkOrder } from '../src/api/mock';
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
