/**
 * Price corrections (services/priceCorrectionService.js), over HTTP: money sent back on
 * a live order for one product. The order is never rewritten; raise → approve → pay each
 * happen once however often they are pressed; and every later refund sees the correction.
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
  const email = `pc${n}@autobacs.test`;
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

it('raise → approve → pay: each happens once, the order is not rewritten, and the money is counted', async () => {
  const gateway = jest.spyOn(razorpayService, 'refundPayment');
  const o = await paidOrder();
  const marketingHead = await login('staff', { team: 'marketing', isHead: true });
  const accounts = await login('staff', { team: 'accounts' });

  // A double click on the form makes one record.
  const body = form(o.lineA, 800);
  const first = await raise(marketingHead, o.id, body);
  const again = await raise(marketingHead, o.id, body);
  expect(first.status).toBe(201);
  expect(again.status).toBe(200);
  expect(again.body.correction.id).toBe(first.body.correction.id);
  const id = first.body.correction.id;
  expect(first.body.correction).toMatchObject({
    sequence: 1, lineName: 'Fog lamp', amount: 800, status: 'awaiting_approval', reasonLabel: 'Offer not applied',
    gstRate: 0.18, taxable: 677.97, gst: 122.03,
  });

  // Waiting for approval commits nothing: the line and the order can still refund in full.
  let v = (await view(accounts, o.id)).body;
  expect(v.corrections).toHaveLength(1);
  expect(v.summary).toEqual({ orderTotal: 11950, sentBack: 0, toSend: 0, stillRefundable: 11950 });
  expect(v.lines.find((l) => l.lineId === o.lineA)).toMatchObject({ units: 1, paid: 5000, maxCorrection: 5000 });

  // The Marketing head asks; only Accounts / admin decide.
  expect((await act(marketingHead, o.id, id, 'approve')).status).toBe(403);
  expect((await act(accounts, o.id, id, 'pay', utr)).status).toBe(409); // not approved yet

  const approved = await act(accounts, o.id, id, 'approve');
  expect(approved.status).toBe(200);
  expect(approved.body).toMatchObject({ changed: true, correction: { status: 'approved' } });
  expect((await act(accounts, o.id, id, 'approve')).body.changed).toBe(false);
  v = (await view(accounts, o.id)).body;
  expect(v.summary).toEqual({ orderTotal: 11950, sentBack: 0, toSend: 800, stillRefundable: 11150 });
  expect(v.lines.find((l) => l.lineId === o.lineA)).toMatchObject({ paid: 4200, maxCorrection: 4200 });

  // Pay needs a method and a reference; the same reference twice records once.
  expect((await act(accounts, o.id, id, 'pay', { method: 'bank_transfer' })).status).toBe(400);
  expect((await act(accounts, o.id, id, 'pay', { method: 'paypal', reference: 'X1' })).status).toBe(400);
  expect((await act(accounts, o.id, id, 'pay', { ...utr, paidAt: new Date(Date.now() + 86400000).toISOString() })).status).toBe(400);
  const [p1, p2] = await Promise.all([act(accounts, o.id, id, 'pay', utr), act(accounts, o.id, id, 'pay', utr)]);
  expect([p1.status, p2.status]).toEqual([200, 200]);
  expect([p1.body.changed, p2.body.changed].filter(Boolean)).toHaveLength(1);
  expect((await act(accounts, o.id, id, 'pay', utr)).body.changed).toBe(false);
  expect((await act(accounts, o.id, id, 'pay', { ...utr, reference: 'OTHER' })).status).toBe(409);
  expect((await act(accounts, o.id, id, 'cancel', { reason: 'Changed our mind' })).status).toBe(409);

  const stored = await Order.findById(o.id).lean();
  expect(stored).toMatchObject({ totalAmount: 11950, subtotal: 11950, paymentStatus: 'paid', status: 'processing' });
  expect(stored.items[0].price).toBe(5000);
  expect(stored.priceCorrections).toHaveLength(1);
  expect(stored.priceCorrections[0]).toMatchObject({
    amountPaise: 80000, units: 1, status: 'paid', payoutMethod: 'bank_transfer', payoutReference: 'UTR123456', paymentIncremented: true,
  });
  expect(stored.refundSeq).toBe(1); // approving claimed the refund fence, once
  expect((await Payment.findById(o.paymentId).lean()).refundAmount).toBe(800); // added once
  expect(gateway).not.toHaveBeenCalled(); // nothing is sent to Razorpay from here

  v = (await view(accounts, o.id)).body;
  expect(v.summary).toEqual({ orderTotal: 11950, sentBack: 800, toSend: 0, stillRefundable: 11150 });
  expect(v.corrections[0].payout).toMatchObject({ method: 'bank_transfer', methodLabel: 'bank transfer', reference: 'UTR123456' });
});

it('refuses who may not, what does not fit, and orders that are not live', async () => {
  const o = await paidOrder();
  const admin = await login('admin');
  const sales = await login('staff', { team: 'sales' });
  const salesHead = await login('staff', { team: 'sales', isHead: true });
  const marketing = await login('staff', { team: 'marketing' });
  const procurement = await login('staff', { team: 'procurement' });

  for (const token of [sales, salesHead, marketing, procurement]) {
    expect((await raise(token, o.id, form(o.lineA, 800))).status).toBe(403);
  }
  expect((await view(salesHead, o.id)).status).toBe(200); // may look
  expect((await view(sales, o.id)).status).toBe(403);
  expect((await request(app).get(url(o.id))).status).toBe(401);

  // More than the customer paid for that product → refused with the figure, nothing saved.
  const over = await raise(admin, o.id, form(o.lineA, 5000.01));
  expect(over.status).toBe(422);
  expect(over.body.message).toMatch(/more than the ₹5,000 the customer paid for "Fog lamp"/);
  expect((await raise(admin, o.id, form(o.lineA, 0))).status).toBe(400);
  expect((await raise(admin, o.id, form(o.lineA, 0.5))).status).toBe(400);
  expect((await raise(admin, o.id, form(String(new mongoose.Types.ObjectId()), 100))).status).toBe(400);
  expect((await raise(admin, o.id, form(o.lineA, 100, { reason: 'because' }))).status).toBe(400);
  expect((await raise(admin, o.id, form(o.lineA, 100, { note: 'no' }))).status).toBe(400);
  expect((await raise(admin, o.id, form(o.lineA, 100, { clientKey: 'short' }))).status).toBe(400);
  expect((await raise(admin, String(new mongoose.Types.ObjectId()), form(o.lineA, 100))).status).toBe(404);
  expect((await Order.findById(o.id).lean()).priceCorrections).toHaveLength(0);

  const unpaid = await paidOrder({ paymentStatus: 'pending', status: 'awaiting_payment', withPayment: false });
  expect((await raise(admin, unpaid.id, form(unpaid.lineA, 100))).status).toBe(422);
  const cancelled = await paidOrder({ status: 'cancelled' });
  expect((await raise(admin, cancelled.id, form(cancelled.lineA, 100))).status).toBe(409);
});

it('two corrections that fit alone but not together: only one can be approved', async () => {
  const o = await paidOrder({ withPayment: false });
  const admin = await login('admin');
  const a = (await raise(admin, o.id, form(o.lineA, 3000))).body.correction.id;
  const b = (await raise(admin, o.id, form(o.lineA, 3000))).body.correction.id;

  const results = await Promise.all([act(admin, o.id, a, 'approve'), act(admin, o.id, b, 'approve')]);
  expect(results.filter((r) => r.status === 200 && r.body.changed)).toHaveLength(1);
  const loser = results.find((r) => r.status !== 200);
  expect([409, 422]).toContain(loser.status);

  // Pressed again after reloading, the loser is told the real reason.
  const loserId = results[0].status === 200 ? b : a;
  const retry = await act(admin, o.id, loserId, 'approve');
  expect(retry.status).toBe(422);
  expect(retry.body.message).toMatch(/more than the ₹2,000 the customer paid/);
  const stored = await Order.findById(o.id).lean();
  expect(stored.priceCorrections.filter((c) => c.status === 'approved')).toHaveLength(1);
  expect(stored.refundSeq).toBe(1);
});

// Owner, 2026-12-11: any Accounts member, at any amount (was a ₹25,000 member limit).
it.each([24999, 25000, 100000])('an Accounts member approves and pays a ₹%i correction, once', async (amount) => {
  const o = await paidOrder({ priceA: 150000, withPayment: false });
  const accounts = await login('staff', { team: 'accounts' });
  const marketingHead = await login('staff', { team: 'marketing', isHead: true });
  const salesHead = await login('staff', { team: 'sales', isHead: true });
  const id = (await raise(marketingHead, o.id, form(o.lineA, amount))).body.correction.id;

  expect((await act(salesHead, o.id, id, 'approve')).status).toBe(403);
  expect((await act(marketingHead, o.id, id, 'approve')).status).toBe(403);
  expect((await act(accounts, o.id, id, 'approve')).status).toBe(200);
  // A second press is a no-op, not a second approval.
  expect((await act(accounts, o.id, id, 'approve')).body.changed).toBe(false);
  expect((await act(accounts, o.id, id, 'pay', utr)).body.correction.status).toBe('paid');
  await act(accounts, o.id, id, 'pay', utr);
  const stored = await Order.findById(o.id).lean();
  expect(stored.priceCorrections).toHaveLength(1);
  expect(stored.priceCorrections[0].status).toBe('paid');
  expect(stored.refundSeq).toBe(1);
});

it('the person who raised a correction still cannot approve it, whatever the amount', async () => {
  const o = await paidOrder({ priceA: 150000, withPayment: false });
  const raiser = await login('staff', { team: 'accounts' });
  const other = await login('staff', { team: 'accounts' });
  const id = (await raise(raiser, o.id, form(o.lineA, 100000))).body.correction.id;
  expect((await act(raiser, o.id, id, 'approve')).status).toBe(403);
  expect((await act(other, o.id, id, 'approve')).status).toBe(200);
});

it('reject and cancel need a note, happen once, and free the amount again', async () => {
  const o = await paidOrder({ withPayment: false });
  const marketingHead = await login('staff', { team: 'marketing', isHead: true });
  const otherHead = await login('staff', { team: 'marketing', isHead: true });
  const accounts = await login('staff', { team: 'accounts' });

  // Rejected by Accounts, with a reason.
  const r = (await raise(marketingHead, o.id, form(o.lineA, 800))).body.correction.id;
  expect((await act(accounts, o.id, r, 'reject', {})).status).toBe(400);
  expect((await act(marketingHead, o.id, r, 'reject', { note: 'Not valid' })).status).toBe(403);
  expect((await act(accounts, o.id, r, 'reject', { note: 'Offer had ended' })).body.correction).toMatchObject({ status: 'rejected', decisionNote: 'Offer had ended' });
  expect((await act(accounts, o.id, r, 'reject', { note: 'Offer had ended' })).status).toBe(409);
  expect((await act(accounts, o.id, r, 'approve')).status).toBe(409);

  // Withdrawn by whoever raised it while it waits — not by someone else outside Accounts.
  const w = (await raise(marketingHead, o.id, form(o.lineA, 800))).body.correction.id;
  expect((await act(otherHead, o.id, w, 'cancel', { reason: 'Not mine' })).status).toBe(403);
  expect((await act(marketingHead, o.id, w, 'cancel', {})).status).toBe(400);
  expect((await act(marketingHead, o.id, w, 'cancel', { reason: 'Raised twice' })).body.correction.status).toBe('cancelled');
  expect((await act(marketingHead, o.id, w, 'cancel', { reason: 'Raised twice' })).status).toBe(409);

  // Approved, then cancelled by Accounts before any money moved: the room comes back.
  const c = (await raise(marketingHead, o.id, form(o.lineA, 800))).body.correction.id;
  await act(accounts, o.id, c, 'approve').expect(200);
  expect((await view(accounts, o.id)).body.summary.stillRefundable).toBe(11150);
  expect((await act(marketingHead, o.id, c, 'cancel', { reason: 'Wrong order' })).status).toBe(403);
  await act(accounts, o.id, c, 'cancel', { reason: 'Wrong order' }).expect(200);
  expect((await act(accounts, o.id, c, 'pay', utr)).status).toBe(409);
  const v = (await view(accounts, o.id)).body;
  expect(v.summary).toEqual({ orderTotal: 11950, sentBack: 0, toSend: 0, stillRefundable: 11950 });
  expect(v.lines.find((l) => l.lineId === o.lineA).maxCorrection).toBe(5000);
});

it('a later cancellation of that product refunds only what is left of it', async () => {
  const o = await paidOrder();
  const admin = await login('admin');
  const id = (await raise(admin, o.id, form(o.lineA, 800))).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);
  await act(admin, o.id, id, 'pay', utr).expect(200);

  const cancelled = await request(app).post(`${BASE}/orders/${o.id}/cancellations`).set(as(admin))
    .send({ lines: [{ itemId: o.lineA, quantity: 1 }], reason: 'out_of_stock', notes: 'Supplier has none' });
  expect(cancelled.status).toBeLessThan(300);
  const stored = await Order.findById(o.id).lean();
  // ₹5,000 line, ₹800 already sent back → ₹4,200, never ₹5,000 again.
  expect(stored.cancellations[0].refund.productValuePaise).toBe(420000);

  // Nothing is left on that product to correct; the other product is untouched.
  const v = (await view(admin, o.id)).body;
  expect(v.lines.find((l) => l.lineId === o.lineA)).toMatchObject({ units: 0, maxCorrection: 0 });
  expect(v.lines.find((l) => l.lineId === o.lineB)).toMatchObject({ units: 1, paid: 6950 });
  expect((await raise(admin, o.id, form(o.lineA, 100))).status).toBe(409);
});

it('the Accounts queue lists what waits for approval and what waits to be paid, newest first, by cursor', async () => {
  const admin = await login('admin');
  const accounts = await login('staff', { team: 'accounts' });
  const marketingHead = await login('staff', { team: 'marketing', isHead: true });
  const older = await paidOrder({ withPayment: false });
  const newer = await paidOrder({ withPayment: false });
  const untouched = await paidOrder({ withPayment: false });
  const a = (await raise(admin, older.id, form(older.lineA, 500))).body.correction.id;
  await raise(admin, newer.id, form(newer.lineB, 700));
  const queue = (tab, cursor) => request(app).get(`${BASE}/staff/price-corrections`).query({ tab, ...(cursor && { cursor }) }).set(as(accounts));

  expect((await request(app).get(`${BASE}/staff/price-corrections`).set(as(marketingHead))).status).toBe(403);
  expect((await queue('everything')).status).toBe(400);
  let rows = (await queue('approval')).body;
  expect(rows.rows.map((r) => r.orderId)).toEqual([newer.id, older.id]);
  expect(rows.rows.map((r) => r.orderId)).not.toContain(untouched.id);
  expect(rows.nextCursor).toBeNull();
  expect(rows.rows[0]).toMatchObject({ orderTotal: 11950, customerName: 'Ravi', corrections: [{ amount: 700, lineName: 'Seat cover', can: { approve: true } }] });
  // The cursor is "orders before this one".
  expect((await queue('approval', newer.id)).body.rows.map((r) => r.orderId)).toEqual([older.id]);
  expect((await queue('approval', older.id)).body.rows).toEqual([]);
  expect((await queue('to_pay')).body.rows).toEqual([]);

  await act(accounts, older.id, a, 'approve').expect(200);
  expect((await queue('approval')).body.rows.map((r) => r.orderId)).toEqual([newer.id]);
  rows = (await queue('to_pay')).body;
  expect(rows.rows.map((r) => r.orderId)).toEqual([older.id]);
  expect(rows.rows[0].corrections[0]).toMatchObject({ status: 'approved', can: { pay: true } });
  await act(accounts, older.id, a, 'pay', utr).expect(200);
  expect((await queue('to_pay')).body.rows).toEqual([]);
});

it('an order holds at most ten corrections', async () => {
  const o = await paidOrder({ withPayment: false });
  const admin = await login('admin');
  for (let i = 0; i < 10; i += 1) await raise(admin, o.id, form(o.lineA, 10)).expect(201);
  const eleventh = await raise(admin, o.id, form(o.lineA, 10));
  expect(eleventh.status).toBe(409);
  expect((await view(admin, o.id)).body.canRaise).toBe(false);
});

/* ── What every screen is told afterwards (utils/orderNet.js) ───────────────────────── */

