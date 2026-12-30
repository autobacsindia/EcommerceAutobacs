import { ApiError } from '../src/api/http';
import {
  extraAskProblem, newReceivedFields, newReceivedProblem, type ExtraAsk, type ReceivedEdit,
} from '../src/api/orderMoney';
import { createMockOrderMoneyApi } from '../src/api/orderMoneyMock';
import '../src/api/moneyMock';
import { mayCollect } from '../src/orders/ExtraCollect';
import { createSendOnce } from '../src/orders/sendOnce';
import { fakeHttp } from './helpers/fakeMoneyHttp';

jest.mock('react-native', () => ({ View: 'View', Share: { share: jest.fn() } }));
jest.mock('../src/ui', () => ({})); jest.mock('../src/ui/Attachments', () => ({})); jest.mock('../src/ui/DateField', () => ({}));
jest.mock('../src/orders/moneyParts', () => ({})); jest.mock('../src/settings/lockRules', () => ({})); jest.mock('../src/theme', () => ({}));
jest.mock('../src/api', () => ({}));

const ask: ExtraAsk = { amount: ' 900 ', reason: ' Hardwire kit ', confirmed: true };
const got: ReceivedEdit = { rev: 0, amount: '700', purpose: 'delivery', lineId: '', reason: 'Paid by UPI', receivedOn: '2026-12-28', reference: '', proof: [{ uri: 'a', mimeType: 'image/png' }] };

test('asking: the web’s route and body, and the same key for every press', async () => {
  const { calls, api } = fakeHttp({ extra: {} });
  await api.askExtra('o1', ask, 'form-1');
  await api.askExtra('o1', ask, 'form-1');
  expect(calls[0]).toEqual({ method: 'POST', path: '/staff/orders/o1/extra-charges', body: { amount: 900, reason: 'Hardwire kit', customerConfirmed: true, clientKey: 'form-1' } });
  expect(calls[1]).toEqual(calls[0]);
});

test('asking is blocked until the amount, reason and the customer’s yes are there', () => {
  expect(extraAskProblem({ ...ask, amount: '0' })).not.toBe('');
  expect(extraAskProblem({ ...ask, reason: 'abc' })).toMatch('reason');
  expect(extraAskProblem({ ...ask, confirmed: false })).toMatch('customer has agreed');
  expect(extraAskProblem(ask)).toBe('');
});

test('money received: needs what it was for and a screenshot; never sends rev or an empty reference', () => {
  expect(newReceivedProblem({ ...got, purpose: '' }, [], '2026-12-29')).toMatch('what this payment was for');
  expect(newReceivedProblem({ ...got, proof: [] }, [], '2026-12-29')).toMatch('screenshot');
  expect(newReceivedProblem({ ...got, receivedOn: '2026-12-30' }, [], '2026-12-29')).not.toBe('');
  expect(newReceivedProblem(got, [], '2026-12-29')).toBe('');
  const fields = Object.fromEntries(newReceivedFields(got, 'form-2'));
  expect(fields).toEqual({ amount: '700', purpose: 'delivery', reason: 'Paid by UPI', receivedOn: '2026-12-28', clientKey: 'form-2' });
});

test('link, cancel, bank transfer and refunds use the web’s routes', async () => {
  const { calls, api } = fakeHttp({ extra: {} });
  await api.sendExtraLink('x 1');
  await api.cancelExtra('x1');
  await api.recordExtraTransfer('x1', 900, { reference: ' UTR1 ', paidOn: '2026-12-28', note: '' }, []);
  await api.refundExtraByRazorpay('x1');
  await api.refundExtraOutside('x1', { offlineMethod: 'upi', reference: ' R9 ', paidAt: '2026-12-29' });
  expect(calls.map((c) => c.path)).toEqual(['/staff/extra-charges/x%201/payment-link', '/staff/extra-charges/x1/cancel', '/staff/extra-charges/x1/bank-transfer', '/staff/extra-charges/x1/refund', '/staff/extra-charges/x1/refund']);
  expect([...(calls[2].body as FormData).entries()]).toEqual([['amount', '900'], ['reference', 'UTR1'], ['paidOn', '2026-12-28']]);
  expect(calls[3].body).toEqual({});
  expect(calls[4].body).toEqual({ method: 'offline', offlineMethod: 'upi', reference: 'R9', paidAt: '2026-12-29' });
});

test('a button shows only when the server says so; only Razorpay money goes back by Razorpay', () => {
  expect(mayCollect({}, 'link')).toBe(false);
  expect(mayCollect({ can: { sendLink: true } }, 'link')).toBe(true);
  expect(mayCollect({ can: { refund: true }, paidVia: 'bank_transfer' }, 'refund')).toBe(false);
  expect(mayCollect({ can: { refund: true }, paidVia: 'bank_transfer' }, 'refundOutside')).toBe(true);
  expect(mayCollect({ can: { refund: true }, paidVia: 'razorpay' }, 'refund')).toBe(true);
  expect(mayCollect({ can: { decide: true } }, 'refundOutside')).toBe(false);
});

test('two presses at once send one refund, and a second refund is refused', async () => {
  const api = createMockOrderMoneyApi();
  const once = createSendOnce();
  const send = jest.fn(() => api.refundExtraByRazorpay('xe4'));
  const [a, b] = await Promise.all([once.send(send, async () => {}), once.send(send, async () => {})]);
  expect([a.kind, b.kind]).toEqual(['done', 'busy']);
  expect(send).toHaveBeenCalledTimes(1);
  await expect(api.refundExtraByRazorpay('xe4')).rejects.toBeInstanceOf(ApiError);
});

test('the same form sent twice makes one extra', async () => {
  const api = createMockOrderMoneyApi();
  const before = (await api.orderExtras('o1')).extras.length;
  await api.askExtra('o1', ask, 'form-3');
  await api.askExtra('o1', ask, 'form-3');
  expect((await api.orderExtras('o1')).extras.length).toBe(before + 1);
});
