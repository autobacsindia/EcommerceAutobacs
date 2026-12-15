/**
 * "Check Razorpay" (services/refundReconcileService.js) and the no-double-refund guard in
 * razorpayService.refundPayment.
 *
 * The production case: an admin's Refund press failed ("Access is forbidden"), the admin
 * refunded by hand in the Razorpay dashboard, and the order page kept saying "Refund
 * due". These run the REAL services against an in-memory Razorpay, so what is proved is
 * the whole path: what Razorpay holds → what gets recorded → what the Refund button may
 * still send.
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';

// ── In-memory Razorpay ───────────────────────────────────────────────────────
const gw = {
  payments: new Map(),   // pay_id → { amount, created_at }
  refunds: [],           // refund entities
  created: [],           // refunds created through the API by our code
  listForbidden: false,  // GET /payments/:id/refunds → 403 (what our live key gets)
  createError: null,     // POST /payments/:id/refund throws this
  allFlaky: 0,           // the next N GET /refunds calls → 403 (seen live, ~1 in 3)
  badPayments: new Set(), // GET /payments/:id → 400 for these ids, every time (permanent)
};
process.env.RAZORPAY_READ_RETRY_MS = '0';
let clock = 1_764_000_000;
const forbidden = () => ({ statusCode: 403, error: { code: 'BAD_REQUEST_ERROR', description: 'Access is forbidden' } });

/** A refund made by hand in the Razorpay dashboard: no order notes. */
const dashboardRefund = (paymentId, amount, status = 'processed') => {
  const r = { id: `rfnd_dash${gw.refunds.length + 1}`, payment_id: paymentId, amount, status, notes: { comment: '' }, created_at: ++clock };
  gw.refunds.push(r);
  return r;
};

// A plain class, not jest.fn: jest.config resetMocks would wipe an implementation.
jest.unstable_mockModule('razorpay', () => ({
  default: class MockRazorpay {
    constructor() {
      this.payments = {
        fetch: async (id) => {
          if (gw.badPayments.has(id)) throw { statusCode: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' } };
          const p = gw.payments.get(id);
          const refunded = gw.refunds.filter((r) => r.payment_id === id && r.status !== 'failed')
            .reduce((n, r) => n + r.amount, 0);
          return { id, amount: p.amount, amount_refunded: refunded, created_at: p.created_at, status: refunded ? 'refunded' : 'captured' };
        },
        fetchMultipleRefund: async (id, { count = 10, skip = 0 } = {}) => {
          if (gw.listForbidden) throw forbidden();
          const items = gw.refunds.filter((r) => r.payment_id === id).slice(skip, skip + count);
          return { count: items.length, items };
        },
        refund: async (id, opts) => {
          if (gw.createError) throw gw.createError;
          const r = { id: `rfnd_api${gw.created.length + 1}`, payment_id: id, amount: opts.amount, status: 'processed', notes: opts.notes, created_at: ++clock };
          gw.refunds.push(r);
          gw.created.push(r);
          return r;
        },
      };
      this.refunds = {
        fetch: async (id) => {
          const r = gw.refunds.find((x) => x.id === id);
          if (!r) throw { statusCode: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' } };
          return r;
        },
        all: async ({ from = 0, count = 10, skip = 0 } = {}) => {
          if (gw.allFlaky > 0) { gw.allFlaky -= 1; throw forbidden(); }
          const items = gw.refunds.filter((r) => r.created_at >= from).slice(skip, skip + count);
          return { count: items.length, items };
        },
      };
    }
  },
}));

// Sentry: the real module, with the two calls the sweep makes recorded.
const sentryMessages = [];
const realSentry = await import('@sentry/node');
jest.unstable_mockModule('@sentry/node', () => ({
  ...realSentry,
  captureMessage: (...args) => { sentryMessages.push(args); },
  captureException: () => {},
}));

const { default: Order } = await import('../models/Order.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { default: orderRepository } = await import('../repositories/orderRepository.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: cancellationService } = await import('../services/cancellationService.js');
const { default: razorpayService } = await import('../services/razorpayService.js');
const { reconcileOrderRefunds } = await import('../services/refundReconcileService.js');
const { checkRazorpayRefunds } = await import('../controllers/orderController.js');
const { sweepOpenRefunds, createSweepState, MAX_PER_RUN } = await import('../services/refundSweepService.js');
const { mayCheckRazorpay, hasOpenRefund } = await import('../utils/refundCheckAccess.js');
const { markRefunded, markNotRefunded } = await import('../services/teamRefundStatusService.js');

let payN = 0;
/** Paid order: A ₹500, B ₹300 — total ₹800. */
const seed = async (over = {}) => {
  const paymentId = `pay_RC${++payN}`;
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [
      { product: new mongoose.Types.ObjectId(), name: 'A', price: 500, quantity: 1 },
      { product: new mongoose.Types.ObjectId(), name: 'B', price: 300, quantity: 1 },
    ],
    shippingAddress: {
      fullName: 'Asha K', phone: '9999999999', addressLine1: '1 Road',
      city: 'Kochi', state: 'Kerala', postalCode: '682001',
    },
    subtotal: 800, totalAmount: 800, status: 'processing', paymentStatus: 'paid',
    ...over,
  });
  const payment = await Payment.create({
    order: order._id, user: order.user, amount: 800, gatewayPaymentId: paymentId,
    paymentGateway: 'razorpay', paymentMethod: 'credit_card', status: 'completed',
  });
  await Order.updateOne({ _id: order._id }, { $set: { payment: payment._id } });
  gw.payments.set(paymentId, { amount: 80000, created_at: ++clock });
  return { order, payment, paymentId };
};

/** Admin cancels line A (₹500) — the refund is then owed (`pending`). */
const cancelA = async (order) => {
  const res = await cancellationService.cancelLines(
    String(order._id), { lines: [{ itemId: String(order.items[0]._id), quantity: 1 }] }, {});
  expect(res.success).toBe(true);
  return (await Order.findById(order._id).lean()).cancellations[0];
};

const reload = (order) => Order.findById(order._id).lean();

beforeEach(() => {
  gw.payments.clear();
  gw.refunds.length = 0;
  gw.created.length = 0;
  gw.listForbidden = false;
  gw.createError = null;
  gw.allFlaky = 0;
  gw.badPayments.clear();
});

afterEach(async () => {
  await Order.deleteMany({});
  await Payment.deleteMany({});
  await ReturnRequest.deleteMany({});
  sentryMessages.length = 0;
});