/** A paid ₹800 correction on line A of a ₹11,950 order that belongs to a real customer. */
async function correctedOrder(overrides = {}) {
  const customerToken = await login('customer');
  const customer = await User.findOne({ email: `pc${n}@autobacs.test` }).lean();
  const o = await paidOrder({ user: customer._id, ...overrides });
  const admin = await login('admin');
  const id = (await raise(admin, o.id, form(o.lineA, 800)).expect(201)).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);
  await act(admin, o.id, id, 'pay', utr).expect(200);
  return { ...o, admin, customerToken };
}

it('the customer sees the final amount and the corrected line — never staff names, notes or the bank reference', async () => {
  const o = await correctedOrder();

  const detail = await request(app).get(`${BASE}/orders/${o.id}`).set(as(o.customerToken));
  expect(detail.status).toBe(200);
  expect(detail.body.order.totalAmount).toBe(11950); // the snapshot is untouched
  expect(detail.body.order.priceCorrections).toBeUndefined();
  expect(detail.body.order.net).toMatchObject({ orderTotal: 11950, corrections: 800, correctionsPaid: 800, sentBack: 800, finalAmount: 11150 });
  expect(detail.body.order.net.lines).toEqual([expect.objectContaining({ lineId: o.lineA, original: 5000, reduced: 800, total: 4200 })]);
  expect(JSON.stringify(detail.body)).not.toMatch(/UTR123456|Offer code was not applied|raisedBy|payoutReference/);

  const list = await request(app).get(`${BASE}/orders`).set(as(o.customerToken));
  expect(list.status).toBe(200);
  const row = list.body.orders.find((r) => String(r._id) === o.id);
  expect(row.net).toMatchObject({ finalAmount: 11150, corrections: 800 });
  expect(row.priceCorrections).toBeUndefined();
  expect(JSON.stringify(list.body)).not.toMatch(/UTR123456|Offer code was not applied/);
});

