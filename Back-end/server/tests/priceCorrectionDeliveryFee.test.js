/**
 * Delivery-fee price corrections (reason delivery_fee, no product line), over HTTP:
 * money sent back from an order's delivery fees. Capped at the fees not yet sent back and
 * at what the order can still refund; counted once; the customer sees amount + reason only.
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

// Each test signs in several people inside the one-minute login window.
process.env.LOGIN_RATE_LIMIT_MAX = '1000';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: razorpayService } = await import('../services/razorpayService.js');
const { default: paymentRepository } = await import('../repositories/paymentRepository.js');

const BASE = '/api/v1';

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); jest.restoreAllMocks(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(role, staff) {
  n += 1;
  const email = `fee${n}@autobacs.test`;
  const password = 'SecurePass123!';
  await User.create({ name: `User ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(password, 10), role, ...(staff && { staff: { active: true, isHead: false, ...staff } }) });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  return (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
}
const as = (token) => ({ Authorization: `Bearer ${token}` });

/** The owner's example: ₹11,950 paid, two products. `withPayment` adds the Razorpay payment row. */
async function paidOrder({ priceA = 5000, priceB = 6950, qtyA = 1, withPayment = true, ...overrides } = {}) {
  const lineA = new mongoose.Types.ObjectId();
  const lineB = new mongoose.Types.ObjectId();
  const total = priceA * qtyA + priceB;
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [
      { _id: lineA, product: new mongoose.Types.ObjectId(), name: 'Fog lamp', price: priceA, quantity: qtyA },
      { _id: lineB, product: new mongoose.Types.ObjectId(), name: 'Seat cover', price: priceB, quantity: 1 },
    ],
    shippingAddress: { fullName: 'Ravi', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: total, shippingCost: 0, totalAmount: total, status: 'processing', paymentStatus: 'paid',
    ...overrides,
  });
  let payment = null;
  if (withPayment) {
    payment = await Payment.create({
      order: order._id, user: order.user, amount: total, gatewayPaymentId: `pay_${order._id}`,
      paymentGateway: 'razorpay', paymentMethod: 'upi', status: 'completed',
    });
    await Order.updateOne({ _id: order._id }, { $set: { payment: payment._id } });
  }
  return { id: String(order._id), lineA: String(lineA), lineB: String(lineB), paymentId: payment?._id };
}

let key = 0;
const form = (lineId, amount, extra = {}) => {
  key += 1;
  return { lineId, amount, reason: 'missed_offer', note: 'Offer code was not applied', clientKey: `form-key-${key}`, ...extra };
};
const url = (orderId, correctionId, action) => `${BASE}/staff/orders/${orderId}/price-corrections${correctionId ? `/${correctionId}/${action}` : ''}`;
const raise = (token, orderId, body) => request(app).post(url(orderId)).set(as(token)).send(body);
const act = (token, orderId, correctionId, action, body = {}) => request(app).post(url(orderId, correctionId, action)).set(as(token)).send(body);
const view = (token, orderId) => request(app).get(url(orderId)).set(as(token));
const utr = { method: 'bank_transfer', reference: 'UTR123456' };

const { default: ReturnRequest } = await import('../models/ReturnRequest.js');

/** Deepak's order shape: ₹32,500 product + ₹1,665.25 delivery fees = ₹34,165.25. */
const feeOrder = (over = {}) => paidOrder({
  priceA: 32500, priceB: 0, shippingCost: 1665.25,
  ...over,
}).then(async (o) => {
  // paidOrder sums the item prices; put the fees into the order and Payment totals too.
  // The fee snapshot is written raw: only the GST rate on it matters here.
  await Order.updateOne({ _id: o.id }, { $set: { subtotal: 32500, totalAmount: 34165.25, 'deliveryFees.gstOnFeesPercent': 18 } });
  if (o.paymentId) await Payment.updateOne({ _id: o.paymentId }, { $set: { amount: 34165.25 } });
  return o;
});
const feeForm = (amount, extra = {}) => {
  key += 1;
  return { amount, reason: 'delivery_fee', note: 'Delivery fee waived for the customer', clientKey: `fee-key-${key}`, ...extra };
};
const rzp = { method: 'razorpay', reference: 'rfnd_ABC123xyz' };

