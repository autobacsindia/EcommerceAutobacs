/**
 * Pre-order bookings over HTTP, with a real database and real transactions. Only
 * Razorpay's own HTTP calls and the email queue are stubbed.
 *
 * The money rules proved here:
 *   - the token is 50% of OUR price; nothing the browser sends can change it
 *   - only the verified token payment confirms a booking, and only once
 *   - a token-only booking reaches the teams but stays unpaid and cannot be dispatched
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

jest.setTimeout(120000);
process.env.RAZORPAY_KEY_ID ||= 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET ||= 'rzp_test_secret';
process.env.FRONTEND_URL ||= 'https://shop.test';

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: Product } = await import('../models/Product.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: razorpayService } = await import('../services/razorpayService.js');
const { default: shipmentService } = await import('../services/shipmentService.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');
const teamWorkflowService = await import('../services/teamWorkflowService.js');
const { saleFilter } = await import('../utils/orderStatusGroups.js');
const { default: emailHandler } = await import('../services/emailHandler.js');
const { emailPreOrder } = await import('../services/preOrderEmailService.js');
const { CURRENT_PREORDER_TERMS_VERSION } = await import('../config/legalDocuments.js');

const { WEBSITE_BOOKING } = await import('../config/preOrder.js');
WEBSITE_BOOKING.open = true; // shut in production until it has the approval step
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
let n = 0;
async function customer(extra = {}) {
  n += 1;
  const email = `pre${n}@autobacs.test`;
  await User.create({ name: `Asha ${n}`, email, role: 'customer', phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4), ...extra });
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    put: (url, body) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    del: (url) => agent.delete(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf),
    post: (url, body) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}

const kit = (over = {}) => Product.create({
  name: 'Profender APEX kit', description: 'Hilux Travo suspension kit', slug: `apex-${new mongoose.Types.ObjectId()}`,
  price: 185000, stock: 'backorder', isActive: true, preOrder: { enabled: true }, ...over,
});
const switchOn = async () => {
  await FeatureFlag.create({ app: 'storefront', key: 'advance-booking', enabled: true });
  await cacheService.delete(featureCacheKey('storefront'));
};
const bookingFor = (product, over = {}) => ({
  productId: String(product._id),
  shownPrice: 185000,
  acceptPreOrderTerms: true,
  termsVersion: CURRENT_PREORDER_TERMS_VERSION,
  vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High 4x4 AT', year: 2025, modifications: 'None' },
  shippingAddress: {
    fullName: 'Asha Menon', phone: '9876543210', houseNumber: 'Rose Villa', addressLine1: 'MG Road, Edappally',
    landmark: 'Opp. Lulu Mall', city: 'Kochi', state: 'Kerala', postalCode: '682024',
  },
  ...over,
});
const paid = (order, over = {}) => {
  const part = order.paymentParts[0];
  return {
    payment_link: { entity: { id: part.linkId, notes: { orderId: String(order._id) } } },
    payment: { entity: { id: `pay_${new mongoose.Types.ObjectId()}`, amount: part.amount * 100, currency: 'INR', method: 'upi', status: 'captured', ...over } },
  };
};

let link; let cancelLink; let confirmed; let orderPaid;
beforeAll(async () => { await Payment.syncIndexes(); });
beforeEach(() => {
  link = jest.spyOn(razorpayService, 'createPaymentLink').mockImplementation(async (o, c, { part }) => ({ id: `plink_${new mongoose.Types.ObjectId()}`, shortUrl: `https://rzp.io/i/${part.ref}` }));
  cancelLink = jest.spyOn(razorpayService, 'cancelPaymentLink').mockResolvedValue({ status: 'cancelled' });
  confirmed = jest.spyOn(razorpayService, '_afterPreOrderConfirmed').mockImplementation(() => {});
  orderPaid = jest.spyOn(razorpayService, '_afterOrderPaid').mockImplementation(() => {});
});
afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([User, Order, Payment, Product, FeatureFlag].map((M) => M.deleteMany({})));
  await cacheService.delete(featureCacheKey('storefront'));
});
afterAll(() => { cronService?.shutdown?.(); adaptiveThrottlingService?.shutdown?.(); });

/** A booking made through the API; the token is not paid yet. */
async function booked(over = {}) {
  await switchOn();
  const who = await customer();
  const product = await kit();
  const res = await who.post('/pre-orders', bookingFor(product, over));
  expect(res.status).toBe(201);
  return { who, product, res, order: await Order.findById(res.body.booking.orderId) };
}