it('an order with no money sent back answers exactly as before: net is null', async () => {
  const customerToken = await login('customer');
  const customer = await User.findOne({ email: `pc${n}@autobacs.test` }).lean();
  const o = await paidOrder({ user: customer._id });
  const detail = await request(app).get(`${BASE}/orders/${o.id}`).set(as(customerToken));
  expect(detail.body.order.net).toBeNull();
  const list = await request(app).get(`${BASE}/orders`).set(as(customerToken));
  expect(list.body.orders[0].net).toBeNull();
});

it('the admin overview and the staff order agree with the customer: ₹11,150', async () => {
  const o = await correctedOrder();
  const overview = await request(app).get(`${BASE}/orders/${o.id}/overview`).set(as(o.admin));
  expect(overview.status).toBe(200);
  expect(overview.body.overview.money).toMatchObject({ orderTotal: 11950, corrections: 800, correctionsOwed: 0, refunded: 800, finalAmount: 11150 });

  const staff = await request(app).get(`${BASE}/orders/${o.id}`).set(as(o.admin));
  expect(staff.body.order.net).toMatchObject({ finalAmount: 11150 });
  expect(staff.body.order.priceCorrections).toHaveLength(1); // staff keep the full record

  // The admin orders table gets the same figure on its row; an untouched order gets null.
  const plain = await paidOrder({ withPayment: false });
  const table = await request(app).get(`${BASE}/orders/admin/all`).set(as(o.admin));
  expect(table.status).toBe(200);
  expect(table.body.orders.find((r) => String(r._id) === o.id).net).toMatchObject({ finalAmount: 11150, corrections: 800 });
  expect(table.body.orders.find((r) => String(r._id) === plain.id).net).toBeNull();
});