describe('Check Razorpay', () => {
  it('finds a dashboard refund, records it, and clears the due — the Refund button then sends nothing', async () => {
    const { order, payment, paymentId } = await seed();
    const c = await cancelA(order);
    const dash = dashboardRefund(paymentId, 50000);

    const res = await reconcileOrderRefunds(String(order._id), { userId: new mongoose.Types.ObjectId() });

    expect(res.success).toBe(true);
    expect(res.recorded).toHaveLength(1);
    expect(res.recorded[0]).toMatchObject({ refundId: dash.id, amountRupees: 500, status: 'completed' });
    expect(res.stillOwedRupees).toBe(0);
    expect(res.message).toMatch(/Found ₹500 refunded on Razorpay/);

    const fresh = await reload(order);
    expect(fresh.cancellations[0].refund).toMatchObject({
      status: 'completed', razorpayRefundId: dash.id, amountPaise: 50000, paymentIncremented: true,
    });
    expect(fresh.cancellations[0].refund.reconciledAt).toBeTruthy();
    expect(fresh.cancellations[0].refund.failureReason).toBeUndefined();
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);

    const press = await cancellationService.refundAllDue(String(order._id));
    expect(press.success).toBe(true);
    expect(press.refundedRupees).toBe(0);
    expect(gw.created).toHaveLength(0);
    expect(String(c._id)).toBe(String(fresh.cancellations[0]._id));
  });

  it('a second check does nothing (keyed on the Razorpay refund id)', async () => {
    const { order, payment, paymentId } = await seed();
    await cancelA(order);
    dashboardRefund(paymentId, 50000);

    await reconcileOrderRefunds(String(order._id));
    const before = await reload(order);
    const again = await reconcileOrderRefunds(String(order._id));
    const [x, y] = await Promise.all([
      reconcileOrderRefunds(String(order._id)), reconcileOrderRefunds(String(order._id)),
    ]);

    for (const r of [again, x, y]) {
      expect(r.success).toBe(true);
      expect(r.recorded).toHaveLength(0);
      expect(r.unmatched).toHaveLength(0);
    }
    expect(again.message).toMatch(/Nothing to change/);
    const after = await reload(order);
    expect(after.refundSeq).toBe(before.refundSeq);
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
  });

  it('a partial dashboard refund is reported, never recorded as settled, and blocks Refund', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    dashboardRefund(paymentId, 20000); // ₹200 back against ₹500 owed

    const res = await reconcileOrderRefunds(String(order._id));
    expect(res.success).toBe(true);
    expect(res.recorded).toHaveLength(0);
    expect(res.unmatched).toEqual([expect.objectContaining({ amountRupees: 200 })]);
    expect(res.stillOwedRupees).toBe(500);
    expect(res.message).toMatch(/NOT recorded automatically/);
    expect((await reload(order)).cancellations[0].refund.status).toBe('pending');

    const press = await cancellationService.refundAllDue(String(order._id));
    expect(press.success).toBe(false);
    expect(press.statusCode).toBe(409);
    expect(gw.created).toHaveLength(0);
  });

  it('records a dashboard refund still pending at Razorpay as processing, and completes it on the next check', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    const dash = dashboardRefund(paymentId, 50000, 'pending');

    const first = await reconcileOrderRefunds(String(order._id));
    expect(first.recorded[0]).toMatchObject({ status: 'processing' });
    expect((await reload(order)).cancellations[0].refund.paymentIncremented).toBe(false);

    dash.status = 'processed';
    const second = await reconcileOrderRefunds(String(order._id));
    expect(second.settled).toEqual([expect.objectContaining({ refundId: dash.id, status: 'completed' })]);
    const fresh = await reload(order);
    expect(fresh.cancellations[0].refund).toMatchObject({ status: 'completed', paymentIncremented: true });
  });

  /*
    Seen live 15 Dec 2026 (order …a59bcd): staff pressed Refund on two cancelled lines
    (₹8,500 + ₹1,800), Razorpay refused both with "Access is forbidden", and Accounts
    then refunded ₹10,300 in ONE dashboard refund. Matching one refund to one line by
    exact amount never placed it, so both lines said "Refund failed" for ever.
  */
  describe('one dashboard refund for several cancelled lines', () => {
    const cancelBoth = async (order) => {
      for (const item of order.items) {
        const res = await cancellationService.cancelLines(
          String(order._id), { lines: [{ itemId: String(item._id), quantity: 1 }] }, {});
        expect(res.success).toBe(true);
      }
      const fresh = await reload(order);
      expect(fresh.cancellations).toHaveLength(2);
      return fresh.cancellations;
    };

    it('records it on every line when it equals exactly what they owe together', async () => {
      const { order, payment, paymentId } = await seed();
      await cancelBoth(order);
      const dash = dashboardRefund(paymentId, 80000); // ₹500 + ₹300 in one go

      const res = await reconcileOrderRefunds(String(order._id), { userId: new mongoose.Types.ObjectId() });

      expect(res.success).toBe(true);
      expect(res.unmatched).toHaveLength(0);
      expect(res.recorded).toEqual([expect.objectContaining({
        target: 'cancellations', refundId: dash.id, amountRupees: 800, status: 'completed',
      })]);
      expect(res.stillOwedRupees).toBe(0);
      expect(res.message).toMatch(/Found ₹800 refunded on Razorpay/);

      const fresh = await reload(order);
      expect(fresh.cancellations.map((c) => c.refund)).toEqual([
        expect.objectContaining({ status: 'completed', razorpayRefundId: dash.id, amountPaise: 50000, paymentIncremented: true }),
        expect.objectContaining({ status: 'completed', razorpayRefundId: dash.id, amountPaise: 30000, paymentIncremented: true }),
      ]);
      // Each line's own share, so the payment adds up to the refund — not 2 × ₹800.
      expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(800);

      const press = await cancellationService.refundAllDue(String(order._id));
      expect(press.refundedRupees).toBe(0);
      expect(gw.created).toHaveLength(0);
    });

    it('a second check, or two at once, change nothing', async () => {
      const { order, payment, paymentId } = await seed();
      await cancelBoth(order);
      dashboardRefund(paymentId, 80000);

      await reconcileOrderRefunds(String(order._id));
      const before = await reload(order);
      const runs = await Promise.all([
        reconcileOrderRefunds(String(order._id)), reconcileOrderRefunds(String(order._id)),
      ]);
      for (const r of runs) {
        expect(r.recorded).toHaveLength(0);
        expect(r.unmatched).toHaveLength(0);
      }
      expect((await reload(order)).refundSeq).toBe(before.refundSeq);
      expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(800);
    });

    it('two checks racing from the start record it once', async () => {
      const { order, payment, paymentId } = await seed();
      await cancelBoth(order);
      dashboardRefund(paymentId, 80000);

      const runs = await Promise.all([
        reconcileOrderRefunds(String(order._id)), reconcileOrderRefunds(String(order._id)),
      ]);
      expect(runs.reduce((n, r) => n + r.recorded.length, 0)).toBe(1);
      expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(800);
    });

    it('a refund that is not exactly the total is reported, never split', async () => {
      const { order, paymentId } = await seed();
      await cancelBoth(order);
      dashboardRefund(paymentId, 70000); // ₹700 against ₹800 owed

      const res = await reconcileOrderRefunds(String(order._id));
      expect(res.recorded).toHaveLength(0);
      expect(res.unmatched).toEqual([expect.objectContaining({ amountRupees: 700 })]);
      expect((await reload(order)).cancellations.map((c) => c.refund.status)).toEqual(['pending', 'pending']);
    });

    it('waits while the refund is still settling at Razorpay, then records it once processed', async () => {
      const { order, paymentId } = await seed();
      await cancelBoth(order);
      const dash = dashboardRefund(paymentId, 80000, 'pending');

      const first = await reconcileOrderRefunds(String(order._id));
      expect(first.recorded).toHaveLength(0);
      expect((await reload(order)).cancellations.map((c) => c.refund.status)).toEqual(['pending', 'pending']);

      dash.status = 'processed';
      const second = await reconcileOrderRefunds(String(order._id));
      expect(second.recorded).toHaveLength(1);
      expect((await reload(order)).cancellations.map((c) => c.refund.status)).toEqual(['completed', 'completed']);
    });

    it('the refund.processed webhook records it too, and its retries add nothing', async () => {
      const { order, payment, paymentId } = await seed();
      await cancelBoth(order);
      const dash = dashboardRefund(paymentId, 80000);

      await razorpayService.applyRefundWebhook(dash, 'completed');
      await razorpayService.applyRefundWebhook(dash, 'completed'); // Razorpay retries
      await reconcileOrderRefunds(String(order._id));
      expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(800);
      expect((await reload(order)).cancellations.map((c) => c.refund.status)).toEqual(['completed', 'completed']);
    });
  });

  it('works when Razorpay forbids the per-payment refund list (falls back to the account list)', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    gw.listForbidden = true;
    const dash = dashboardRefund(paymentId, 50000);
    // A refund on ANOTHER payment must be ignored by the fallback filter.
    dashboardRefund('pay_SOMEONE_ELSE', 50000);

    const res = await reconcileOrderRefunds(String(order._id));
    expect(res.recorded.map((r) => r.refundId)).toEqual([dash.id]);
    expect(res.unmatched).toHaveLength(0);
  });

  it('rides out Razorpay\'s intermittent 403 on the account refund list', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    gw.listForbidden = true;
    gw.allFlaky = 2;
    const dash = dashboardRefund(paymentId, 50000);

    const res = await reconcileOrderRefunds(String(order._id));
    expect(res.success).toBe(true);
    expect(res.recorded.map((r) => r.refundId)).toEqual([dash.id]);
  });

  it('when Razorpay keeps refusing, changes nothing and says so', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    gw.listForbidden = true;
    gw.allFlaky = 99;
    dashboardRefund(paymentId, 50000);

    const res = await reconcileOrderRefunds(String(order._id));
    expect(res.success).toBe(false);
    expect(res.statusCode).toBe(502);
    expect(res.message).toMatch(/Could not reach Razorpay — nothing was changed.*Access is forbidden/);
    expect((await reload(order)).cancellations[0].refund.status).toBe('pending');
  });

  it('a whole-order cancellation refunded in the dashboard is recorded and the payment marked refunded', async () => {
    const { order, payment, paymentId } = await seed({
      status: 'cancelled',
      refundDetails: { status: 'failed', amount: 800, requestedAt: new Date(), failureReason: 'old' },
    });
    const dash = dashboardRefund(paymentId, 80000);

    const res = await reconcileOrderRefunds(String(order._id));
    expect(res.recorded).toEqual([expect.objectContaining({ target: 'order', refundId: dash.id })]);
    const fresh = await reload(order);
    expect(fresh.paymentStatus).toBe('refunded');
    expect(fresh.refundDetails).toMatchObject({ status: 'completed', transactionId: dash.id });
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(800);

    const again = await reconcileOrderRefunds(String(order._id));
    expect(again.recorded).toHaveLength(0);
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(800);
  });

  it('with no refund on Razorpay, says so and changes nothing', async () => {
    const { order } = await seed();
    await cancelA(order);
    const res = await reconcileOrderRefunds(String(order._id));
    expect(res.success).toBe(true);
    expect(res.message).toMatch(/no refund for this order yet — ₹500 is still owed/);
    expect((await reload(order)).cancellations[0].refund.status).toBe('pending');
  });

  it('a note-less refund.processed webhook runs the check and clears the due on its own', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    const dash = dashboardRefund(paymentId, 50000);

    await razorpayService.applyRefundWebhook(dash, 'completed');
    await razorpayService.applyRefundWebhook(dash, 'completed'); // Razorpay retries

    const fresh = await reload(order);
    expect(fresh.cancellations[0].refund).toMatchObject({ status: 'completed', razorpayRefundId: dash.id });
  });
});

