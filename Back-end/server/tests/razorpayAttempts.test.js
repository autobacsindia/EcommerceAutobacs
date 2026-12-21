/**
 * A customer who presses Retry opens a new Razorpay order, but the earlier payment can
 * still complete. Every attempt is remembered and asked about (audit 2026-12-21, H-4).
 * Real database and transactions; only Razorpay's API is stubbed.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import { useTransactionalDb } from './helpers/replicaSet.js';

process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'rzp_test_secret';
delete process.env.REDIS_URL;

import User from '../models/User.js';
import Order from '../models/Order.js';
import Payment from '../models/Payment.js';
import { MAX_ATTEMPTS_CHECKED, razorpayAttemptIds, rememberRazorpayAttempt } from '../utils/razorpayAttempts.js';

jest.setTimeout(180000);

let razorpayService;
let reconcileStuckPayments;

async function seedOrder({ attempts = ['order_1', 'order_2'], total = 1000, ...over } = {}) {
  const user = await User.create({ name: 'U', email: `u${Math.random()}@x.com`, passwordHash: 'x' });
  const order = await Order.create({
    user: user._id,
    items: [{ product: new mongoose.Types.ObjectId(), name: 'P', quantity: 1, price: total }],
    subtotal: total,
    totalAmount: total,
    shippingAddress: {
      fullName: 'Buyer', phone: '9999999999', addressLine1: '1 Test St',
      city: 'Mumbai', state: 'MH', postalCode: '400001', country: 'India',
    },
    paymentMethod: 'razorpay',
    status: 'awaiting_payment',
    paymentStatus: 'pending',
    razorpayOrderIds: attempts,
    razorpayOrderId: attempts.at(-1),
    ...over,
  });
  await Order.collection.updateOne({ _id: order._id }, { $set: { createdAt: new Date(Date.now() - 20 * 60 * 1000) } });
  return Order.findById(order._id);
}

const payment = (id, attempt, over = {}) => ({
  id, order_id: attempt, status: 'captured', amount: 100000, currency: 'INR', method: 'upi', ...over,
});

/** What Razorpay holds per attempt; an Error value means that call fails. */
const stubAttempts = (byAttempt) =>
  jest.spyOn(razorpayService, 'fetchOrderPayments').mockImplementation(async (id) => {
    if (byAttempt[id] instanceof Error) throw byAttempt[id];
    return byAttempt[id] || [];
  });

const read = (order) => Order.findById(order._id).lean();

beforeAll(async () => {
  await useTransactionalDb({ warmUp: true });
  await Payment.syncIndexes();
  razorpayService = (await import('../services/razorpayService.js')).default;
  ({ reconcileStuckPayments } = await import('../services/paymentReconciliationService.js'));
});
afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([Order.deleteMany({}), Payment.deleteMany({}), User.deleteMany({})]);
});

describe('remembering attempts', () => {
  it('lists newest first, and falls back to the current id on an old order', () => {
    expect(razorpayAttemptIds({ razorpayOrderIds: ['a', 'b', 'c'], razorpayOrderId: 'c' })).toEqual(['c', 'b', 'a']);
    expect(razorpayAttemptIds({ razorpayOrderId: 'a' })).toEqual(['a']);
    expect(razorpayAttemptIds({ razorpayOrderId: null })).toEqual([]);
    expect(razorpayAttemptIds(null)).toEqual([]);
  });

  it('two tabs retrying an old order at once keep both new attempts and the original', async () => {
    const order = await seedOrder({ attempts: ['order_old'] });
    await Order.collection.updateOne({ _id: order._id }, { $unset: { razorpayOrderIds: '' } });
    const [tabA, tabB] = await Promise.all([Order.findById(order._id), Order.findById(order._id)]);
    rememberRazorpayAttempt(tabA, 'order_a');
    rememberRazorpayAttempt(tabB, 'order_b');
    await tabA.save();
    await tabB.save();
    const saved = await read(order);
    expect([...saved.razorpayOrderIds].sort()).toEqual(['order_a', 'order_b', 'order_old']);
    expect(saved.razorpayOrderId).toBe('order_b');
  });
});