it('raise → approve → pay a delivery-fee refund once; the order is not rewritten; the money is counted', async () => {
  const gateway = jest.spyOn(razorpayService, 'refundPayment');
  const o = await feeOrder();
  const accountsHead = await login('staff', { team: 'accounts', isHead: true });
  const accounts = await login('staff', { team: 'accounts' });

  const v0 = (await view(accounts, o.id)).body;
  expect(v0.deliveryFees).toEqual({ charged: 1665.25, maxCorrection: 1665.25 });
  expect(v0.reasons.map((r) => r.value)).not.toContain('delivery_fee'); // line reasons only
  expect(v0.payoutMethods.map((m) => m.value)).toContain('razorpay');

  // More than the fees → refused with the figure.
  const over = await raise(accountsHead, o.id, feeForm(1665.26));
  expect(over.status).toBe(422);
  expect(over.body.message).toMatch(/more than the ₹1,665.25 of delivery fees/);

  // A double click makes one record.
  const body = feeForm(1665.25);
  const [a, b] = await Promise.all([raise(accountsHead, o.id, body), raise(accountsHead, o.id, body)]);
  expect([a.status, b.status].sort()).toEqual([200, 201]);
  expect(a.body.correction.id).toBe(b.body.correction.id);
  const id = a.body.correction.id;
  expect(a.body.correction).toMatchObject({
    deliveryFee: true, lineId: null, lineName: 'Delivery fees', amount: 1665.25, reasonLabel: 'Delivery fee refunded',
    gstRate: 0.18, taxable: 1411.23, gst: 254.02,
  });

  await act(accounts, o.id, id, 'approve').expect(200);
  // Approved: nothing of the fees is left to correct.
  expect((await view(accounts, o.id)).body.deliveryFees).toEqual({ charged: 1665.25, maxCorrection: 0 });
  expect((await raise(accountsHead, o.id, feeForm(1))).status).toBe(422);

  // Razorpay payout: the reference must be the Razorpay refund id.
  expect((await act(accounts, o.id, id, 'pay', { method: 'razorpay', reference: 'UTR999' })).status).toBe(400);
  const [p1, p2] = await Promise.all([act(accounts, o.id, id, 'pay', rzp), act(accounts, o.id, id, 'pay', rzp)]);
  expect([p1.status, p2.status]).toEqual([200, 200]);
  expect([p1.body.changed, p2.body.changed].filter(Boolean)).toHaveLength(1);
  expect(p1.body.correction.payout).toMatchObject({ method: 'razorpay', methodLabel: 'Razorpay refund', reference: 'rfnd_ABC123xyz' });

  const stored = await Order.findById(o.id).lean();
  expect(stored).toMatchObject({ totalAmount: 34165.25, shippingCost: 1665.25, paymentStatus: 'paid' });
  expect(stored.priceCorrections[0].lineId).toBeUndefined();
  expect((await Payment.findById(o.paymentId).lean()).refundAmount).toBe(1665.25); // once
  expect(gateway).not.toHaveBeenCalled();

  // Every screen's figure: the server's net.
  const admin = await login('admin');
  const detail = await request(app).get(`${BASE}/orders/${o.id}`).set(as(admin));
  expect(detail.body.order.net).toMatchObject({ orderTotal: 34165.25, corrections: 1665.25, finalAmount: 32500, lines: [] });
});

it('the customer sees "Delivery fee refunded" and the amount — never staff names, notes or the Razorpay reference', async () => {
  const customerToken = await login('customer');
  const customer = await User.findOne({ email: `fee${n}@autobacs.test` }).lean();
  const o = await feeOrder({ user: customer._id });
  const admin = await login('admin');
  const adminName = `User ${n}`;
  const id = (await raise(admin, o.id, feeForm(500)).expect(201)).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);
  await act(admin, o.id, id, 'pay', rzp).expect(200);

  const detail = await request(app).get(`${BASE}/orders/${o.id}`).set(as(customerToken));
  expect(detail.body.order.net).toMatchObject({ finalAmount: 33665.25, sentBack: 500 });
  expect(detail.body.order.net.feeCorrections).toEqual([expect.objectContaining({ amount: 500, reasonLabel: 'Delivery fee refunded', paid: true })]);
  const body = JSON.stringify(detail.body);
  expect(body).not.toMatch(/rfnd_ABC123xyz|Delivery fee waived|raisedBy|payoutReference/);
  expect(body).not.toContain(`"${adminName}"`);
  const list = await request(app).get(`${BASE}/orders`).set(as(customerToken));
  expect(list.body.orders.find((r) => String(r._id) === o.id).net).toMatchObject({ finalAmount: 33665.25 });
});