describe('no double refund', () => {
  it('refund-create is refused when Razorpay already shows a refund we have no record of', async () => {
    const { order, paymentId } = await seed();
    const c = await cancelA(order);
    dashboardRefund(paymentId, 50000);

    // Straight to the per-line path, skipping the check refundAllDue runs first.
    const res = await cancellationService.refundCancellation(String(order._id), String(c._id));

    expect(res.success).toBe(false);
    expect(res.statusCode).toBe(409);
    expect(res.message).toMatch(/Nothing was sent: Razorpay already shows ₹500 refunded.*Check Razorpay/);
    expect(gw.created).toHaveLength(0);
  });

  it('refund-create is refused (fails closed) when Razorpay cannot be asked', async () => {
    const { order } = await seed();
    const c = await cancelA(order);
    jest.spyOn(razorpayService, 'listPaymentRefunds').mockRejectedValue(new Error('ECONNRESET'));

    const res = await cancellationService.refundCancellation(String(order._id), String(c._id));
    expect(res.success).toBe(false);
    expect(res.message).toMatch(/Could not check Razorpay.*nothing was refunded/);
    expect(gw.created).toHaveLength(0);
  });

  it('with nothing unrecorded, the refund goes through once', async () => {
    const { order } = await seed();
    await cancelA(order);
    const res = await cancellationService.refundAllDue(String(order._id));
    expect(res.success).toBe(true);
    expect(gw.created).toHaveLength(1);
    expect(gw.created[0].amount).toBe(50000);
  });
});