describe('the quote', () => {
  it('404 while pre-orders are switched off, then 50% of our price', async () => {
    const product = await kit();
    const url = `${BASE}/pre-orders/quote?productId=${product._id}`;
    expect((await request(app).get(url)).status).toBe(404);
    await switchOn();
    const res = await request(app).get(url);
    expect(res.status).toBe(200);
    expect(res.body.quote).toMatchObject({ price: 185000, token: 92500, balance: 92500, termsVersion: CURRENT_PREORDER_TERMS_VERSION });
  });

  it('refuses a backorder product nobody marked for pre-order, and one in stock', async () => {
    await switchOn();
    for (const over of [{ preOrder: undefined }, { stock: 'in' }]) {
      const p = await kit(over);
      expect((await request(app).get(`${BASE}/pre-orders/quote?productId=${p._id}`)).status).toBe(409);
    }
  });

  it('prices the chosen model, and only one on backorder', async () => {
    await switchOn();
    const p = await kit({ productType: 'variable', variants: [{ label: 'APEX', price: 185000, stock: 'backorder' }, { label: 'TITAN', price: 165000, stock: 'in' }] });
    const [apex, titan] = p.variants;
    const quote = (v) => request(app).get(`${BASE}/pre-orders/quote?productId=${p._id}${v ? `&variantId=${v._id}` : ''}`);
    expect((await quote(apex)).body.quote).toMatchObject({ token: 92500, variant: { label: 'APEX' } });
    expect((await quote(titan)).status).toBe(409);
    expect((await quote()).status).toBe(400);
  });
});

