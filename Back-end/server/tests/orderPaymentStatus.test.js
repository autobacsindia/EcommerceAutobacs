/**
 * Order.paymentStatus follows the money (services/orderPaymentStatusService.js).
 *
 * The production case (order of 8 Dec 2026): one item, cancelled out of stock, refunded
 * in full — and the order still read "paid", because a refund made line by line never
 * moved the payment axis. Proved here against a real database:
 *   - `refunded` only once COMPLETED refunds cover the whole capture — never for a
 *     refund that is approved, processing or failed;
 *   - a replayed webhook / a second call changes nothing;
 *   - withdrawing an offline record brings the order back to `paid`.
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';

import Order from '../models/Order.js';
import Payment from '../models/Payment.js';
import ReturnRequest from '../models/ReturnRequest.js';
import User from '../models/User.js';
import cancellationService from '../services/cancellationService.js';
import razorpayService from '../services/razorpayService.js';
import offlineRefundService from '../services/offlineRefundService.js';
import orderRepository from '../repositories/orderRepository.js';
import { settledRefundState, syncOrderPaymentStatus } from '../services/orderPaymentStatusService.js';

const ADMIN = new mongoose.Types.ObjectId();
const req = { user: { _id: ADMIN, role: 'admin' }, headers: {}, ip: '127.0.0.1', get: () => '' };

/** A paid order: Wax ₹500 ×2, Polish ₹250 ×1 — total ₹1250. */
const seedOrder = async (over = {}) => {
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [
      { product: new mongoose.Types.ObjectId(), name: 'Wax', price: 500, quantity: 2 },
      { product: new mongoose.Types.ObjectId(), name: 'Polish', price: 250, quantity: 1 },
    ],
    shippingAddress: {
      fullName: 'Asha K', phone: '9999999999', addressLine1: '1 Road',
      city: 'Kochi', state: 'Kerala', postalCode: '682001',
    },
    subtotal: 1250, totalAmount: 1250,
    status: 'processing', paymentStatus: 'paid',
    ...over,
  });
  const payment = await Payment.create({
    order: order._id, user: order.user, amount: order.totalAmount, gatewayPaymentId: `pay_${order._id}`,
    paymentGateway: 'razorpay', paymentMethod: 'credit_card', status: 'completed',
  });
  await Order.updateOne({ _id: order._id }, { $set: { payment: payment._id } });
  return order;
};

const statusOf = async (order) => (await Order.findById(order._id).lean()).paymentStatus;
const cancel = async (order, index, quantity) => {
  const res = await cancellationService.cancelLines(
    order._id.toString(), { lines: [{ itemId: String(order.items[index]._id), quantity }] }, { userId: ADMIN });
  return res.cancellation._id.toString();
};
let n = 0;
const gateway = (status) => jest.spyOn(razorpayService, 'refundPayment')
  .mockImplementation(async () => ({ refundId: `rfnd_${++n}`, status }));

afterEach(async () => {
  await Order.deleteMany({});
  await Payment.deleteMany({});
  await ReturnRequest.deleteMany({});
  await User.deleteMany({});
  jest.restoreAllMocks();
});