describe('Razorpay errors in plain words', () => {
  it('"Access is forbidden" tells the admin to refund in the dashboard, then press Check Razorpay', async () => {
    const { order } = await seed();
    await cancelA(order);
    gw.createError = forbidden();

    const res = await cancellationService.refundAllDue(String(order._id));

    expect(res.success).toBe(false);
    const fresh = await reload(order);
    expect(fresh.cancellations[0].refund.status).toBe('failed');
    expect(fresh.cancellations[0].refund.failureReason)
      .toMatch(/Razorpay refused: this key can't create refunds\. Refund it from the Razorpay dashboard, then press Check Razorpay\. \(Razorpay said: Access is forbidden\)/);
  });
});

describe('who may press Check Razorpay', () => {
  const call = async (user) => {
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    const { order } = await seed();
    await checkRazorpayRefunds({ params: { id: String(order._id) }, user }, res);
    return res;
  };

  it('admin, Accounts and the Marketing head may; other staff may not', async () => {
    expect((await call({ id: 'a', role: 'admin' })).statusCode).toBe(200);
    expect((await call({ id: 'b', role: 'staff', staff: { active: true, team: 'accounts' } })).statusCode).toBe(200);
    expect((await call({ id: 'e', role: 'staff', staff: { active: true, team: 'marketing', isHead: true } })).statusCode).toBe(200);
    expect((await call({ id: 'c', role: 'staff', staff: { active: true, team: 'marketing' } })).statusCode).toBe(403);
    expect((await call({ id: 'd', role: 'staff', staff: { active: false, team: 'accounts' } })).statusCode).toBe(403);
    expect((await call({ id: 'f', role: 'staff', staff: { active: false, team: 'marketing', isHead: true } })).statusCode).toBe(403);
    expect((await call({ id: 'g', role: 'staff', staff: { active: true, team: 'sales', isHead: true } })).statusCode).toBe(403);
    expect((await call({ id: 'h', role: 'user' })).statusCode).toBe(403);
  });

  it('a refused press changes nothing, even with a refund waiting on Razorpay', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    dashboardRefund(paymentId, 50000);
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json() { return this; } };
    await checkRazorpayRefunds({ params: { id: String(order._id) }, user: { id: 'x', role: 'staff', staff: { active: true, team: 'sales' } } }, res);
    expect(res.statusCode).toBe(403);
    expect((await reload(order)).cancellations[0].refund.status).toBe('pending');
  });

  it('the button is offered only while a refund is unfinished', () => {
    const head = { role: 'staff', staff: { active: true, team: 'marketing', isHead: true } };
    expect(mayCheckRazorpay(head)).toBe(true);
    expect(mayCheckRazorpay(null)).toBe(false);
    expect(hasOpenRefund({ cancellations: [{ refund: { status: 'failed' } }] })).toBe(true);
    expect(hasOpenRefund({ cancellations: [{ refund: { status: 'processing' } }] })).toBe(true);
    expect(hasOpenRefund({ cancellations: [{ refund: { status: 'completed' } }, { refund: { status: 'not_applicable' } }] })).toBe(false);
    expect(hasOpenRefund({ status: 'cancelled', paymentStatus: 'paid', refundDetails: { status: 'pending' } })).toBe(true);
    expect(hasOpenRefund({ status: 'cancelled', paymentStatus: 'refunded', refundDetails: { status: 'completed' } })).toBe(false);
    expect(hasOpenRefund({})).toBe(false);
  });
});

describe('the website checks Razorpay by itself (scheduled sweep)', () => {
  it('records a dashboard refund with nobody pressing anything', async () => {
    const { order, payment, paymentId } = await seed();
    await cancelA(order);
    const r = dashboardRefund(paymentId, 50000);

    const out = await sweepOpenRefunds();

    expect(out).toMatchObject({ scanned: 1, recorded: 1, failed: 0, capped: false });
    const c = (await reload(order)).cancellations[0];
    expect(c.refund.status).toBe('completed');
    expect(c.refund.razorpayRefundId).toBe(r.id);
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
    expect(gw.created).toHaveLength(0); // it never sends money
  });

  it('a Razorpay refund already recorded as a price-correction payout is never placed on a cancellation line', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    const r = dashboardRefund(paymentId, 50000);
    // #949: the same ₹500 went back as a price correction, paid through Razorpay.
    await Order.collection.updateOne({ _id: order._id }, { $set: { priceCorrections: [
      { sequence: 1, clientKey: 'k1', status: 'paid', payoutMethod: 'razorpay_refund', payoutReference: r.id },
    ] } });

    expect(await sweepOpenRefunds({ state: createSweepState(null) })).toMatchObject({ scanned: 1, recorded: 0, unmatched: 0 });
    const c = (await reload(order)).cancellations[0];
    expect(c.refund.status).toBe('pending');
    expect(c.refund.razorpayRefundId).toBeFalsy();
  });

  it('the same refund seen twice changes state once', async () => {
    const { order, payment, paymentId } = await seed();
    await cancelA(order);
    dashboardRefund(paymentId, 50000);

    await sweepOpenRefunds();
    const second = await sweepOpenRefunds();

    // Settled orders drop out of the candidate set altogether.
    expect(second).toMatchObject({ scanned: 0, recorded: 0, settled: 0 });
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
    expect((await reload(order)).cancellations).toHaveLength(1);
  });

  it('a refund still settling at Razorpay is completed by a later run', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    const r = dashboardRefund(paymentId, 50000, 'pending');

    expect(await sweepOpenRefunds()).toMatchObject({ scanned: 1, recorded: 1 });
    expect((await reload(order)).cancellations[0].refund.status).toBe('processing');

    r.status = 'processed';
    expect(await sweepOpenRefunds()).toMatchObject({ scanned: 1, settled: 1 });
    expect((await reload(order)).cancellations[0].refund.status).toBe('completed');
  });

  it('with no refund at Razorpay the order stays owed and nothing is written', async () => {
    const { order } = await seed();
    await cancelA(order);
    const before = await reload(order);

    expect(await sweepOpenRefunds()).toMatchObject({ scanned: 1, recorded: 0, settled: 0, unmatched: 0 });
    expect((await reload(order)).cancellations[0].refund).toEqual(before.cancellations[0].refund);
  });

  it('a partial dashboard refund is counted, never recorded as settled', async () => {
    const { order, paymentId } = await seed();
    await cancelA(order);
    dashboardRefund(paymentId, 20000);

    expect(await sweepOpenRefunds()).toMatchObject({ scanned: 1, recorded: 0, unmatched: 1 });
    expect((await reload(order)).cancellations[0].refund.status).toBe('pending');
  });

  it('when Razorpay is down it changes nothing, does not throw, and stops asking', async () => {
    const orders = [];
    for (let i = 0; i < 5; i += 1) {
      const s = await seed();
      await cancelA(s.order);
      orders.push(s.order);
    }
    gw.listForbidden = true;
    gw.allFlaky = 1000;

    const out = await sweepOpenRefunds({ state: createSweepState(null) });

    expect(out.failed).toBe(3);
    expect(out.scanned).toBe(3);
    expect(out).toMatchObject({ stopped: true, permanentFailures: 0 });
    for (const o of orders) expect((await reload(o)).cancellations[0].refund.status).toBe('pending');
  });

  it('leaves alone orders with nothing unfinished, and orders older than the window', async () => {
    await seed(); // paid, nothing cancelled
    const old = await seed();
    await cancelA(old.order);
    dashboardRefund(old.paymentId, 50000);

    const farFuture = Date.now() + 61 * 24 * 60 * 60 * 1000;
    expect(await sweepOpenRefunds({ now: farFuture })).toMatchObject({ scanned: 0 });
    expect((await reload(old.order)).cancellations[0].refund.status).toBe('pending');
  });

  it('an order with no Razorpay payment is skipped without asking Razorpay', async () => {
    const { order, payment } = await seed();
    await cancelA(order);
    await Payment.updateOne({ _id: payment._id }, { $unset: { gatewayPaymentId: 1 } });

    expect(await sweepOpenRefunds()).toMatchObject({ scanned: 1, skipped: 1, failed: 0 });
  });
});