describe('booking', () => {
  it('needs a login, and the switch', async () => {
    const product = await kit();
    expect([401, 403]).toContain((await request(app).post(`${BASE}/pre-orders`).send(bookingFor(product))).status);
    const who = await customer();
    expect((await who.post('/pre-orders', bookingFor(product))).status).toBe(404);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('snapshots what was agreed and asks Razorpay for exactly 50%', async () => {
    const { order, res } = await booked();
    expect(order).toMatchObject({ totalAmount: 185000, shippingCost: 0, status: 'awaiting_payment', paymentStatus: 'pending' });
    expect(order.preOrder).toMatchObject({
      bookingId: `PB-${String(order._id).slice(-8).toUpperCase()}`, termsVersion: CURRENT_PREORDER_TERMS_VERSION,
      lockedPrice: 185000, token: 92500, vehicle: { make: 'Toyota', year: 2025, modifications: 'None' },
    });
    expect(order.preOrder.confirmedAt).toBeUndefined();
    expect(order.preOrder.ipHash).toMatch(/^[a-f0-9]{64}$/);
    expect(order.legalAcceptance).toMatchObject({ channel: 'checkout', track: 'consumer' });
    expect(order.paymentParts.map((p) => p.amount)).toEqual([92500]);
    expect(link.mock.calls[0][2]).toMatchObject({ part: { amount: 92500 }, notify: false });
    expect(res.body.booking.payUrl).toBe('https://rzp.io/i/1');
  });

  it('ignores a token, total or price in the request, and stops when the price shown is not ours', async () => {
    const { order } = await booked({ token: 1, totalAmount: 1, price: 1, preOrder: { token: 1, confirmedAt: new Date() } });
    expect(order.preOrder).toMatchObject({ token: 92500, lockedPrice: 185000 });
    expect(order.preOrder.confirmedAt).toBeUndefined();

    const who = await customer();
    const product = await kit();
    const res = await who.post('/pre-orders', bookingFor(product, { shownPrice: 1000 }));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/₹1,85,000.*₹92,500/);
    expect(await Order.countDocuments()).toBe(1);
  });

  it.each([
    ['no tick', { acceptPreOrderTerms: false }, 400, /accept the Pre-Order Terms/],
    ['a tick sent as text', { acceptPreOrderTerms: 'true' }, 400, /accept the Pre-Order Terms/],
    ['older terms', { termsVersion: '2020-01-01' }, 409, /updated/],
    ['no vehicle', { vehicle: undefined }, 400, /make/],
    ['no modifications answer', { vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: 2025 } }, 400, /None/],
    ['a bad year', { vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: '20', modifications: 'None' } }, 400, /year/],
    ['a bad GSTIN', { buyer: { type: 'enterprise', legalName: 'ABC', gstin: '27AAPFU0939F1ZZ' } }, 400, /GSTIN/i],
  ])('refuses %s and writes nothing', async (_, over, status, message) => {
    await switchOn();
    const who = await customer();
    const res = await who.post('/pre-orders', bookingFor(await kit(), over));
    expect(res.status).toBe(status);
    expect(res.body.message).toMatch(message);
    expect(await Order.countDocuments()).toBe(0);
    expect(link).not.toHaveBeenCalled();
  });

  it('leaves no booking behind when Razorpay will not make a link', async () => {
    await switchOn();
    const who = await customer();
    const product = await kit();
    link.mockRejectedValueOnce(new Error('Failed to create payment link: gateway down'));
    expect((await who.post('/pre-orders', bookingFor(product))).status).toBe(502);
    link.mockRejectedValueOnce(new Error('Amount exceeds maximum amount allowed'));
    expect((await who.post('/pre-orders', bookingFor(product))).status).toBe(422);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('booking again closes the unpaid one first; if that was just paid, it stops', async () => {
    const { who, product, order } = await booked();
    cancelLink.mockRejectedValueOnce(new Error('already paid'));
    jest.spyOn(razorpayService, 'fetchPaymentLinkStatus').mockResolvedValueOnce({ status: 'paid' });
    expect((await who.post('/pre-orders', bookingFor(product))).status).toBe(409);
    expect(await Order.countDocuments()).toBe(1);

    expect((await who.post('/pre-orders', bookingFor(product))).status).toBe(201);
    const old = await Order.findById(order._id).lean();
    expect(old.paymentStatus).toBe('expired');
    expect(old.paymentParts[0].status).toBe('cancelled');
  });
});

describe('the token payment', () => {
  it('confirms the booking once, however often the webhook arrives', async () => {
    const { order } = await booked();
    const hook = paid(order);
    await razorpayService.handlePaymentLinkPaid(hook);
    await razorpayService.handlePaymentLinkPaid(hook);
    await Promise.allSettled([razorpayService.handlePaymentLinkPaid(hook), razorpayService.handlePaymentLinkPaid(hook)]);

    const saved = await Order.findById(order._id).lean();
    expect(saved).toMatchObject({ status: 'processing', paymentStatus: 'pending' });
    expect(saved.workflow.open).toBe(true);
    const { confirmedAt, cancelUntil, outerDate } = saved.preOrder;
    expect(cancelUntil - confirmedAt).toBe(2 * 3600 * 1000);
    expect(outerDate - confirmedAt).toBe(120 * 24 * 3600 * 1000);
    expect(await Payment.countDocuments({ order: order._id })).toBe(1);
    expect(saved.statusHistory.filter((h) => h.status === 'processing')).toHaveLength(1);
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(orderPaid).not.toHaveBeenCalled();
  });

  it('two copies arriving together still make one booking and one payment', async () => {
    const { order } = await booked();
    const hook = paid(order);
    await Promise.allSettled([1, 2, 3].map(() => razorpayService.handlePaymentLinkPaid(hook)));
    expect(await Payment.countDocuments({ order: order._id })).toBe(1);
    expect(confirmed).toHaveBeenCalledTimes(1);
  });

  it('rejects a different amount: nothing is confirmed', async () => {
    const { order } = await booked();
    await expect(razorpayService.handlePaymentLinkPaid(paid(order, { amount: 100 }))).rejects.toThrow(/Amount mismatch/);
    const saved = await Order.findById(order._id).lean();
    expect(saved.status).toBe('awaiting_payment');
    expect(saved.preOrder.confirmedAt).toBeUndefined();
    expect(await Payment.countDocuments()).toBe(0);
  });

  it('cannot be dispatched, or paid in full through the normal checkout', async () => {
    const { order, who } = await booked();
    const direct = await who.post('/razorpay/create-order', { orderId: String(order._id) });
    expect(direct.status).toBe(409);
    expect(direct.body.code).toBe('PRE_ORDER_PARTS');

    await razorpayService.handlePaymentLinkPaid(paid(order));
    const saved = await Order.findById(order._id);
    const admin = await User.create({ name: 'A', email: 'adm@autobacs.test', role: 'admin', passwordHash: 'x' });
    const parcel = await shipmentService.createShipment(String(order._id), {
      lines: [{ itemId: String(saved.items[0]._id), quantity: 1 }], carrier: { name: 'DTDC' }, trackingNumber: 'T1',
    }, { userId: admin._id });
    expect(parcel).toMatchObject({ success: false, message: expect.stringMatching(/not been paid/) });
    for (const status of ['shipped', 'delivered']) {
      const menu = await orderStatusService.updateOrderStatus(String(order._id), status, { userId: admin._id, isAdmin: true });
      expect(menu).toMatchObject({ success: false });
    }
    expect((await Order.findById(order._id).lean()).status).toBe('processing');
    expect((await Order.findById(order._id).lean()).shipments || []).toHaveLength(0);
  });

  it('no ordinary cancel or delete can close a booking that holds a token', async () => {
    const { order, who } = await booked();
    await razorpayService.handlePaymentLinkPaid(paid(order));
    expect((await who.put(`/orders/${order._id}/cancel`, { reason: 'customer_request' })).status).toBe(400);
    const id = String(order._id);
    expect(await orderStatusService.updateOrderStatus(id, 'cancelled', { isAdmin: true })).toMatchObject({ success: false });
    const { default: cancellationService } = await import('../services/cancellationService.js');
    expect(await cancellationService.cancelLines(id, { lines: [{ itemId: String(order.items[0]._id), quantity: 1 }] })).toMatchObject({ success: false });
    await Order.updateOne({ _id: id }, { $set: { paymentStatus: 'failed' } });
    expect((await who.del(`/orders/${id}`)).status).toBe(400);
    expect((await Order.findById(id).lean()).status).toBe('processing');
  });

  it('cancelling an unpaid booking kills its token link first', async () => {
    const { order, who } = await booked();
    expect((await who.put(`/orders/${order._id}/cancel`, { reason: 'customer_request' })).status).toBe(200);
    expect(cancelLink).toHaveBeenCalledWith(order.paymentParts[0].linkId);
    expect((await Order.findById(order._id).lean()).status).toBe('cancelled');
  });

  it('the customer sees the booking, not the evidence we keep', async () => {
    const { order, who } = await booked();
    await razorpayService.handlePaymentLinkPaid(paid(order));
    const { body } = await who.get(`/orders/${order._id}`);
    const seen = (body.order || body.data).preOrder;
    expect(seen).toMatchObject({ price: 185000, token: 92500, balance: 92500, canCancel: true, payUrl: null });
    expect(seen.ipHash).toBeUndefined();
  });
});

describe('the teams', () => {
  const buyer = () => User.create({ name: 'Buyer', email: `proc${Date.now()}@autobacs.test`, role: 'staff', passwordHash: 'x', staff: { team: 'procurement', isHead: true, active: true } });

  it('Procurement sees it at once, but cannot act on it until the 2 hours are over', async () => {
    const { order } = await booked();
    const staff = await buyer();
    expect((await teamWorkflowService.listQueue(staff, 'procurement')).orders).toHaveLength(0);
    await razorpayService.handlePaymentLinkPaid(paid(order));

    const [seen] = (await teamWorkflowService.listQueue(staff, 'procurement')).orders;
    expect(seen).toMatchObject({ summaryStage: 'preorder_wait', preOrder: { balancePaid: false, bookingId: order.preOrder.bookingId } });
    expect(seen.preOrder.doNotBuyUntil).toBeTruthy();
    const itemId = String(order.items[0]._id);
    await expect(teamWorkflowService.setStock(staff, String(order._id), itemId, { stock: 'in_stock' })).rejects.toThrow(/do not buy yet/);

    // Nobody is chased for it, and the reminders' clock starts only when they may act.
    const { followUpSteps } = await import('../services/followUp/steps.js');
    const { orderSteps } = await import('../services/myDelaysService.js');
    const cfg = { sla: { stock_check: 120 }, remindFraction: 0.5, office: undefined };
    expect(followUpSteps(await Order.findById(order._id).lean(), cfg)).toEqual([]);
    expect(orderSteps(await Order.findById(order._id).lean(), { now: new Date() })).toEqual([]);

    // The clock alone opens it.
    await Order.updateOne({ _id: order._id }, { $set: { 'preOrder.cancelUntil': new Date(Date.now() - 1000) } });
    const [later] = (await teamWorkflowService.listQueue(staff, 'procurement')).orders;
    expect(later).toMatchObject({ summaryStage: 'stock_check', preOrder: { doNotBuyUntil: null } });
    await teamWorkflowService.setStock(staff, String(order._id), itemId, { stock: 'in_stock' });
    expect((await Order.findById(order._id).lean()).workflow.lines[0].stock).toBe('in_stock');
  });

  it('a token is not a full sale: it is not revenue until the balance is paid', async () => {
    const { order } = await booked();
    await razorpayService.handlePaymentLinkPaid(paid(order));
    expect(await Order.countDocuments(saleFilter())).toBe(0);
    await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: 'paid' } });
    expect(await Order.countDocuments(saleFilter())).toBe(1);
  });
});

describe('the Pre-Order Confirmation email', () => {
  it('is sent once with the Booking ID, price, token, vehicle and terms version; a failed send can retry', async () => {
    const { order } = await booked();
    const send = jest.spyOn(emailHandler, 'sendEmail').mockResolvedValue({ success: true });
    expect((await emailPreOrder(order._id, 'confirmation')).status).toBe('not-current'); // not paid yet
    await razorpayService.handlePaymentLinkPaid(paid(order));

    send.mockResolvedValueOnce({ success: false, error: 'timeout' });
    await expect(emailPreOrder(order._id, 'confirmation')).rejects.toThrow(/timeout/);
    expect((await emailPreOrder(order._id, 'confirmation')).status).toBe('sent');
    expect((await emailPreOrder(order._id, 'confirmation')).status).toBe('already-sent');
    expect(send).toHaveBeenCalledTimes(2);

    const { text, html } = send.mock.calls[1][0];
    for (const part of [order.preOrder.bookingId, '₹1,85,000', '₹92,500', '₹92,500', 'Toyota Hilux High 4x4 AT, 2025', CURRENT_PREORDER_TERMS_VERSION]) {
      expect(text).toContain(part);
      expect(html).toContain(part);
    }
  });
});