describe('settledRefundState (pure)', () => {
  const order = (over = {}) => ({ totalAmount: 1250, cancellations: [], ...over });
  const line = (status, amountPaise) => ({ _id: new mongoose.Types.ObjectId(), refund: { status, amountPaise } });

  it('is fully refunded only when COMPLETED refunds cover the capture', () => {
    expect(settledRefundState(order({ cancellations: [line('completed', 125000)] })).fullyRefunded).toBe(true);
    expect(settledRefundState(order({ cancellations: [line('completed', 100000), line('completed', 25000)] })).fullyRefunded).toBe(true);
    expect(settledRefundState(order({ cancellations: [line('completed', 100000)] })).fullyRefunded).toBe(false);
  });

  it('counts a price correction only once its payout is recorded, never while it is only approved', () => {
    const correction = (status, amountPaise) => ({ _id: new mongoose.Types.ObjectId(), status, amountPaise });
    const rest = [line('completed', 100000)];
    expect(settledRefundState(order({ cancellations: rest, priceCorrections: [correction('approved', 25000)] })))
      .toMatchObject({ settledPaise: 100000, fullyRefunded: false });
    expect(settledRefundState(order({ cancellations: rest, priceCorrections: [correction('awaiting_approval', 25000)] })).fullyRefunded).toBe(false);
    expect(settledRefundState(order({ cancellations: rest, priceCorrections: [correction('cancelled', 25000)] })).fullyRefunded).toBe(false);
    expect(settledRefundState(order({ cancellations: rest, priceCorrections: [correction('paid', 25000)] })))
      .toMatchObject({ settledPaise: 125000, fullyRefunded: true });
  });

  it.each(['pending', 'processing', 'failed', 'not_applicable'])('never counts a %s refund', (status) => {
    const state = settledRefundState(order({ cancellations: [line('completed', 100000), line(status, 25000)] }));
    expect(state).toMatchObject({ settledPaise: 100000, fullyRefunded: false });
    expect(settledRefundState(order({ refundDetails: { status, amount: 1250, requestedAt: new Date() } })).fullyRefunded).toBe(false);
  });

  it('adds completed return refunds and line refunds together, and ignores a return still processing', () => {
    const o = order({ cancellations: [line('completed', 100000)] });
    expect(settledRefundState(o, [{ _id: 'r1', refund: { status: 'completed', finalAmount: 250 } }]).fullyRefunded).toBe(true);
    expect(settledRefundState(o, [{ _id: 'r1', refund: { status: 'processing', finalAmount: 250 } }]).fullyRefunded).toBe(false);
  });

  it('measures against what the gateway captured (a checkout offer lowers it)', () => {
    const o = order({ gatewayOffer: { discount: 250, amountPaid: 1000 }, cancellations: [line('completed', 100000)] });
    expect(settledRefundState(o)).toMatchObject({ capturedPaise: 100000, fullyRefunded: true });
  });

  it('does not count a return\'s mirror on refundDetails twice, and a free order is never "refunded"', () => {
    const mirrored = order({ refundDetails: { status: 'completed', amount: 1250, notes: 'Return 65f000000000000000000001' } });
    expect(settledRefundState(mirrored).fullyRefunded).toBe(false);
    expect(settledRefundState(order({ totalAmount: 0 })).fullyRefunded).toBe(false);
  });

  /*
    Review of PR #955, point 1. A return of HALF the order (₹625 of ₹1250) keeps its own
    record AND mirrors itself onto refundDetails. Counted twice that is ₹1250 and the
    order would read "refunded" with ₹625 still with us. The mirror must be recognised
    even when its "Return <id>" note is missing.
  */
  describe('a half-refunded order whose return mirror has LOST its note', () => {
    const half = (refund) => [{ _id: 'r1', refund: { status: 'completed', finalAmount: 625, ...refund } }];

    it('is recognised by the gateway refund id it points at, and counted once', () => {
      const o = order({ refundDetails: { status: 'completed', amount: 625, transactionId: 'rfnd_half' } });
      expect(settledRefundState(o, half({ razorpayRefundId: 'rfnd_half' })))
        .toMatchObject({ settledPaise: 62500, fullyRefunded: false });
    });

    it('is recognised by the payout reference of an offline return refund', () => {
      const o = order({ refundDetails: { status: 'completed', amount: 625, transactionId: 'UTR123' } });
      expect(settledRefundState(o, half({ offlineReference: 'UTR123' })))
        .toMatchObject({ settledPaise: 62500, fullyRefunded: false });
    });

    it('still counts a GENUINE order-level refund that sits beside a return', () => {
      // Different refund id, no note: this is a second, real refund — both count.
      const o = order({ refundDetails: { status: 'completed', amount: 625, transactionId: 'rfnd_other' } });
      expect(settledRefundState(o, half({ razorpayRefundId: 'rfnd_half' }))).toMatchObject({ settledPaise: 125000, fullyRefunded: true });
    });
  });

  /*
    Review point 2 (price corrections, PR #949). An APPROVED correction is money promised;
    only a PAID one has moved. So approving never makes an order "refunded", and
    cancelling an approved correction has nothing to undo.
  */
  describe('price corrections', () => {
    const pc = (status, amountPaise) => ({ status, amountPaise });

    it.each(['awaiting_approval', 'approved', 'rejected', 'cancelled'])('never counts a correction that is %s', (status) => {
      const o = order({ cancellations: [line('completed', 100000)], priceCorrections: [pc(status, 25000)] });
      expect(settledRefundState(o)).toMatchObject({ settledPaise: 100000, fullyRefunded: false });
    });

    it('counts a correction once its payout is recorded', () => {
      const o = order({ cancellations: [line('completed', 100000)], priceCorrections: [pc('paid', 25000)] });
      expect(settledRefundState(o)).toMatchObject({ settledPaise: 125000, fullyRefunded: true });
    });
  });

  it('never counts the same things the refund-headroom sum over-counts on purpose', () => {
    // A processing return + a processing line + an approved correction: headroom treats
    // all three as spent; none of it has reached the customer.
    const o = order({ cancellations: [line('processing', 50000)], priceCorrections: [{ status: 'approved', amountPaise: 25000 }] });
    expect(settledRefundState(o, [{ _id: 'r1', refund: { status: 'processing', finalAmount: 500 } }]))
      .toMatchObject({ settledPaise: 0, fullyRefunded: false });
  });
});