it('only Accounts (and the admin as overseer) create a fee refund; other staff get 403', async () => {
  const o = await feeOrder();
  const accounts = await login('staff', { team: 'accounts' });
  const accountsHead = await login('staff', { team: 'accounts', isHead: true });
  const admin = await login('admin');
  const marketingHead = await login('staff', { team: 'marketing', isHead: true });
  const sales = await login('staff', { team: 'sales' });
  const ops = await login('staff', { team: 'operations' });

  for (const token of [marketingHead, sales, ops]) {
    expect((await raise(token, o.id, feeForm(100))).status).toBe(403);
  }
  // The marketing head may still see the order's corrections, but not create a fee refund.
  const seen = (await view(marketingHead, o.id)).body;
  expect(seen).toMatchObject({ canRaise: true, canRaiseFees: false });
  expect((await view(accounts, o.id)).body.canRaiseFees).toBe(true);
  expect((await Order.findById(o.id).lean()).priceCorrections).toHaveLength(0);

  // An Accounts member raises; the existing rule applies: someone else in Accounts (or the admin) approves.
  const id = (await raise(accounts, o.id, feeForm(300)).expect(201)).body.correction.id;
  expect((await act(accounts, o.id, id, 'approve')).status).toBe(403); // maker-checker, unchanged
  expect((await act(marketingHead, o.id, id, 'approve')).status).toBe(403);
  await act(accountsHead, o.id, id, 'approve').expect(200);
  // Only Accounts / admin record the payout.
  for (const token of [marketingHead, sales, ops]) {
    expect((await act(token, o.id, id, 'pay', rzp)).status).toBe(403);
  }
  const paid = await act(accounts, o.id, id, 'pay', { method: 'bank_transfer', reference: 'UTR55501' });
  expect(paid.status).toBe(200);
  expect(paid.body.correction.status).toBe('paid');
  // The admin, as overseer, can also create one.
  expect((await raise(admin, o.id, feeForm(100))).status).toBe(201);
});

it('refuses a fee refund with a product, a product refund without one, and an order with no fees', async () => {
  const o = await feeOrder();
  const admin = await login('admin');
  expect((await raise(admin, o.id, feeForm(100, { lineId: o.lineA }))).status).toBe(400);
  expect((await raise(admin, o.id, feeForm(100, { reason: 'missed_offer' }))).status).toBe(400);
  const noFees = await paidOrder(); // shippingCost 0
  const r = await raise(admin, noFees.id, feeForm(100));
  expect(r.status).toBe(409);
  expect(r.body.message).toMatch(/charged no delivery fees/);
  expect((await Order.findById(o.id).lean()).priceCorrections).toHaveLength(0);
});

it('two fee refunds that fit alone but not together: only one can be approved', async () => {
  const o = await feeOrder();
  const admin = await login('admin');
  const first = (await raise(admin, o.id, feeForm(1000)).expect(201)).body.correction.id;
  const second = (await raise(admin, o.id, feeForm(1000)).expect(201)).body.correction.id;
  await act(admin, o.id, first, 'approve').expect(200);
  const late = await act(admin, o.id, second, 'approve');
  expect(late.status).toBe(422);
  expect(late.body.message).toMatch(/₹665.25 of delivery fees/);
});

it('a Razorpay refund id already recorded on the order cannot be recorded again as a fee refund', async () => {
  const o = await feeOrder({ refundDetails: { status: 'completed', amount: 10, transactionId: 'rfnd_ABC123xyz' } });
  const admin = await login('admin');
  const id = (await raise(admin, o.id, feeForm(100)).expect(201)).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);
  const dup = await act(admin, o.id, id, 'pay', rzp);
  expect(dup.status).toBe(409);
  expect(dup.body.message).toMatch(/already recorded on this order/);
  expect((await Order.findById(o.id).lean()).priceCorrections[0].status).toBe('approved');
});

it('the fee share an our-fault return already refunded is not available again', async () => {
  const o = await feeOrder();
  const admin = await login('admin');
  await ReturnRequest.collection.insertOne({
    order: new mongoose.Types.ObjectId(o.id), user: new mongoose.Types.ObjectId(), items: [],
    status: 'refunded', refund: { status: 'completed', finalAmount: 33000, shippingShare: 1665.25 }, createdAt: new Date(),
  });
  expect((await view(admin, o.id)).body.deliveryFees.maxCorrection).toBe(0);
  expect((await raise(admin, o.id, feeForm(1))).status).toBe(422);
});