it('cancelling the whole order later: recording the rest as sent back completes the refund', async () => {
  const o = await correctedOrder();
  await Order.updateOne({ _id: o.id }, { $set: { status: 'cancelled' } });

  // More than the ₹11,150 left is refused.
  const tooMuch = await request(app).post(`${BASE}/orders/${o.id}/refund`).set(as(o.admin))
    .send({ method: 'offline', offlineMethod: 'bank_transfer', reference: 'UTR-REST-1', amount: 11950, notifyCustomer: false });
  expect(tooMuch.status).toBeGreaterThanOrEqual(400);

  const rest = await request(app).post(`${BASE}/orders/${o.id}/refund`).set(as(o.admin))
    .send({ method: 'offline', offlineMethod: 'bank_transfer', reference: 'UTR-REST-1', amount: 11150, notifyCustomer: false });
  expect(rest.status).toBe(200);
  const stored = await Order.findById(o.id).lean();
  expect(stored.paymentStatus).toBe('refunded'); // ₹800 + ₹11,150 = everything paid
  expect(stored.refundDetails).toMatchObject({ status: 'completed', amount: 11150, refundType: 'full' });

  const detail = await request(app).get(`${BASE}/orders/${o.id}`).set(as(o.customerToken));
  expect(detail.body.order.net).toMatchObject({ corrections: 800, refunded: 11150, sentBack: 11950, finalAmount: 0, fullyRefunded: true });
});