describe('the return-refund webhook on a half-refunded order', () => {
  it('stamps the mirror note and leaves the order PAID — also when the webhook is replayed', async () => {
    const order = await seedOrder();
    const rr = await ReturnRequest.create({
      order: order._id,
      user: order.user,
      items: [{ product: order.items[0].product, quantity: 1, unitPrice: 500, reason: 'transit_damage' }],
      problemDescription: 'Lid cracked.',
      status: 'refunded',
      refund: { finalAmount: 625, status: 'processing', razorpayRefundId: 'rfnd_half' },
    });
    // The summary exists but carries NO "Return <id>" note (the reviewed gap).
    await Order.updateOne({ _id: order._id }, { $set: { refundDetails: { status: 'processing', amount: 625 } } });

    const entity = { id: 'rfnd_half', amount: 62500, notes: { returnId: String(rr._id) } };
    await razorpayService.applyRefundWebhook(entity, 'completed');
    await razorpayService.applyRefundWebhook(entity, 'completed');

    const after = await Order.findById(order._id).lean();
    expect(after.refundDetails).toMatchObject({ status: 'completed', amount: 625, notes: `Return ${rr._id}` });
    expect(after.paymentStatus).toBe('paid');
    expect((await syncOrderPaymentStatus(order._id)).changed).toBe(false);

    // And with the note wiped again by hand, the refund id alone still keeps it honest.
    await Order.updateOne({ _id: order._id }, { $unset: { 'refundDetails.notes': 1 } });
    expect(await syncOrderPaymentStatus(order._id)).toMatchObject({ changed: false, paymentStatus: 'paid' });
  });
});

describe('an order refunded line by line', () => {
  it('stays paid after the first line and becomes refunded when the last refund completes', async () => {
    const order = await seedOrder();
    gateway('processed');
    await cancellationService.refundCancellation(order._id.toString(), await cancel(order, 0, 2));
    expect(await statusOf(order)).toBe('paid');

    await cancellationService.refundCancellation(order._id.toString(), await cancel(order, 1, 1));
    expect(await statusOf(order)).toBe('refunded');
  });

  it('stays paid while Razorpay is still processing, and flips on the refund.processed webhook — once', async () => {
    const order = await seedOrder({ items: [{ product: new mongoose.Types.ObjectId(), name: 'Tail light', price: 1250, quantity: 1 }] });
    gateway('pending');
    const cid = await cancel(order, 0, 1);
    await cancellationService.refundCancellation(order._id.toString(), cid);
    expect(await statusOf(order)).toBe('paid');

    const fresh = await Order.findById(order._id).lean();
    const refundId = fresh.cancellations[0].refund.razorpayRefundId;
    const entity = { id: refundId, amount: 125000, notes: { orderId: String(order._id), cancellationId: cid } };
    const move = jest.spyOn(orderRepository, 'movePaymentStatus');

    await razorpayService.applyCancellationRefundWebhook(refundId, cid, entity, 'completed');
    expect(await statusOf(order)).toBe('refunded');

    // Razorpay retries webhooks: the replay makes no second transition and no second $inc.
    await razorpayService.applyCancellationRefundWebhook(refundId, cid, entity, 'completed');
    expect(await statusOf(order)).toBe('refunded');
    expect(move).toHaveBeenCalledTimes(1);
    expect((await Payment.findOne({ order: order._id })).refundAmount).toBe(1250);
  });

  it('stays paid when Razorpay reports the refund FAILED', async () => {
    const order = await seedOrder({ items: [{ product: new mongoose.Types.ObjectId(), name: 'Tail light', price: 1250, quantity: 1 }] });
    gateway('pending');
    const cid = await cancel(order, 0, 1);
    await cancellationService.refundCancellation(order._id.toString(), cid);
    const refundId = (await Order.findById(order._id).lean()).cancellations[0].refund.razorpayRefundId;

    await razorpayService.applyCancellationRefundWebhook(
      refundId, cid, { id: refundId, amount: 125000, notes: {}, error: { description: 'Bank declined' } }, 'failed');

    expect(await statusOf(order)).toBe('paid');
    expect((await Order.findById(order._id).lean()).cancellations[0].refund.status).toBe('failed');
  });

  it('stays paid when the gateway refuses the refund outright (the 403 case)', async () => {
    const order = await seedOrder({ items: [{ product: new mongoose.Types.ObjectId(), name: 'Tail light', price: 1250, quantity: 1 }] });
    jest.spyOn(razorpayService, 'refundPayment').mockRejectedValue(Object.assign(new Error('Access is forbidden'), { statusCode: 403 }));
    const res = await cancellationService.refundCancellation(order._id.toString(), await cancel(order, 0, 1));
    expect(res.success).toBe(false);
    expect(await statusOf(order)).toBe('paid');
  });
});