describe('the sweep reaches every open refund, not just the oldest 60', () => {
  const seedOpen = async (n) => {
    const out = [];
    for (let i = 0; i < n; i += 1) {
      const s = await seed();
      await cancelA(s.order);
      out.push(s);
    }
    return out;
  };

  it('with more than one run\'s worth open, the next run starts where the last stopped', async () => {
    const state = createSweepState(null);
    const all = await seedOpen(MAX_PER_RUN + 5);
    const newest = all.slice(-5).map((s) => String(s.order._id));
    // Only the newest five were refunded in the dashboard.
    for (const s of all.slice(-5)) dashboardRefund(s.paymentId, 50000);

    const first = await sweepOpenRefunds({ state });
    expect(first).toMatchObject({ scanned: MAX_PER_RUN, recorded: 0, capped: true });

    const second = await sweepOpenRefunds({ state });
    expect(second.recorded).toBe(5);
    for (const id of newest) {
      expect((await Order.findById(id).lean()).cancellations[0].refund.status).toBe('completed');
    }
    // ...and then it wraps round to the oldest instead of stopping.
    expect(second.scanned).toBe(MAX_PER_RUN);
  }, 120000);

  it('the backlog warning goes to Sentry once, not every run', async () => {
    const state = createSweepState(null);
    await seedOpen(MAX_PER_RUN + 1);

    await sweepOpenRefunds({ state });
    await sweepOpenRefunds({ state });
    await sweepOpenRefunds({ state });

    expect(sentryMessages.filter(([m]) => /unfinished refund/.test(m))).toHaveLength(1);
  }, 120000);

  it('the open-refund query can use the cancellation_refund_status partial index', async () => {
    await Order.createIndexes();
    // Production shape: thousands of settled orders, a handful with a refund still open.
    // On an empty collection every plan ties and the _id scan wins for its free sort,
    // which says nothing about the real cluster.
    const pay = new mongoose.Types.ObjectId();
    const docs = [];
    for (let i = 0; i < 2000; i += 1) {
      docs.push({ createdAt: new Date(), payment: pay, status: 'delivered', paymentStatus: 'paid' });
    }
    for (let i = 0; i < 5; i += 1) {
      docs.push({ createdAt: new Date(), payment: pay, status: 'confirmed', paymentStatus: 'paid',
        cancellations: [{ refund: { status: 'pending' } }] });
      docs.push({ createdAt: new Date(), payment: pay, status: 'cancelled', paymentStatus: 'paid',
        refundDetails: { status: 'failed' } });
    }
    await Order.collection.insertMany(docs);
    const q = orderRepository.openRefundOrderFilter({ since: new Date(0) });
    const plan = await Order.find(q).sort({ _id: 1 }).explain('queryPlanner');
    // The plan MongoDB actually picked, not merely one it considered.
    const winning = JSON.stringify(plan.queryPlanner?.winningPlan ?? plan[0]?.queryPlanner?.winningPlan);
    expect(winning).toContain('cancellation_refund_status');
    expect(winning).toContain('refundDetails.status');
    expect(winning).not.toContain('"indexName":"_id_"');
  });
});

describe('records Razorpay refuses for good never block the rest of the sweep', () => {
  const seedOpen = async (n) => {
    const out = [];
    for (let i = 0; i < n; i += 1) {
      const s = await seed();
      await cancelA(s.order);
      out.push(s);
    }
    return out;
  };

  it('three orders Razorpay always rejects are skipped, and the good orders after them are still checked', async () => {
    const state = createSweepState(null);
    const bad = await seedOpen(3);
    const good = await seedOpen(2);
    for (const s of bad) gw.badPayments.add(s.paymentId);
    for (const s of good) dashboardRefund(s.paymentId, 50000);

    const out = await sweepOpenRefunds({ state });

    expect(out).toMatchObject({ scanned: 5, failed: 3, permanentFailures: 3, stopped: false, recorded: 2 });
    for (const s of good) expect((await reload(s.order)).cancellations[0].refund.status).toBe('completed');
    for (const s of bad) expect((await reload(s.order)).cancellations[0].refund.status).toBe('pending');

    // ...and every run after that does the same — the bad three never wall it off.
    const again = await sweepOpenRefunds({ state });
    expect(again).toMatchObject({ scanned: 3, permanentFailures: 3, stopped: false });
  });

  it('only failures IN A ROW stop a run: one Razorpay answer in between resets the count', async () => {
    const state = createSweepState(null);
    const all = await seedOpen(5);
    // flaky, flaky, answered, flaky, flaky → never three in a row.
    let calls = 0;
    const real = razorpayService.fetchPaymentRefundState.bind(razorpayService);
    const spy = jest.spyOn(razorpayService, 'fetchPaymentRefundState').mockImplementation(async (id) => {
      calls += 1;
      if (calls === 3) return real(id);
      throw { statusCode: 503, error: { description: 'Service unavailable' } };
    });
    try {
      const out = await sweepOpenRefunds({ state });
      expect(out).toMatchObject({ scanned: 5, failed: 4, stopped: false });
    } finally {
      spy.mockRestore();
    }
    for (const s of all) expect((await reload(s.order)).cancellations[0].refund.status).toBe('pending');
  });

  it('a stopped run still saves its place, so the next run starts after what it already asked about', async () => {
    const state = createSweepState(null);
    const all = await seedOpen(5);
    gw.listForbidden = true;
    gw.allFlaky = 1000;

    const stopped = await sweepOpenRefunds({ state });
    expect(stopped).toMatchObject({ scanned: 3, stopped: true });
    expect(await state.getCursor('refundSweep:cursor:orders')).toBe(String(all[2].order._id));

    gw.listForbidden = false;
    gw.allFlaky = 0;
    for (const s of all) dashboardRefund(s.paymentId, 50000);
    const next = await sweepOpenRefunds({ state });
    // Orders 4 and 5 first, then it wraps round to 1–3.
    expect(next).toMatchObject({ scanned: 5, recorded: 5, stopped: false });
  });
});