// ── Review of #949 ───────────────────────────────────────────────────────────────────

it('maker-checker: a staff member cannot approve a correction they raised themselves', async () => {
  const o = await paidOrder({ withPayment: false });
  const maker = await login('staff', { team: 'accounts' });
  const checker = await login('staff', { team: 'accounts' });
  const id = (await raise(maker, o.id, form(o.lineA, 800)).expect(201)).body.correction.id;

  const own = await act(maker, o.id, id, 'approve');
  expect(own.status).toBe(403);
  expect(own.body.message).toMatch(/someone else in Accounts or the admin has to approve/);
  expect((await Order.findById(o.id).lean()).priceCorrections[0].status).toBe('awaiting_approval');
  // The screen is told the same thing the server enforces.
  expect((await view(maker, o.id)).body.corrections[0].can.approve).toBe(false);
  expect((await view(checker, o.id)).body.corrections[0].can.approve).toBe(true);

  await act(checker, o.id, id, 'approve').expect(200);
  // Once someone else has approved it, the person who raised it may record the payout.
  expect((await act(maker, o.id, id, 'pay', utr)).body.correction.status).toBe('paid');

  // The admin (the owner's login) is the one exception.
  const admin = await login('admin');
  const mine = (await raise(admin, o.id, form(o.lineB, 100)).expect(201)).body.correction.id;
  await act(admin, o.id, mine, 'approve').expect(200);
});