describe('a refund recorded by hand (bank / UPI), and taken back', () => {
  const single = () => seedOrder({ items: [{ product: new mongoose.Types.ObjectId(), name: 'Tail light', price: 1250, quantity: 1 }] });
  const markOffline = async (order, cid) => {
    const fresh = await Order.findById(order._id);
    const record = fresh.cancellations.find((c) => String(c._id) === cid);
    const payment = await Payment.findOne({ order: order._id });
    return offlineRefundService.markCancellationRefundOffline(req, {
      order: fresh, record, payment, offlineMethod: 'upi', reference: 'UTR123456',
    });
  };

  it('becomes refunded when the offline payout covers the order, and paid again when that record is reverted', async () => {
    const order = await single();
    const cid = await cancel(order, 0, 1);
    expect(await statusOf(order)).toBe('paid');

    await markOffline(order, cid);
    expect(await statusOf(order)).toBe('refunded');

    await offlineRefundService.revertCancellationRefund(req, { orderId: order._id.toString(), cancellationId: cid, reason: 'Recorded on the wrong order' });
    expect(await statusOf(order)).toBe('paid');
    expect((await Order.findById(order._id).lean()).cancellations[0].refund.status).not.toBe('completed');
  });
});

describe('syncOrderPaymentStatus', () => {
  it('does nothing to an order that was never paid, and never demotes without being asked', async () => {
    const unpaid = await seedOrder({ paymentStatus: 'pending' });
    expect(await syncOrderPaymentStatus(unpaid._id)).toMatchObject({ changed: false });
    expect(await statusOf(unpaid)).toBe('pending');

    // A legacy / imported order marked refunded with no refund records must stay as it is.
    const legacy = await seedOrder({ paymentStatus: 'refunded', status: 'cancelled' });
    expect(await syncOrderPaymentStatus(legacy._id)).toMatchObject({ changed: false });
    expect(await statusOf(legacy)).toBe('refunded');
  });

  it('two callers at once make one transition', async () => {
    const order = await seedOrder();
    await Order.updateOne({ _id: order._id }, {
      $set: { cancellations: [{ sequence: 1, lines: [], reason: 'out_of_stock', refund: { status: 'completed', amountPaise: 125000, productValuePaise: 125000 } }] },
    });
    const results = await Promise.all([syncOrderPaymentStatus(order._id), syncOrderPaymentStatus(order._id)]);
    expect(results.filter((r) => r.changed)).toHaveLength(1);
    expect(await statusOf(order)).toBe('refunded');
  });

  it('answers quietly for an order that does not exist', async () => {
    expect(await syncOrderPaymentStatus(new mongoose.Types.ObjectId())).toEqual({ changed: false, reason: 'order_not_found' });
  });
});