describe('the sweep settles return refunds whose webhook never came', () => {
  const seedReturn = async (status = 'processed') => {
    const { order, payment, paymentId } = await seed();
    const refund = { id: `rfnd_ret${gw.refunds.length + 1}`, payment_id: paymentId, amount: 50000, status,
      notes: { orderId: String(order._id) }, created_at: ++clock };
    gw.refunds.push(refund);
    const rr = await ReturnRequest.create({
      order: order._id,
      user: order.user,
      items: [{ product: order.items[0].product, quantity: 1, unitPrice: 500, reason: 'transit_damage' }],
      problemDescription: 'Lid cracked.',
      status: 'refunded',
      refund: { finalAmount: 500, status: 'processing', method: 'original_payment', razorpayRefundId: refund.id },
    });
    refund.notes.returnId = String(rr._id);
    return { order, payment, rr, refund };
  };

  it('a return refund Razorpay has processed is marked completed, once', async () => {
    const { payment, rr } = await seedReturn('processed');

    const first = await sweepOpenRefunds({ state: createSweepState(null) });
    expect(first).toMatchObject({ returnsScanned: 1, returnsSettled: 1 });
    expect((await ReturnRequest.findById(rr._id).lean()).refund.status).toBe('completed');
    // (That this ₹500-of-₹800 return leaves the order `paid` is #961's fix and its test —
    // develop still counts the return's refundDetails copy twice until #961 is merged.)
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);

    const second = await sweepOpenRefunds({ state: createSweepState(null) });
    expect(second).toMatchObject({ returnsScanned: 0, returnsSettled: 0 });
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
    expect(gw.created).toHaveLength(0); // it never sends money
  });

  it('a return refund still settling at Razorpay is left as it is', async () => {
    const { rr } = await seedReturn('pending');
    expect(await sweepOpenRefunds({ state: createSweepState(null) })).toMatchObject({ returnsScanned: 1, returnsSettled: 0 });
    expect((await ReturnRequest.findById(rr._id).lean()).refund.status).toBe('processing');
  });

  it('the returns are still checked when the order walk stopped because Razorpay was not answering', async () => {
    const { rr } = await seedReturn('processed');
    for (let i = 0; i < 3; i += 1) {
      const s = await seed();
      await cancelA(s.order);
    }
    gw.listForbidden = true; // the order check fails; reading one refund by id still works
    gw.allFlaky = 1000;

    const out = await sweepOpenRefunds({ state: createSweepState(null) });

    expect(out).toMatchObject({ stopped: true, returnsScanned: 1, returnsSettled: 1 });
    expect((await ReturnRequest.findById(rr._id).lean()).refund.status).toBe('completed');
  });

  it('a return whose refund id Razorpay does not know is skipped, not counted as Razorpay down', async () => {
    const a = await seedReturn('processed');
    const b = await seedReturn('processed');
    const c = await seedReturn('processed');
    const d = await seedReturn('processed');
    // Three refund ids Razorpay has never heard of (permanent 400), then a good one.
    for (const x of [a, b, c]) gw.refunds.splice(gw.refunds.indexOf(x.refund), 1);

    const out = await sweepOpenRefunds({ state: createSweepState(null) });

    expect(out).toMatchObject({ returnsScanned: 4, returnsSettled: 1, permanentFailures: 3, stopped: false });
    expect((await ReturnRequest.findById(d.rr._id).lean()).refund.status).toBe('completed');
  });

  it('a return refund Razorpay failed is marked failed, so it shows as owed again', async () => {
    const { rr } = await seedReturn('failed');
    expect(await sweepOpenRefunds({ state: createSweepState(null) })).toMatchObject({ returnsSettled: 1 });
    expect((await ReturnRequest.findById(rr._id).lean()).refund.status).toBe('failed');
  });
});