it('pay: the record and the Payment row land together; a failed Payment write is repaired by sending the payout again, once', async () => {
  const o = await paidOrder();
  const admin = await login('admin');
  const id = (await raise(admin, o.id, form(o.lineA, 800)).expect(201)).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);

  // The Payment write fails inside the transaction.
  const broken = jest.spyOn(paymentRepository, 'recordRefund').mockRejectedValue(new Error('payments unavailable'));
  const first = await act(admin, o.id, id, 'pay', utr);
  // The money already left the bank, so the payout is recorded regardless…
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ changed: true, warnings: ['payment record'] });
  let stored = (await Order.findById(o.id).lean()).priceCorrections[0];
  expect(stored.status).toBe('paid');
  // …and the once-only mark is NOT left on without the increment (it rolled back with it).
  expect(stored.paymentIncremented).toBe(false);
  expect((await Payment.findById(o.paymentId).lean()).refundAmount || 0).toBe(0);

  // Still failing: sending the same payout again says so, and changes nothing.
  const stillBroken = await act(admin, o.id, id, 'pay', utr);
  expect(stillBroken.body).toMatchObject({ changed: false, warnings: ['payment record'] });
  expect((await Order.findById(o.id).lean()).priceCorrections[0].paymentIncremented).toBe(false);

  // Payments are back: the same payout sent again finishes the Payment row…
  broken.mockRestore();
  const healed = await act(admin, o.id, id, 'pay', utr);
  expect(healed.body).toMatchObject({ changed: false, warnings: [] });
  stored = (await Order.findById(o.id).lean()).priceCorrections[0];
  expect(stored.paymentIncremented).toBe(true);
  expect((await Payment.findById(o.paymentId).lean()).refundAmount).toBe(800);

  // …and only once, however many times it is sent.
  await act(admin, o.id, id, 'pay', utr).expect(200);
  await act(admin, o.id, id, 'pay', utr).expect(200);
  expect((await Payment.findById(o.paymentId).lean()).refundAmount).toBe(800);
});

it('pay: a payout dated the order\'s own day is allowed; the day before is refused (IST days)', async () => {
  const istDay = (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
  // Order placed yesterday at 3 pm IST; the panel sends the payout date only.
  const yesterday = new Date(Date.now() - 86400000);
  const placedAt = new Date(`${istDay(yesterday)}T15:00:00+05:30`);
  const dayBefore = istDay(new Date(placedAt.getTime() - 86400000));
  const admin = await login('admin');

  const o = await paidOrder({ withPayment: false });
  await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(o.id) }, { $set: { createdAt: placedAt } });
  const id = (await raise(admin, o.id, form(o.lineA, 800)).expect(201)).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);

  const early = await act(admin, o.id, id, 'pay', { ...utr, paidAt: dayBefore });
  expect(early.status).toBe(400);
  expect(early.body.message).toMatch(/before this order was placed/);

  const same = await act(admin, o.id, id, 'pay', { ...utr, paidAt: istDay(placedAt) });
  expect(same.status).toBe(200);
  expect(same.body.correction.status).toBe('paid');
});

