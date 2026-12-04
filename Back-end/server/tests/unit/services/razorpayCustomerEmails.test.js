/**
 * Where Razorpay events enqueue the new customer emails (razorpayService):
 *   refundPayment          → "refund started" (not for returns, extra charges, or an
 *                            instant refund already processed)
 *   handlePaymentFailure   → "payment didn't go through" (storefront orders only,
 *                            only while unpaid)
 * The sends themselves and their idempotency are covered in customerUpdateEmails.test.js.
 */

import { jest } from '@jest/globals';

process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'test_secret_key_1234567890abcdef';

const refundCalls = [];
let nextRefund = { id: 'rfnd_1', status: 'pending', amount: 425000 };
// What Razorpay holds: every refund it created, by payment (for fetchMultipleRefund).
const gatewayRefunds = [];
// The refund is created at Razorpay but its reply never reaches us (timeout).
let loseReply = false;
let listFails = false;
// A plain class, not jest.fn: jest.config resetMocks would wipe an implementation.
jest.unstable_mockModule('razorpay', () => ({
  default: class MockRazorpay {
    constructor() {
      this.payments = {
        refund: async (id, opts) => {
          refundCalls.push({ id, opts });
          if (nextRefund instanceof Error) throw nextRefund;
          const made = { ...nextRefund, payment_id: id, notes: opts.notes };
          gatewayRefunds.push(made);
          if (loseReply) throw new Error('ETIMEDOUT');
          return made;
        },
        fetchMultipleRefund: async (id, { count = 10, skip = 0 } = {}) => {
          if (listFails) throw new Error('ECONNRESET');
          const items = gatewayRefunds.filter((r) => r.payment_id === id).slice(skip, skip + count);
          return { count: items.length, items };
        },
      };
    }
  },
}));

const paymentFailed = [];
const refundStarted = [];
jest.unstable_mockModule('../../../services/orderStatusEmailService.js', () => {
  const enqueuePaymentFailedEmail = (orderId) => { paymentFailed.push(String(orderId)); };
  const enqueueRefundStartedEmail = (orderId, refundId, amount) => { refundStarted.push({ orderId, refundId, amount }); };
  const enqueueParcelStepEmail = () => {};
  const enqueueRefundProcessedEmail = () => {};
  const emailOrderStatusUpdate = async () => ({ status: 'sent' });
  return {
    enqueuePaymentFailedEmail, enqueueRefundStartedEmail, enqueueParcelStepEmail, emailOrderStatusUpdate,
    enqueueRefundProcessedEmail, paymentFailedEmailDelayMs: () => 0,
    notificationKey: () => '', stillRelevant: () => true,
    default: { enqueuePaymentFailedEmail, enqueueRefundStartedEmail, enqueueParcelStepEmail, emailOrderStatusUpdate },
  };
});

let orderDoc = null;
const saved = [];
jest.unstable_mockModule('../../../repositories/orderRepository.js', () => ({
  default: {
    findById: async () => orderDoc,
    save: async (o) => { saved.push(o); return o; },
    markPaymentUnsuccessfulIfUnpaid: async (id, paymentStatus) => {
      if (orderDoc.status !== 'awaiting_payment' || orderDoc.paymentStatus === 'paid') return null;
      orderDoc.paymentStatus = paymentStatus;
      saved.push(orderDoc);
      return orderDoc;
    },
  },
}));
jest.unstable_mockModule('../../../repositories/paymentRepository.js', () => ({
  default: { findByGatewayPaymentId: async () => null, save: async (p) => p },
}));
jest.unstable_mockModule('../../../services/leadSyncService.js', () => ({
  default: { safeSync: async () => {}, upsertFromOrder: async () => {} },
}));

const { default: razorpayService } = await import('../../../services/razorpayService.js');

beforeEach(() => {
  refundCalls.length = 0;
  gatewayRefunds.length = 0;
  loseReply = false;
  listFails = false;
  paymentFailed.length = 0;
  refundStarted.length = 0;
  saved.length = 0;
  nextRefund = { id: 'rfnd_1', status: 'pending', amount: 425000 };
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });

describe('refundPayment → refund started email', () => {
  it('a cancellation refund enqueues one email with the amount in rupees', async () => {
    await razorpayService.refundPayment('pay_1', 425000, { orderId: 'o1' });
    expect(refundStarted).toEqual([{ orderId: 'o1', refundId: 'rfnd_1', amount: 4250 }]);
  });

  it('a partial-cancellation refund enqueues too', async () => {
    nextRefund = { id: 'rfnd_2', status: 'pending', amount: 50000 };
    await razorpayService.refundPayment('pay_1', 50000, { orderId: 'o1', cancellationId: 'c1' });
    expect(refundStarted).toEqual([{ orderId: 'o1', refundId: 'rfnd_2', amount: 500 }]);
  });

  it('not for a return refund (its own email), an extra charge, or no order', async () => {
    await razorpayService.refundPayment('pay_1', 1000, { orderId: 'o1', returnId: 'r1' });
    await razorpayService.refundPayment('pay_1', 1000, { orderId: 'o1', extraChargeId: 'x1' });
    await razorpayService.refundPayment('pay_1', 1000, {});
    expect(refundCalls).toHaveLength(3);
    expect(refundStarted).toHaveLength(0);
  });

  it('not for an instant refund already processed (the refund-processed email follows)', async () => {
    nextRefund = { id: 'rfnd_3', status: 'processed', amount: 1000 };
    await razorpayService.refundPayment('pay_1', 1000, { orderId: 'o1' });
    expect(refundStarted).toHaveLength(0);
  });

  it('a refund Razorpay rejected enqueues nothing', async () => {
    nextRefund = new Error('BAD_REQUEST_ERROR: amount exceeds');
    await expect(razorpayService.refundPayment('pay_1', 1000, { orderId: 'o1' })).rejects.toThrow(/Razorpay refused the refund \(Razorpay said: BAD_REQUEST_ERROR: amount exceeds\)/);
    expect(refundStarted).toHaveLength(0);
  });
});