describe('the sweep looks at every attempt', () => {
  it('finds a late payment on attempt 1 after a Retry', async () => {
    const order = await seedOrder();
    stubAttempts({ order_1: [payment('pay_late', 'order_1')] });

    expect(await reconcileStuckPayments()).toMatchObject({ scanned: 1, recovered: 1, failed: 0 });
    expect(await read(order)).toMatchObject({ paymentStatus: 'paid', status: 'processing' });
    expect(await Payment.findOne({ gatewayPaymentId: 'pay_late' }).lean())
      .toMatchObject({ status: 'completed', gatewayOrderId: 'order_1' });
  });

  it('both attempts captured → one confirms the order, the other is recorded once for refund', async () => {
    const order = await seedOrder();
    stubAttempts({ order_1: [payment('pay_1', 'order_1')], order_2: [payment('pay_2', 'order_2')] });
    const alert = jest.spyOn(razorpayService, '_alertDuplicateCapture').mockImplementation(() => {});
    const confirmed = jest.spyOn(razorpayService, '_afterOrderPaid').mockImplementation(() => {});

    // The same stale order twice = the sweep and a Retry overlapping.
    await razorpayService.reconcileOrder(order);
    await razorpayService.reconcileOrder(order);

    const saved = await read(order);
    expect(saved.paymentStatus).toBe('paid');
    expect(saved.duplicateCaptures).toHaveLength(1);
    expect(saved.duplicateCaptures[0]).toMatchObject({ gatewayPaymentId: 'pay_1', amount: 1000, reason: 'paid_twice' });
    expect(await Payment.countDocuments({})).toBe(2);
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('a wrong-amount capture on one attempt neither confirms the order nor hides a good one', async () => {
    const order = await seedOrder();
    stubAttempts({
      order_2: [payment('pay_wrong', 'order_2', { amount: 5000 })],
      order_1: [payment('pay_good', 'order_1')],
    });
    expect(await razorpayService.reconcileOrder(order)).toMatchObject({ recovered: true, paymentId: 'pay_good' });
    const saved = await read(order);
    const main = await Payment.findById(saved.payment).lean();
    expect(main.gatewayPaymentId).toBe('pay_good');
    expect(saved.duplicateCaptures[0]).toMatchObject({ gatewayPaymentId: 'pay_wrong', amount: 50 });
  });

  it('one attempt that cannot be read does not hide a payment on another', async () => {
    const order = await seedOrder();
    stubAttempts({ order_2: new Error('timeout'), order_1: [payment('pay_1', 'order_1')] });
    expect(await razorpayService.reconcileOrder(order)).toMatchObject({ recovered: true, paymentId: 'pay_1' });
  });

  it('nothing found but one attempt unreadable → failed (unknown), never "abandoned"', async () => {
    const order = await seedOrder();
    stubAttempts({ order_1: new Error('timeout') });
    expect(await reconcileStuckPayments()).toMatchObject({ failed: 1, unresolved: 1, abandoned: 0, recovered: 0 });
    expect((await read(order)).paymentStatus).toBe('pending');
  });

  it('bounds the calls for an order with endless retries, newest first', async () => {
    const attempts = Array.from({ length: MAX_ATTEMPTS_CHECKED + 5 }, (_, i) => `order_${i}`);
    const order = await seedOrder({ attempts });
    const list = stubAttempts({});
    await razorpayService.reconcileOrder(order);
    expect(list).toHaveBeenCalledTimes(MAX_ATTEMPTS_CHECKED);
    expect(list).toHaveBeenCalledWith(attempts.at(-1));
    expect(list).not.toHaveBeenCalledWith('order_0');
  });
});

describe('a Razorpay offer used on an earlier attempt', () => {
  const stubRest = (rzpOrder) => jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
    const path = String(url);
    const body = path.includes('/orders/') ? rzpOrder
      : path.includes('/payments/') ? { id: 'pay_offer', amount: 90000, status: 'captured', offers: { items: [{ id: 'offer_1' }] } }
        : { items: [], has_more: false };
    return { ok: true, status: 200, json: async () => body };
  });
  const webhook = (order, attempt) => razorpayService.handlePaymentCaptured({
    payment: { entity: payment('pay_offer', attempt, { amount: 90000, notes: { orderId: String(order._id) } }) },
  });

  it('is accepted, checked against that attempt', async () => {
    const order = await seedOrder();
    const rest = stubRest({ amount: 100000, amount_paid: 90000, status: 'paid' });
    await webhook(order, 'order_1');
    expect(rest.mock.calls.some(([url]) => String(url).endsWith('/orders/order_1'))).toBe(true);
    expect(await read(order)).toMatchObject({ paymentStatus: 'paid', gatewayOffer: { discount: 100, amountPaid: 900 } });
  });

  it('is refused when the Razorpay order was never one of ours for this order', async () => {
    const order = await seedOrder();
    stubRest({ amount: 100000, amount_paid: 90000, status: 'paid' });
    await expect(webhook(order, 'order_someone_else')).rejects.toThrow('Amount mismatch');
    expect((await read(order)).paymentStatus).toBe('pending');
  });
});