it('pay: two people recording the same payout at once count it on the Payment row once', async () => {
  const o = await paidOrder();
  const admin = await login('admin');
  const id = (await raise(admin, o.id, form(o.lineA, 800)).expect(201)).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);

  const results = await Promise.all([1, 2, 3].map(() => act(admin, o.id, id, 'pay', utr)));
  expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
  expect(results.filter((r) => r.body.changed).length).toBe(1);
  expect((await Payment.findById(o.paymentId).lean()).refundAmount).toBe(800);
  expect((await Order.findById(o.id).lean()).priceCorrections[0]).toMatchObject({ status: 'paid', paymentIncremented: true });
});

it('pay: the payout date cannot be before the order was placed, and must be a real date', async () => {
  const o = await paidOrder({ withPayment: false });
  const admin = await login('admin');
  const id = (await raise(admin, o.id, form(o.lineA, 800)).expect(201)).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);

  const early = await act(admin, o.id, id, 'pay', { ...utr, paidAt: '2001-01-01T00:00:00.000Z' });
  expect(early.status).toBe(400);
  expect(early.body.message).toMatch(/before this order was placed/);
  expect((await act(admin, o.id, id, 'pay', { ...utr, paidAt: 'last tuesday' })).status).toBe(400);
  expect((await act(admin, o.id, id, 'pay', { ...utr, paidAt: 1 })).status).toBe(400);
  expect((await act(admin, o.id, id, 'pay', { method: 'bank_transfer' })).status).toBe(400);
  expect((await Order.findById(o.id).lean()).priceCorrections[0].status).toBe('approved');

  // Today is fine.
  const ok = await act(admin, o.id, id, 'pay', { ...utr, paidAt: new Date().toISOString() });
  expect(ok.body.correction.status).toBe('paid');
});

it('an order paid in several Razorpay payments: the correction is recorded, and no single Payment row is touched', async () => {
  const part = (amount, k) => ({
    amount, linkId: `plink_${k}`, linkUrl: `https://rzp.io/i/${k}`, expiresAt: new Date(Date.now() + 86400000), status: 'paid',
    gatewayPaymentId: `pay_part_${k}`, paidAt: new Date(),
  });
  const o = await paidOrder({ paymentParts: [part(2000, 'a'), part(9950, 'b')] });
  const gateway = jest.spyOn(razorpayService, 'refundPayment');
  const admin = await login('admin');
  // ₹2,500 is more than the ₹2,000 first payment: counted on that row it would read "refunded".
  const id = (await raise(admin, o.id, form(o.lineA, 2500)).expect(201)).body.correction.id;
  await act(admin, o.id, id, 'approve').expect(200);
  const paid = await act(admin, o.id, id, 'pay', utr);
  expect(paid.body).toMatchObject({ changed: true, warnings: [] });

  const row = await Payment.findById(o.paymentId).lean();
  expect(row.refundAmount || 0).toBe(0);
  expect(row.status).toBe('completed');
  expect(gateway).not.toHaveBeenCalled();
  // The order's own records still count it against every other refund.
  expect((await view(admin, o.id)).body.summary).toEqual({ orderTotal: 11950, sentBack: 2500, toSend: 0, stillRefundable: 9450 });
});

it('payment status follows the money: approved corrections never make an order "refunded", the last recorded payout does', async () => {
  const o = await paidOrder();
  const admin = await login('admin');
  const status = async () => (await Order.findById(o.id).lean()).paymentStatus;
  // Both products corrected by their full price: ₹5,000 + ₹6,950 = the whole ₹11,950.
  const a = (await raise(admin, o.id, form(o.lineA, 5000)).expect(201)).body.correction.id;
  const b = (await raise(admin, o.id, form(o.lineB, 6950)).expect(201)).body.correction.id;
  await act(admin, o.id, a, 'approve').expect(200);
  await act(admin, o.id, b, 'approve').expect(200);
  // Everything is promised, nothing has been sent.
  expect(await status()).toBe('paid');

  await act(admin, o.id, a, 'pay', utr).expect(200);
  expect(await status()).toBe('paid');
  await act(admin, o.id, b, 'pay', { method: 'upi', reference: 'UPI998877' }).expect(200);
  expect(await status()).toBe('refunded');
  // Sent again: nothing moves twice.
  await act(admin, o.id, b, 'pay', { method: 'upi', reference: 'UPI998877' }).expect(200);
  expect((await Payment.findById(o.paymentId).lean()).refundAmount).toBe(11950);
});
