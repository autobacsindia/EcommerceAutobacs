/**
 * Payment Integration Tests — Razorpay (HTTP contract)
 *
 * Exercises the payment ROUTES via supertest against the real Express app:
 *   - create-order (authoritative amount from DB, not the client)
 *   - verify-payment signature verification (fraud prevention)
 *   - verify-payment's post-refactor contract: it validates + defers, and DOES NOT
 *     write to the DB — the webhook is the sole payment writer.
 *   - webhook signature gate
 *
 * The Razorpay SDK is mocked (no network). This suite runs against the shared
 * standalone in-memory Mongo from setup.js, which cannot run transactions — so the
 * money-critical webhook idempotency / concurrent-delivery dedup is covered
 * separately in razorpayWebhookRace.test.js (real replica set). Don't duplicate that
 * assertion here; a standalone-DB "no duplicate payments" check is meaningless because
 * verify-payment never creates a payment at all.
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import crypto from 'crypto';

// razorpayService's singleton constructor (imported transitively by app.js) throws
// without these — set BEFORE app.js is imported.
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'test_secret_key_1234567890abcdef';
// Webhook signature middleware 500s if this is unset — set it so the invalid-signature
// path returns a real 400 (bad signature) rather than a config error.
process.env.RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret';

const RAZORPAY_SECRET = process.env.RAZORPAY_KEY_SECRET;

// Mock the Razorpay SDK so create-order / verify-payment are deterministic (no network).
// orders.create echoes the requested amount; payments.fetch resolves a captured payment.
// NOTE: a plain class (not jest.fn) on purpose — jest.config's resetMocks:true would wipe
// a jest.fn().mockImplementation between tests and make the SDK return undefined.
jest.unstable_mockModule('razorpay', () => ({
  default: class MockRazorpay {
    constructor() {
      this.orders = {
        create: async (opts) => ({
          id: `order_mock_${Date.now()}`,
          amount: opts.amount,
          currency: opts.currency,
          receipt: opts.receipt,
        }),
      };
      this.payments = {
        fetch: async (id) => ({
          id, status: 'captured', method: 'card', amount: 100000, currency: 'INR',
        }),
      };
    }
  },
}));

// Import app + models AFTER the mock + env are in place.
const { app } = await import('../app.js');
const request = (await import('supertest')).default;
const { default: Order } = await import('../models/Order.js');
const { default: Payment } = await import('../models/Payment.js');

// ── Helpers ───────────────────────────────────────────────────────────────────

const BASE = '/api/v1/razorpay';

const TEST_USER = {
  name: 'Test User',
  email: 'payment-test@example.com',
  password: 'SecurePass123!',
};

let authToken;
let userId;
let testOrder;

async function registerUser() {
  const res = await request(app).post('/api/v1/auth/register').send(TEST_USER);
  // accessToken is delivered as an httpOnly cookie (not the body). Its value is the JWT,
  // so we lift it out and present it as a Bearer token — which also exempts requests
  // from CSRF (browsers never send Bearer cross-site).
  userId = res.body.user.id;
  const cookies = res.headers['set-cookie'] || [];
  const accessCookie = cookies.find((c) => c.startsWith('accessToken='));
  authToken = accessCookie ? accessCookie.split(';')[0].split('=')[1] : undefined;
}

async function createTestOrder(overrides = {}) {
  return Order.create({
    user: userId,
    orderNumber: `ORD-${Date.now()}`,
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Test Product', quantity: 1, price: 1000 }],
    subtotal: 1000,
    totalAmount: 1000,
    shippingAddress: {
      fullName: 'Test User', addressLine1: '123 Test St', city: 'Test City',
      state: 'Test State', postalCode: '123456', phone: '9876543210',
    },
    paymentMethod: 'razorpay',
    status: 'awaiting_payment',
    ...overrides,
  });
}

function validSignature(orderId, paymentId) {
  return crypto.createHmac('sha256', RAZORPAY_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
}

// Authenticated requests carry a Bearer token, which also exempts them from CSRF
// (browsers never send Bearer cross-site) — see csrfMiddleware.
function authed(method, path) {
  return request(app)[method](path).set('Authorization', `Bearer ${authToken}`);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Payment — create-order', () => {
  beforeEach(registerUser);

  it('creates a Razorpay order using the DB order amount, not the client amount', async () => {
    testOrder = await createTestOrder();

    const res = await authed('post', `${BASE}/create-order`).send({
      orderId: testOrder._id.toString(),
      amount: 999999, // hostile client amount — must be ignored
      currency: 'INR',
      receipt: testOrder.orderNumber,
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.orderId).toBeDefined();
    expect(res.body.data.amount).toBe(100000); // ₹1000 from DB → paise, NOT 999999
  });

  // The PIN code is mandatory before any money moves. Order creation already refuses
  // a bad one; this is the same rule held again at the payment door.
  it.each(['12', '68201', 'ABC123', '012345'])('refuses (400) to open a Razorpay order when the delivery PIN is "%s"', async (pin) => {
    testOrder = await createTestOrder({
      shippingAddress: {
        fullName: 'Test User', addressLine1: '123 Test St', city: 'Test City',
        state: 'Test State', postalCode: pin, phone: '9876543210',
      },
    });
    const res = await authed('post', `${BASE}/create-order`).send({
      orderId: testOrder._id.toString(), currency: 'INR', receipt: testOrder.orderNumber,
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('PIN_CODE_REQUIRED');
    expect(res.body.message).toMatch(/PIN code/);
    const fresh = await Order.findById(testOrder._id).lean();
    expect(fresh.razorpayOrderId ?? null).toBeNull();
  });

  it('refuses (400) to open a Razorpay order when the delivery PIN is missing altogether', async () => {
    testOrder = await createTestOrder();
    // The schema requires a PIN, so only an old or imported record can lack one.
    await Order.collection.updateOne({ _id: testOrder._id }, { $unset: { 'shippingAddress.postalCode': '' } });
    const res = await authed('post', `${BASE}/create-order`).send({
      orderId: testOrder._id.toString(), currency: 'INR', receipt: testOrder.orderNumber,
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('PIN_CODE_REQUIRED');
  });

  it('refuses (409) to open a second Razorpay order for an order that is already paid', async () => {
    testOrder = await createTestOrder({ status: 'processing', paymentStatus: 'paid' });

    const res = await authed('post', `${BASE}/create-order`).send({
      orderId: testOrder._id.toString(),
      currency: 'INR',
      receipt: testOrder.orderNumber,
    });

    expect(res.statusCode).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('ORDER_ALREADY_PAID');
    expect(res.body.message).toMatch(/already paid/i);
    // No gateway order was opened or stored for it.
    const fresh = await Order.findById(testOrder._id).lean();
    expect(fresh.razorpayOrderId ?? null).toBeNull();
  });

  describe('a payment already taken on the current Razorpay order (audit 2026-12-21)', () => {
    let razorpayService;
    beforeAll(async () => { razorpayService = (await import('../services/razorpayService.js')).default; });
    afterEach(() => jest.restoreAllMocks());

    const retry = (order) => authed('post', `${BASE}/create-order`).send({
      orderId: order._id.toString(), currency: 'INR', receipt: order.orderNumber,
    });

    it('a CAPTURED payment that is still being confirmed → 409 PAYMENT_CONFIRMING, no new Razorpay order', async () => {
      testOrder = await createTestOrder();
      await Order.updateOne({ _id: testOrder._id }, { razorpayOrderId: 'order_first' });
      jest.spyOn(razorpayService, 'fetchOrderPayments').mockResolvedValue([
        { id: 'pay_1', status: 'captured', order_id: 'order_first', created_at: Math.floor(Date.now() / 1000) },
      ]);
      // The confirm attempt fails this time (e.g. a transient error) — still no second charge.
      jest.spyOn(razorpayService, 'reconcileOrder').mockRejectedValue(new Error('transient'));
      const create = jest.spyOn(razorpayService, 'createOrder');

      const res = await retry(testOrder);
      expect(res.statusCode).toBe(409);
      expect(res.body.code).toBe('PAYMENT_CONFIRMING');
      expect(create).not.toHaveBeenCalled();
      expect((await Order.findById(testOrder._id).lean()).razorpayOrderId).toBe('order_first');
    });

    it('a captured payment that confirms now → 409 ORDER_ALREADY_PAID', async () => {
      testOrder = await createTestOrder();
      await Order.updateOne({ _id: testOrder._id }, { razorpayOrderId: 'order_first' });
      jest.spyOn(razorpayService, 'fetchOrderPayments').mockResolvedValue([{ id: 'pay_1', status: 'captured' }]);
      jest.spyOn(razorpayService, 'reconcileOrder').mockResolvedValue({ recovered: true, paymentId: 'pay_1' });
      const res = await retry(testOrder);
      expect(res.statusCode).toBe(409);
      expect(res.body.code).toBe('ORDER_ALREADY_PAID');
    });

    it('a recently AUTHORIZED payment also blocks; an old one or a failed one does not', async () => {
      const now = Math.floor(Date.now() / 1000);
      testOrder = await createTestOrder();
      await Order.updateOne({ _id: testOrder._id }, { razorpayOrderId: 'order_first' });
      const list = jest.spyOn(razorpayService, 'fetchOrderPayments')
        .mockResolvedValue([{ id: 'pay_a', status: 'authorized', created_at: now - 60 }]);
      expect((await retry(testOrder)).body.code).toBe('PAYMENT_CONFIRMING');

      list.mockResolvedValue([
        { id: 'pay_old', status: 'authorized', created_at: now - 3 * 60 * 60 },
        { id: 'pay_f', status: 'failed', created_at: now - 60 },
      ]);
      const ok = await retry(testOrder);
      expect(ok.statusCode).toBe(200);
    });

    it('a Retry remembers both attempts, and a payment on the FIRST one then blocks a third', async () => {
      testOrder = await createTestOrder();
      await Order.updateOne({ _id: testOrder._id }, { razorpayOrderId: 'order_first' });
      const list = jest.spyOn(razorpayService, 'fetchOrderPayments').mockResolvedValue([]);
      const second = await retry(testOrder);
      expect(second.statusCode).toBe(200);
      const saved = await Order.findById(testOrder._id).lean();
      expect(saved.razorpayOrderIds).toEqual(['order_first', second.body.data.orderId]);
      expect(saved.razorpayOrderId).toBe(second.body.data.orderId);

      list.mockImplementation(async (id) => (id === 'order_first' ? [{ id: 'pay_1', status: 'captured' }] : []));
      jest.spyOn(razorpayService, 'reconcileOrder').mockRejectedValue(new Error('transient'));
      expect((await retry(testOrder)).body.code).toBe('PAYMENT_CONFIRMING');
    });

    it('when Razorpay cannot be asked, paying is not blocked', async () => {
      testOrder = await createTestOrder();
      await Order.updateOne({ _id: testOrder._id }, { razorpayOrderId: 'order_first' });
      jest.spyOn(razorpayService, 'fetchOrderPayments').mockRejectedValue(new Error('razorpay down'));
      expect((await retry(testOrder)).statusCode).toBe(200);
    });
  });

  it('refuses (409) to open a Razorpay order for a CANCELLED order', async () => {
    testOrder = await createTestOrder({ status: 'cancelled', paymentStatus: 'pending' });
    const res = await authed('post', `${BASE}/create-order`).send({
      orderId: testOrder._id.toString(), currency: 'INR', receipt: testOrder.orderNumber,
    });
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ORDER_CANCELLED');
    expect((await Order.findById(testOrder._id).lean()).razorpayOrderId ?? null).toBeNull();
  });

  it('rejects create-order for a non-existent order', async () => {
    const res = await authed('post', `${BASE}/create-order`).send({
      orderId: new mongoose.Types.ObjectId().toString(),
      currency: 'INR',
      receipt: 'receipt_123',
    });
    expect(res.statusCode).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('rejects create-order without auth or session', async () => {
    const res = await request(app).post(`${BASE}/create-order`).send({
      orderId: new mongoose.Types.ObjectId().toString(),
      currency: 'INR',
      receipt: 'receipt_123',
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });
});

describe('Payment — verify-payment signature (FRAUD PREVENTION)', () => {
  beforeEach(async () => {
    await registerUser();
    testOrder = await createTestOrder();
  });

  it('rejects an invalid signature', async () => {
    const razorpayOrderId = `order_${Date.now()}`;
    const razorpayPaymentId = `pay_${Date.now()}`;
    const res = await authed('post', `${BASE}/verify-payment`).send({
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: razorpayPaymentId,
      razorpay_signature: 'invalid_signature_123456789',
      orderId: testOrder._id.toString(),
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/verification failed|invalid signature/i);
  });

  it('rejects a tampered payment id (signature computed for a different id)', async () => {
    const razorpayOrderId = `order_${Date.now()}`;
    const sig = validSignature(razorpayOrderId, `pay_${Date.now()}`);
    const res = await authed('post', `${BASE}/verify-payment`).send({
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: `pay_TAMPERED_${Date.now()}`,
      razorpay_signature: sig,
      orderId: testOrder._id.toString(),
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('rejects a missing signature (validation)', async () => {
    const res = await authed('post', `${BASE}/verify-payment`).send({
      razorpay_order_id: `order_${Date.now()}`,
      razorpay_payment_id: `pay_${Date.now()}`,
      orderId: testOrder._id.toString(),
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 for a valid signature against a non-existent order', async () => {
    const razorpayOrderId = `order_${Date.now()}`;
    const razorpayPaymentId = `pay_${Date.now()}`;
    const res = await authed('post', `${BASE}/verify-payment`).send({
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: razorpayPaymentId,
      razorpay_signature: validSignature(razorpayOrderId, razorpayPaymentId),
      orderId: new mongoose.Types.ObjectId().toString(),
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('Payment — verify-payment defers to the webhook (does NOT write)', () => {
  beforeEach(async () => {
    await registerUser();
    testOrder = await createTestOrder();
  });

  it('accepts a valid signature but creates NO payment and leaves the order awaiting_payment', async () => {
    const razorpayOrderId = `order_${Date.now()}`;
    const razorpayPaymentId = `pay_${Date.now()}`;

    const res = await authed('post', `${BASE}/verify-payment`).send({
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: razorpayPaymentId,
      razorpay_signature: validSignature(razorpayOrderId, razorpayPaymentId),
      orderId: testOrder._id.toString(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toMatch(/awaiting webhook|signature verified/i);

    // Contract: the client callback is NOT a DB writer — the webhook is the sole
    // authority. Real payment confirmation + idempotency is covered in
    // razorpayWebhookRace.test.js (replica set).
    expect(await Payment.countDocuments({})).toBe(0);
    const fresh = await Order.findById(testOrder._id).lean();
    expect(fresh.status).toBe('awaiting_payment');
    expect(fresh.paymentStatus).not.toBe('paid');
  });
});

describe('Payment — late client failure/cancel reports never unpay an order', () => {
  beforeEach(async () => {
    await registerUser();
    testOrder = await createTestOrder({ paymentStatus: 'pending' });
  });

  // The page read the order as unpaid, then the webhook marked it paid, then the
  // client's "failed"/"dismissed" report arrived. It must not overwrite 'paid'.
  for (const [route, label] of [['payment-failed', 'failed'], ['payment-cancelled', 'cancelled']]) {
    it(`${route}: a capture landing after the read wins (409, still paid)`, async () => {
      const { default: orderRepository } = await import('../repositories/orderRepository.js');
      const stale = await orderRepository.findById(testOrder._id.toString());
      await Order.updateOne({ _id: testOrder._id }, { $set: { status: 'processing', paymentStatus: 'paid' } });
      const spy = jest.spyOn(orderRepository, 'findById').mockResolvedValueOnce(stale);

      const res = await authed('put', `/api/v1/orders/${testOrder._id}/${route}`).send({ reason: 'x' });
      spy.mockRestore();

      expect(res.statusCode).toBe(409);
      const fresh = await Order.findById(testOrder._id).lean();
      expect(fresh.paymentStatus).toBe('paid');
      expect(fresh.status).toBe('processing');
    });

    it(`${route}: an unpaid order is marked ${label}, with a history entry`, async () => {
      const res = await authed('put', `/api/v1/orders/${testOrder._id}/${route}`).send({ reason: 'x' });
      expect(res.statusCode).toBe(200);
      const fresh = await Order.findById(testOrder._id).lean();
      expect(fresh.paymentStatus).toBe(label);
      expect(fresh.status).toBe('awaiting_payment');
      expect(fresh.statusHistory.at(-1).reason).toMatch(/payment_(failed|cancelled)|x/);
    });
  }
});

describe('Payment — webhook signature gate', () => {
  it('rejects a webhook with no signature header', async () => {
    const res = await request(app)
      .post(`${BASE}/webhook`)
      .set('Content-Type', 'application/json')
      .send({ event: 'payment.captured' });
    expect([400, 403]).toContain(res.statusCode);
  });

  it('rejects a webhook with an invalid signature', async () => {
    const res = await request(app)
      .post(`${BASE}/webhook`)
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', 'not_a_valid_signature')
      .send({ event: 'payment.captured', payload: {} });
    expect([400, 403]).toContain(res.statusCode);
  });
});
