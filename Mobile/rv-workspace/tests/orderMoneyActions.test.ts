import { bankFormBody, bankFormProblem, createOrderMoneyApi, orderMoneyPaths, razorpayCheckText, type BankForm } from '../src/api/orderMoney';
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