/*
  Regression (2026-12-03): Razorpay created a partial refund, the reply was lost, the
  record went to "failed", and Retry sent a SECOND partial refund — Razorpay only
  refuses refunds over the captured amount. A retry must adopt the first one.
*/
describe('refundPayment → one refund per record, even when the reply is lost', () => {
  it.each([['cancellationId', 'c1'], ['returnId', 'r1'], ['extraChargeId', 'x1']])('%s: retry adopts the refund instead of making another', async (key, value) => {
    nextRefund = { id: 'rfnd_lost', status: 'pending', amount: 50000 };
    loseReply = true;
    await expect(razorpayService.refundPayment('pay_1', 50000, { orderId: 'o1', [key]: value })).rejects.toThrow(/ETIMEDOUT/);
    expect(gatewayRefunds).toHaveLength(1); // the money did go

    loseReply = false;
    nextRefund = { id: 'rfnd_second', status: 'pending', amount: 50000 };
    const retry = await razorpayService.refundPayment('pay_1', 50000, { orderId: 'o1', [key]: value });
    expect(retry).toMatchObject({ refundId: 'rfnd_lost', adopted: true });
    expect(refundCalls).toHaveLength(1);
    expect(gatewayRefunds).toHaveLength(1);
  });

  it('a different cancellation on the same payment still refunds', async () => {
    await razorpayService.refundPayment('pay_1', 50000, { orderId: 'o1', cancellationId: 'c1' });
    nextRefund = { id: 'rfnd_c2', status: 'pending', amount: 30000 };
    const second = await razorpayService.refundPayment('pay_1', 30000, { orderId: 'o1', cancellationId: 'c2' });
    expect(second.refundId).toBe('rfnd_c2');
    expect(refundCalls).toHaveLength(2);
  });

  it('a FAILED refund at Razorpay is not adopted', async () => {
    gatewayRefunds.push({ id: 'rfnd_dead', status: 'failed', payment_id: 'pay_1', notes: { cancellationId: 'c1' } });
    const res = await razorpayService.refundPayment('pay_1', 50000, { orderId: 'o1', cancellationId: 'c1' });
    expect(res.refundId).toBe('rfnd_1');
    expect(refundCalls).toHaveLength(1);
  });

  it('when Razorpay cannot be asked, nothing is refunded (the record stays retryable)', async () => {
    listFails = true;
    await expect(razorpayService.refundPayment('pay_1', 50000, { orderId: 'o1', cancellationId: 'c1' })).rejects.toThrow(/nothing was refunded/);
    expect(refundCalls).toHaveLength(0);
  });

  it('finds a match beyond the first page of refunds', async () => {
    for (let i = 0; i < 120; i += 1) gatewayRefunds.push({ id: `r${i}`, status: 'processed', payment_id: 'pay_1', notes: { cancellationId: `old${i}` } });
    gatewayRefunds.push({ id: 'rfnd_late', status: 'processed', payment_id: 'pay_1', notes: { cancellationId: 'c9' } });
    const res = await razorpayService.refundPayment('pay_1', 1000, { orderId: 'o1', cancellationId: 'c9' });
    expect(res).toMatchObject({ refundId: 'rfnd_late', adopted: true });
    expect(refundCalls).toHaveLength(0);
  });
});

describe('handlePaymentFailure → payment failed email', () => {
  const failed = (orderId = 'o1') => ({ id: 'pay_x', notes: { orderId }, error_description: 'Card declined' });

  it('a storefront order awaiting payment enqueues the email', async () => {
    orderDoc = { _id: 'o1', source: 'web', status: 'awaiting_payment', paymentStatus: 'pending' };
    await razorpayService.handlePaymentFailure(failed());
    expect(orderDoc.paymentStatus).toBe('failed');
    expect(paymentFailed).toEqual(['o1']);
  });

  it('every failed attempt asks again — the job id and the stamp make it one email', async () => {
    orderDoc = { _id: 'o1', source: 'web', status: 'awaiting_payment', paymentStatus: 'failed' };
    await razorpayService.handlePaymentFailure(failed());
    await razorpayService.handlePaymentFailure(failed());
    expect(paymentFailed).toEqual(['o1', 'o1']);
  });

  it('a sales-panel order is left to the salesperson', async () => {
    orderDoc = { _id: 'o2', source: 'offline', status: 'awaiting_payment', paymentStatus: 'pending' };
    await razorpayService.handlePaymentFailure(failed('o2'));
    expect(paymentFailed).toHaveLength(0);
  });

  it('an order already paid is not told its payment failed', async () => {
    orderDoc = { _id: 'o3', source: 'web', status: 'processing', paymentStatus: 'paid' };
    await razorpayService.handlePaymentFailure(failed('o3'));
    expect(paymentFailed).toHaveLength(0);
    expect(saved).toHaveLength(0);
  });
});