describe('setting a refund\'s status by hand (admin, Accounts, Marketing head)', () => {
  const uid = () => new mongoose.Types.ObjectId();
  const staff = (team, isHead = false, active = true) => ({ _id: uid(), name: `${team} person`, role: 'staff', staff: { active, team, isHead } });
  const admin = () => ({ _id: uid(), name: 'Owner', role: 'admin' });
  const reqOf = (user) => ({ user, ip: '127.0.0.1', headers: {}, get: () => '' });
  const paid = { offlineMethod: 'bank_transfer', reference: 'UTR123456' };

  /** A workflow order with line A cancelled and its ₹500 refund owed. */
  const owed = async (over = {}) => {
    const s = await seed(over);
    await Order.updateOne({ _id: s.order._id }, { $set: { 'workflow.enteredAt': new Date(), 'workflow.open': true } });
    const c = await cancelA(s.order);
    return { ...s, c };
  };
  const refundOf = async (order) => (await reload(order)).cancellations[0].refund;

  it.each([
    ['admin', () => admin()],
    ['an Accounts member', () => staff('accounts')],
    ['the Marketing head', () => staff('marketing', true)],
  ])('%s can mark a refund as paid, with how and a reference', async (_who, make) => {
    const { order, payment, c } = await owed();
    const actor = make();

    const view = await markRefunded(actor, String(order._id), String(c._id), paid, reqOf(actor));

    const refund = await refundOf(order);
    expect(refund.status).toBe('completed');
    expect(refund.offlineMethod).toBe('bank_transfer');
    expect(refund.offlineReference).toBe('UTR123456');
    expect(refund.razorpayRefundId).toBeFalsy();
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
    expect(gw.created).toHaveLength(0); // nothing is sent to Razorpay
    // The panel then offers no refund button on it — only "not refunded".
    const row = view.cancellations[0];
    expect(row).toMatchObject({ refundStatus: 'completed', canSendRefund: false, canMarkRefunded: false, canMarkNotRefunded: true });
    const log = (await reload(order)).workflow.history.at(-1);
    expect(log).toMatchObject({ action: 'refund_marked_paid', byName: actor.name });
    expect(log.note).toContain('UTR123456');
  });

  it.each([
    ['a Marketing member', () => staff('marketing')],
    ['a Sales head', () => staff('sales', true)],
    ['Operations', () => staff('operations')],
    ['Procurement', () => staff('procurement', true)],
    ['a deactivated Accounts member', () => staff('accounts', false, false)],
    ['a customer', () => ({ _id: uid(), name: 'C', role: 'user' })],
  ])('%s is refused (403) and nothing changes', async (_who, make) => {
    const { order, payment, c } = await owed();
    const actor = make();

    await expect(markRefunded(actor, String(order._id), String(c._id), paid, reqOf(actor))).rejects.toMatchObject({ statusCode: 403 });
    await expect(markNotRefunded(actor, String(order._id), String(c._id), { reason: 'entered by mistake' }, reqOf(actor))).rejects.toMatchObject({ statusCode: 403 });

    expect((await refundOf(order)).status).toBe('pending');
    expect((await Payment.findById(payment._id).lean()).refundAmount || 0).toBe(0);
  });

  it('pressed twice records one refund', async () => {
    const { order, payment, c } = await owed();
    const actor = admin();
    const press = () => markRefunded(actor, String(order._id), String(c._id), paid, reqOf(actor));

    const results = await Promise.allSettled([press(), press()]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected').reason).toMatchObject({ statusCode: 409 });
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
  });

  it('needs a method and a reference', async () => {
    const { order, c } = await owed();
    const actor = admin();
    await expect(markRefunded(actor, String(order._id), String(c._id), { offlineMethod: 'bank_transfer', reference: ' ' }, reqOf(actor))).rejects.toMatchObject({ statusCode: 400 });
    await expect(markRefunded(actor, String(order._id), String(c._id), { offlineMethod: 'wire', reference: 'UTR123456' }, reqOf(actor))).rejects.toMatchObject({ statusCode: 400 });
    expect((await refundOf(order)).status).toBe('pending');
  });

  // Owner, 2026-12-11: any Accounts member, at any amount (was a ₹25,000 member limit).
  it('an Accounts member can mark a refund by hand; sales and procurement cannot', async () => {
    const { order, c } = await owed();
    for (const who of [staff('sales'), staff('sales', true), staff('procurement')]) {
      await expect(markRefunded(who, String(order._id), String(c._id), paid, reqOf(who))).rejects.toMatchObject({ statusCode: 403 });
    }
    expect((await refundOf(order)).status).toBe('pending');
    const member = staff('accounts');
    await markRefunded(member, String(order._id), String(c._id), paid, reqOf(member));
    expect((await refundOf(order)).status).toBe('completed');
    // A second press records nothing more.
    await expect(markRefunded(member, String(order._id), String(c._id), paid, reqOf(member))).rejects.toMatchObject({ statusCode: 409 });
  });

  it('"not refunded" withdraws a refund recorded by hand, with a reason, and it is owed again', async () => {
    const { order, payment, c } = await owed();
    const actor = staff('marketing', true);
    await markRefunded(actor, String(order._id), String(c._id), paid, reqOf(actor));

    await expect(markNotRefunded(actor, String(order._id), String(c._id), { reason: '' }, reqOf(actor))).rejects.toMatchObject({ statusCode: 400 });
    const view = await markNotRefunded(actor, String(order._id), String(c._id), { reason: 'The bank returned the transfer' }, reqOf(actor));

    expect((await refundOf(order)).status).toBe('pending');
    expect((await Payment.findById(payment._id).lean()).refundAmount || 0).toBe(0);
    expect(view.cancellations[0]).toMatchObject({ refundStatus: 'pending', canMarkRefunded: true, canMarkNotRefunded: false });
    const log = (await reload(order)).workflow.history.at(-1);
    expect(log).toMatchObject({ action: 'refund_marked_unpaid', byName: actor.name });
    expect(log.note).toContain('The bank returned the transfer');
  });

  it('a refund Razorpay itself reports can never be marked "not refunded"', async () => {
    const { order, payment, paymentId, c } = await owed();
    dashboardRefund(paymentId, 50000);
    await reconcileOrderRefunds(String(order._id));
    expect((await refundOf(order)).status).toBe('completed');
    const actor = admin();

    await expect(markNotRefunded(actor, String(order._id), String(c._id), { reason: 'customer says not received' }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 409 });

    expect((await refundOf(order)).status).toBe('completed');
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
    expect((await markRefundedView(actor, order)).canMarkNotRefunded).toBe(false);
  });

  it('a refund still with Razorpay that Razorpay then fails becomes owed again', async () => {
    const { order, paymentId, c } = await owed();
    const r = dashboardRefund(paymentId, 50000, 'pending');
    await reconcileOrderRefunds(String(order._id));
    expect((await refundOf(order)).status).toBe('processing');
    r.status = 'failed';
    const actor = staff('accounts', true);

    await markNotRefunded(actor, String(order._id), String(c._id), { reason: 'Razorpay shows it failed' }, reqOf(actor));

    expect((await refundOf(order)).status).toBe('failed');
  });

  it('a refund not recorded as paid has nothing to undo', async () => {
    const { order, c } = await owed();
    const actor = admin();
    await expect(markNotRefunded(actor, String(order._id), String(c._id), { reason: 'just checking' }, reqOf(actor))).rejects.toMatchObject({ statusCode: 409 });
  });

  it('an unknown order or refund is 404, never a silent success', async () => {
    const { order } = await owed();
    const actor = admin();
    await expect(markRefunded(actor, String(uid()), String(uid()), paid, reqOf(actor))).rejects.toMatchObject({ statusCode: 404 });
    await expect(markRefunded(actor, String(order._id), String(uid()), paid, reqOf(actor))).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('marking by hand cannot pin a Razorpay refund on the wrong line', () => {
  const uid = () => new mongoose.Types.ObjectId();
  const admin = () => ({ _id: uid(), name: 'Owner', role: 'admin' });
  const reqOf = (user) => ({ user, ip: '127.0.0.1', headers: {}, get: () => '' });

  /** Two equal ₹500 lines, A and B, both cancelled, both refunds owed. */
  const twoEqualLines = async () => {
    const s = await seed({
      items: [
        { product: uid(), name: 'A', price: 500, quantity: 1 },
        { product: uid(), name: 'B', price: 500, quantity: 1 },
      ],
      subtotal: 1000, totalAmount: 1000,
    });
    await Payment.updateOne({ _id: s.payment._id }, { $set: { amount: 1000 } });
    gw.payments.set(s.paymentId, { amount: 100000, created_at: ++clock });
    await Order.updateOne({ _id: s.order._id }, { $set: { 'workflow.enteredAt': new Date(), 'workflow.open': true } });
    for (const item of s.order.items) {
      const res = await cancellationService.cancelLines(String(s.order._id), { lines: [{ itemId: String(item._id), quantity: 1 }] }, {});
      expect(res.success).toBe(true);
    }
    const [a, b] = (await reload(s.order)).cancellations;
    return { ...s, a, b };
  };

  it('a line already refunded or being sent BEFORE the press is refused in its own words, without asking Razorpay', async () => {
    const { order, a, b } = await twoEqualLines();
    await Order.updateOne({ _id: order._id, 'cancellations._id': a._id }, { $set: { 'cancellations.$.refund.status': 'completed' } });
    await Order.updateOne({ _id: order._id, 'cancellations._id': b._id }, { $set: { 'cancellations.$.refund.status': 'processing', 'cancellations.$.refund.razorpayRefundId': 'rfnd_inflight1' } });
    const spy = jest.spyOn(razorpayService, 'fetchPaymentRefundState');
    const actor = admin();
    try {
      const doneErr = await markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'upi', reference: 'UTR12345' }, reqOf(actor)).catch((e) => e);
      expect(doneErr).toMatchObject({ statusCode: 409 });
      expect(doneErr.message).toMatch(/already marked refunded/);
      expect(doneErr.message).not.toMatch(/Razorpay already shows/);

      const sendingErr = await markRefunded(actor, String(order._id), String(b._id), { offlineMethod: 'upi', reference: 'UTR12345' }, reqOf(actor)).catch((e) => e);
      expect(sendingErr).toMatchObject({ statusCode: 409 });
      expect(sendingErr.message).toMatch(/already being sent \(rfnd_inflight1\)/);
      expect(sendingErr.message).not.toMatch(/Razorpay already shows/);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    const [ra, rb] = (await reload(order)).cancellations;
    expect(ra.refund.offlineReference).toBeFalsy();
    expect(rb.refund.offlineReference).toBeFalsy();
  });

  it('A refunded in the dashboard, then marked by hand with "4321": A takes the Razorpay refund, B stays owed', async () => {
    const { order, payment, paymentId, a, b } = await twoEqualLines();
    const r = dashboardRefund(paymentId, 50000);
    const actor = admin();

    await expect(markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'other', reference: '4321' }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 409 });

    let [ra, rb] = (await reload(order)).cancellations;
    expect(ra.refund).toMatchObject({ status: 'completed', razorpayRefundId: r.id });
    expect(ra.refund.offlineReference).toBeFalsy(); // nothing recorded by hand
    expect(rb.refund.status).toBe('pending');

    // The automatic check afterwards has nothing left to place — B is NOT marked refunded.
    expect(await sweepOpenRefunds({ state: createSweepState(null) })).toMatchObject({ recorded: 0, unmatched: 0 });
    [ra, rb] = (await reload(order)).cancellations;
    expect(rb.refund.status).toBe('pending');
    expect(rb.refund.razorpayRefundId).toBeFalsy();
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
    expect(String(rb._id)).toBe(String(b._id));
  });

  it('with a Razorpay refund nobody can place, a hand mark is refused unless its reference is that rfnd_ id', async () => {
    const { order, paymentId, a } = await twoEqualLines();
    const odd = dashboardRefund(paymentId, 20000); // ₹200: matches no line
    const actor = admin();

    await expect(markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'bank_transfer', reference: 'UTR998877' }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 409 });
    // Its id is not this line's amount either, so it is refused as evidence too.
    await expect(markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'other', reference: odd.id }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await reload(order)).cancellations.map((c) => c.refund.status)).toEqual(['pending', 'pending']);
  });

  it('an rfnd_ reference Razorpay does not hold is refused', async () => {
    const { order, a } = await twoEqualLines();
    const actor = admin();
    await expect(markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'other', reference: 'rfnd_madeup123' }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 400 });
    expect((await reload(order)).cancellations[0].refund.status).toBe('pending');
  });

  it('a dashboard refund described in words needs its rfnd_ id', async () => {
    const { order, a } = await twoEqualLines();
    const actor = admin();
    await expect(markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'other', reference: 'Razorpay dashboard' }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it('records the full amount owed only — a smaller amount is refused, never "refunded" with money still due', async () => {
    const { order, payment, a } = await twoEqualLines();
    const actor = admin();
    await expect(markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'upi', reference: 'UPI12345', amount: 300 }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 400 });
    expect((await reload(order)).cancellations[0].refund.status).toBe('pending');

    await markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'upi', reference: 'UPI12345', amount: 500 }, reqOf(actor));
    expect((await reload(order)).cancellations[0].refund).toMatchObject({ status: 'completed', amountPaise: 50000 });
    expect((await Payment.findById(payment._id).lean()).refundAmount).toBe(500);
  });

  it('when Razorpay cannot be asked, nothing is recorded by hand', async () => {
    const { order, a } = await twoEqualLines();
    gw.listForbidden = true;
    gw.allFlaky = 1000;
    const actor = admin();
    await expect(markRefunded(actor, String(order._id), String(a._id), { offlineMethod: 'upi', reference: 'UPI12345' }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 502 });
    expect((await reload(order)).cancellations[0].refund.status).toBe('pending');
  });
});

describe('a refund stuck "being sent" with no Razorpay id has a way out', () => {
  const uid = () => new mongoose.Types.ObjectId();
  const admin = () => ({ _id: uid(), name: 'Owner', role: 'admin' });
  const reqOf = (user) => ({ user, ip: '127.0.0.1', headers: {}, get: () => '' });

  const stuck = async (minutesAgo) => {
    const s = await seed();
    await Order.updateOne({ _id: s.order._id }, { $set: { 'workflow.enteredAt': new Date(), 'workflow.open': true } });
    const c = await cancelA(s.order);
    await Order.updateOne({ _id: s.order._id, 'cancellations._id': c._id }, { $set: {
      'cancellations.$.refund.status': 'processing',
      'cancellations.$.refund.amountPaise': 50000,
      'cancellations.$.refund.initiatedAt': new Date(Date.now() - minutesAgo * 60_000),
    } });
    return { ...s, c };
  };

  it('Razorpay has nothing for it: "not refunded" makes it owed again, and the panel offers it', async () => {
    const { order, c } = await stuck(60);
    const actor = admin();
    expect((await markRefundedView(actor, order)).canMarkNotRefunded).toBe(true);

    const view = await markNotRefunded(actor, String(order._id), String(c._id), { reason: 'server restarted mid-refund' }, reqOf(actor));

    expect((await reload(order)).cancellations[0].refund.status).toBe('failed');
    expect(view.cancellations[0]).toMatchObject({ canMarkRefunded: true });
    expect(gw.created).toHaveLength(0);
  });

  it('a press from moments ago is left alone — it may still be on its way', async () => {
    const { order, c } = await stuck(1);
    const actor = admin();
    await expect(markNotRefunded(actor, String(order._id), String(c._id), { reason: 'looks stuck to me' }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await reload(order)).cancellations[0].refund.status).toBe('processing');
  });

  it('if Razorpay did get it, the check records it and it is never freed', async () => {
    const { order, paymentId, c } = await stuck(60);
    gw.refunds.push({ id: 'rfnd_lostreply1', payment_id: paymentId, amount: 50000, status: 'processed',
      notes: { orderId: String(order._id), cancellationId: String(c._id) }, created_at: ++clock });
    const actor = admin();

    await expect(markNotRefunded(actor, String(order._id), String(c._id), { reason: 'looks stuck to me' }, reqOf(actor)))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await reload(order)).cancellations[0].refund).toMatchObject({ status: 'completed', razorpayRefundId: 'rfnd_lostreply1' });
  });
});

const { getOrder: teamOrderView } = await import('../services/teamWorkflowService.js');
async function markRefundedView(actor, order) {
  return (await teamOrderView(actor, String(order._id))).cancellations[0];
}
