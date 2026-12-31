/**
 * On-order bookings end to end over HTTP, with a real database: GTM quotation →
 * Accounts approves → the customer's link → 50% → balance. Only Razorpay's own HTTP
 * calls and the email queue are stubbed.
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
const { default: Quotation } = await import('../models/SalesQuotation.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: razorpayService } = await import('../services/razorpayService.js');
const { default: shipmentService } = await import('../services/shipmentService.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { CURRENT_PREORDER_TERMS_VERSION } = await import('../config/legalDocuments.js');
const { approvalsFor } = await import('../services/approvalsHubService.js');

const { confirmationDates, lateCancelOpen, refundByExpected } = await import('../utils/preOrder.js');
const { PRE_ORDER_EMAILS } = await import('../utils/preOrderEmails.js');
const preOrderEmailContent = (kind, order) => PRE_ORDER_EMAILS[kind]({ order: order.toObject(), company: {} }).text;

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const DAY = 24 * 60 * 60 * 1000;
let n = 0;
async function login(role, staff) {
  n += 1;
  const email = `oo${n}@autobacs.test`;
  const user = await User.create({ name: `Person ${n}`, email, role, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4), ...(staff && { staff: { active: true, ...staff } }) });
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
  const call = (method) => (url, body) => agent[method](`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body);
  return { user, get: (url) => agent.get(`${BASE}${url}`), post: call('post'), put: call('put') };
}
const seller = () => login('staff', { team: 'sales', canSell: true });
const accounts = () => login('staff', { team: 'accounts' });
/** A visitor with no account. */
async function guest() {
  const agent = request.agent(app);
  const res = await agent.get(`${BASE}/auth/csrf-token`);
  const csrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
  return { get: (url) => agent.get(`${BASE}${url}`), post: (url, body) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body) };
}

const inDays = (d) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10);
const quoteBody = (over = {}) => ({
  customer: { name: 'Asha Menon', phone: '9876501234', email: '' },
  shippingAddress: { houseNumber: 'Rose Villa', addressLine1: 'MG Road, Edappally', landmark: 'Opp. Lulu Mall', city: 'Kochi', state: 'Kerala', postalCode: '682024' },
  items: [{ custom: true, name: 'AFN front bumper', quantity: 1, price: 185000 }],
  ...over,
});
const quote = async (s, over) => {
  const res = await s.post('/staff/sales/quotations', quoteBody(over));
  expect(res.status).toBe(201);
  return res.body.quotation;
};
const send = (s, q, over = {}) => s.post(`/staff/sales/quotations/${q.id}/on-order`, { expectedBy: inDays(60), note: 'Coming from AFN', ...over });
const decide = (who, q, over = {}) => who.post(`/staff/pre-orders/approvals/${q.id}`, { version: q.version, decision: 'approve', ...over });
const keyOf = async (q) => { const d = await Quotation.findById(q.id).lean(); return `${d._id}-${d.onOrder?.token}`; };
async function approved(over) {
  const s = await seller();
  const q = await quote(s, over);
  expect((await send(s, q)).status).toBe(200);
  const a = await accounts();
  expect((await decide(a, q)).status).toBe(200);
  return { s, a, q, key: await keyOf(q) };
}
const accept = (over = {}) => ({
  termsVersion: CURRENT_PREORDER_TERMS_VERSION, shownPrice: 185000,
  vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: 2025, modifications: 'None' }, ...over,
});
const capture = (amount) => ({ id: `pay_oo${++n}`, amount: amount * 100, currency: 'INR', method: 'upi', status: 'captured' });

let link;
beforeEach(async () => {
  await FeatureFlag.create({ app: 'storefront', key: 'advance-booking', enabled: true });
  await cacheService.delete(featureCacheKey('storefront'));
  link = jest.spyOn(razorpayService, 'createPaymentLink').mockImplementation(async () => { n += 1; return { id: `plink_oo${n}`, shortUrl: `https://rzp.io/i/oo${n}` }; });
  jest.spyOn(razorpayService, 'cancelPaymentLink').mockResolvedValue({ status: 'cancelled' });
});
afterEach(async () => { jest.restoreAllMocks(); await cacheService.delete(featureCacheKey('storefront')); });
afterAll(async () => { cronService?.stopAll?.(); adaptiveThrottlingService?.stop?.(); await mongoose.disconnect(); });

describe('sending an on-order booking for approval', () => {
  it('goes to Accounts; sending it twice is one request; the ordinary accept is refused', async () => {
    const s = await seller();
    const q = await quote(s);
    const first = await send(s, q);
    expect(first.body.quotation.onOrder).toMatchObject({ status: 'accounts', note: 'Coming from AFN', link: null });
    expect((await send(s, q)).body.quotation.onOrder.sentAt).toBe(first.body.quotation.onOrder.sentAt);
    const res = await s.post(`/staff/sales/quotations/${q.id}/accept`);
    expect(res.status).toBe(409);
    expect(await Order.countDocuments()).toBe(0);
  });

  it.each([
    ['no date', { expectedBy: '' }, /date you expect/],
    ['a date that does not exist', { expectedBy: '2027-02-31' }, /date you expect/],
    ['yesterday', { expectedBy: inDays(-2) }, /in the past/],
    ['a mistyped year', { expectedBy: inDays(800) }, /two years/],
  ])('refuses %s', async (_what, over, message) => {
    const s = await seller();
    const res = await send(s, await quote(s), over);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(message);
  });

  it('refuses two items, a second unit, another seller, and while the switch is off', async () => {
    const s = await seller();
    const item = quoteBody().items[0];
    expect((await send(s, await quote(s, { items: [item, { ...item, name: 'Winch' }] }))).status).toBe(400);
    expect((await send(s, await quote(s, { items: [{ ...item, quantity: 2 }] }))).status).toBe(400);
    const q = await quote(s);
    expect((await send(await seller(), q)).status).toBe(404);
    await FeatureFlag.updateMany({}, { enabled: false });
    await cacheService.delete(featureCacheKey('storefront'));
    expect((await send(s, q)).body.message).toMatch(/not switched on/);
  });
});

describe('Accounts approves, and nobody else', () => {
  it('the link appears only after Accounts approves, with who and when', async () => {
    const s = await seller(); const a = await accounts();
    const q = await quote(s);
    await send(s, q);
    const [row] = (await a.get('/staff/pre-orders/approvals')).body.bookings;
    expect(row).toMatchObject({ item: 'AFN front bumper', price: 185000, token: 92500, balance: 92500, canDecide: true });
    expect((await approvalsFor(a.user)).sections.find((x) => x.key === 'on_order')).toMatchObject({ count: 1 });
    expect((await s.get(`/staff/sales/quotations/${q.id}`)).body.quotation.onOrder.link).toBeNull();
    // No link, no page and no payment before the approval.
    expect((await Quotation.findById(q.id)).onOrder.token).toBeUndefined();
    expect((await (await guest()).post(`/pre-orders/on-order/${q.id}-${'a'.repeat(48)}`, accept())).status).toBe(404);
    expect(link).not.toHaveBeenCalled();

    expect((await decide(a, q, { note: 'Cash flow is fine' })).body.booking.onOrder.status).toBe('approved');
    const { onOrder } = (await s.get(`/staff/sales/quotations/${q.id}`)).body.quotation;
    expect(onOrder.accounts).toMatchObject({ decision: 'approved', byName: a.user.name, note: 'Cash flow is fine' });
    expect(onOrder.link).toMatch(/\/on-order\/[a-f\d]{24}-[a-f\d]{48}$/);
  });

  it('refuses every other role: the seller, Procurement and its head, Operations, HR, the admin, a customer', async () => {
    const s = await seller();
    const q = await quote(s);
    await send(s, q);
    const others = [s, await login('admin'), await login('customer')];
    for (const staff of [{ team: 'procurement' }, { team: 'procurement', isHead: true }, { team: 'operations', isHead: true }, { team: 'sales', isHead: true, canSell: true }, { team: 'accounts', active: false }]) {
      others.push(await login('staff', staff).catch(() => null));
    }
    for (const who of others.filter(Boolean)) {
      expect([401, 403]).toContain((await decide(who, q)).status);
      expect([401, 403]).toContain((await who.get('/staff/pre-orders/approvals')).status);
      if (who.user.role !== 'customer') expect((await approvalsFor(who.user)).sections.find((x) => x.key === 'on_order')).toBeUndefined();
    }
    expect((await Quotation.findById(q.id)).onOrder.status).toBe('accounts');
  });

  it('nobody approves a booking they sent themselves', async () => {
    const s = await seller(); const a = await accounts();
    const q = await quote(s);
    await send(s, q);
    await Quotation.updateOne({ _id: q.id }, { 'onOrder.sentBy': a.user._id });
    const own = await decide(a, q);
    expect([own.status, own.body.message]).toEqual([403, expect.stringMatching(/someone else/)]);
    expect((await decide(await accounts(), q)).status).toBe(200);
  });

  it('two clicks at once are one decision', async () => {
    const s = await seller(); const a = await accounts();
    const q = await quote(s);
    await send(s, q);
    const both = await Promise.all([decide(a, q), decide(a, q)]);
    expect(both.map((r) => r.status)).toContain(200);
    const { token } = (await Quotation.findById(q.id)).onOrder;
    expect((await decide(a, q)).status).toBe(200);
    expect((await Quotation.findById(q.id)).onOrder).toMatchObject({ status: 'approved', token });
  });

  it('a rejection needs a reason, gives no link, and can be sent again', async () => {
    const s = await seller(); const a = await accounts();
    const q = await quote(s);
    await send(s, q);
    expect((await decide(a, q, { decision: 'reject' })).status).toBe(400);
    expect((await decide(a, q, { decision: 'reject', note: 'AFN stopped it' })).status).toBe(200);
    expect((await s.get(`/staff/sales/quotations/${q.id}`)).body.quotation.onOrder).toMatchObject({ status: 'rejected', link: null, accounts: { note: 'AFN stopped it' } });
    expect((await send(s, q)).body.quotation.onOrder).toMatchObject({ status: 'accounts', accounts: null });
  });

  it('an edit removes the approval and kills the link; an old page cannot approve the new price', async () => {
    const { s, a, q, key } = await approved();
    const g = await guest();
    expect((await g.get(`/pre-orders/on-order/${key}`)).status).toBe(200);
    const edited = await s.put(`/staff/sales/quotations/${q.id}`, quoteBody({ items: [{ custom: true, name: 'AFN front bumper', quantity: 1, price: 99000 }] }));
    expect(edited.body.quotation.onOrder).toBeNull();
    expect((await g.get(`/pre-orders/on-order/${key}`)).status).toBe(404);
    await send(s, q);
    expect((await decide(a, q)).status).toBe(409); // still says version 1
  });
});

describe('the customer', () => {
  it('sees 50/50, accepts, pays, and is confirmed only by the verified payment, once', async () => {
    const { s, a, q, key } = await approved();
    const g = await guest();
    const seen = (await g.get(`/pre-orders/on-order/${key}`)).body.booking;
    expect(seen).toMatchObject({ price: 185000, token: 92500, balance: 92500, tokenPercent: 50, preOrder: null, expired: false });
    expect(JSON.stringify(seen)).not.toMatch(/byName|AFN confirmed|note/);

    const res = await g.post(`/pre-orders/on-order/${key}`, accept());
    expect(res.status).toBe(200);
    expect(res.body.payUrl).toMatch(/^https:\/\/rzp\.io/);
    expect(link.mock.calls[0][2]).toMatchObject({ part: { amount: 92500 } });
    let o = await Order.findOne();
    expect(o).toMatchObject({ status: 'awaiting_payment', paymentStatus: 'pending', totalAmount: 185000, source: 'offline' });
    expect(o.preOrder).toMatchObject({ lockedPrice: 185000, token: 92500, tokenPercent: 50, termsVersion: CURRENT_PREORDER_TERMS_VERSION });
    expect(o.preOrder.approvals.map((x) => [x.step, x.byName])).toEqual([['accounts', a.user.name]]);
    expect(o.preOrder.termsShownAt).toBeInstanceOf(Date);
    expect(String(o.salesUser)).toBe(String(s.user._id));
    expect(o.legalAcceptance.channel).toBe('shown'); // never recorded as a ticked box

    // Nobody can take the money, or ship, another way.
    const { reissuePaymentLink } = await import('../services/salesOrderService.js');
    const { requestPayment } = await import('../services/salesPaymentService.js');
    const { recordBankTransfer } = await import('../services/bankTransferService.js');
    const { setPayDetails } = await import('../services/salesPayDetailsService.js');
    const { approvePayLater } = await import('../services/payLaterService.js');
    for (const [name, attempt] of Object.entries({
      reissue: () => reissuePaymentLink(s.user, String(o._id)),
      parts: () => requestPayment(s.user, String(o._id), [92500]),
      bank: () => recordBankTransfer(s.user, String(o._id), {}, []),
      details: () => setPayDetails(s.user, String(o._id), {}),
      payLater: () => approvePayLater(a.user, String(o._id), { reason: 'Old customer, please ship' }),
    })) {
      await expect(attempt().catch((e) => { throw new Error(`${name}: ${e.message}`); })).rejects.toThrow(/pre-order cannot ship|on-order booking/);
    }
    expect(link).toHaveBeenCalledTimes(1);

    const pay = capture(92500);
    const { linkId } = o.paymentParts[0];
    await razorpayService.processPaymentPart(String(o._id), linkId, pay);
    await razorpayService.processPaymentPart(String(o._id), linkId, pay);
    o = await Order.findById(o._id);
    expect(o).toMatchObject({ status: 'processing', paymentStatus: 'pending' });
    expect(o.paymentParts).toHaveLength(1);
    await expect(shipmentService.createShipment({
      orderId: String(o._id), lines: [{ itemId: String(o.items[0]._id), quantity: 1 }], trackingNumber: 'T1', carrierCode: 'other', carrierName: 'X', actorId: String(a.user._id),
    })).rejects.toThrow();

    const after = await g.post(`/pre-orders/on-order/${key}`, accept());
    expect(after.body).toMatchObject({ payUrl: null, booking: { preOrder: { stage: 'can_cancel', canCancel: true } } });
    expect(link).toHaveBeenCalledTimes(1);

    const cancelled = await g.post(`/pre-orders/on-order/${key}/cancel`, {});
    expect(cancelled.body.preOrder).toMatchObject({ stage: 'closed', refund: { amount: 92500, done: false } });
    expect(q.id).toBeTruthy();
  });

  it('several taps at once make one order and one payable link', async () => {
    const { key } = await approved();
    const g = await guest();
    const all = await Promise.all([1, 2, 3].map(() => g.post(`/pre-orders/on-order/${key}`, accept())));
    expect(all.some((r) => r.status === 200)).toBe(true);
    expect(all.every((r) => [200, 409].includes(r.status))).toBe(true);
    expect(await Order.countDocuments()).toBe(1);
    expect((await Order.findOne()).paymentParts).toHaveLength(1);
    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(200);
    expect(link).toHaveBeenCalledTimes(1);
  });

  it('a first tap that fails while another is under way never leads to a second order or link', async () => {
    const { key } = await approved();
    const g = await guest();
    const real = User.create.bind(User);
    const other = {};
    let firstDone;
    const firstFinished = new Promise((r) => { firstDone = r; });
    let secondCreating;
    const secondReached = new Promise((r) => { secondCreating = r; });
    const create = jest.spyOn(User, 'create')
      .mockImplementationOnce(async () => {
        // The second tap comes in now; wait until it has answered or is making the customer itself.
        other.tap = g.post(`/pre-orders/on-order/${key}`, accept()).then((r) => r);
        await Promise.race([other.tap, secondReached]);
        throw Object.assign(new Error('email already exists'), { name: 'MongoServerError', code: 11000 });
      })
      .mockImplementationOnce(async (...args) => { secondCreating(); await firstFinished; return real(...args); });
    const first = await g.post(`/pre-orders/on-order/${key}`, accept());
    firstDone();
    const second = await other.tap;
    create.mockRestore();
    expect(first.status).toBe(409);
    expect(second.status).toBe(409);

    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(200);
    expect(await Order.countDocuments()).toBe(1);
    expect(link).toHaveBeenCalledTimes(1);
    expect(String((await Quotation.findOne()).order)).toBe(String((await Order.findOne())._id));
  });

  it('while one tap holds the booking, another waits instead of making the order too', async () => {
    const { q, key } = await approved();
    const id = new mongoose.Types.ObjectId();
    await Quotation.updateOne({ _id: q.id }, { status: 'accepted', order: id, acceptedAt: new Date() });
    const g = await guest();
    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(409);
    expect(await Order.countDocuments()).toBe(0);
    await Quotation.updateOne({ _id: q.id }, { acceptedAt: new Date(Date.now() - 2 * 60 * 1000) });
    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(200);
    expect(String((await Order.findOne())._id)).toBe(String(id));
  });

  it('a crash after the claim is finished by the next tap, on the same order id', async () => {
    const { q, key } = await approved();
    const id = new mongoose.Types.ObjectId();
    await Quotation.updateOne({ _id: q.id }, { status: 'accepted', order: id });
    expect((await (await guest()).post(`/pre-orders/on-order/${key}`, accept())).status).toBe(200);
    expect(String((await Order.findOne())._id)).toBe(String(id));
  });

  it('an ended link is replaced with one new link; a Razorpay failure charges nothing and can be retried', async () => {
    const { key } = await approved();
    const g = await guest();
    link.mockRejectedValueOnce(new Error('gateway down'));
    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(502);
    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(200);
    await Order.updateOne({}, { 'paymentParts.0.expiresAt': new Date(Date.now() - 1000) });
    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(200);
    expect((await Order.findOne()).paymentParts).toHaveLength(2);
    expect(await Order.countDocuments()).toBe(1);
  });

  it.each([
    ['old terms', { termsVersion: '2026-01-01' }, 409],
    ['a changed price', { shownPrice: 1000 }, 409],
    ['no vehicle', { vehicle: {} }, 400],
  ])('refuses %s, and makes no order', async (_what, over, status) => {
    const { key } = await approved();
    expect((await (await guest()).post(`/pre-orders/on-order/${key}`, accept(over))).status).toBe(status);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('an unpaid booking closes after the offer ends, charges nothing, and can be offered again; a live or paid one is left alone', async () => {
    const { closeUnpaidOnOrders } = await import('../services/onOrderService.js');
    const { s, q, key } = await approved();
    const g = await guest();
    await g.post(`/pre-orders/on-order/${key}`, accept());
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await Quotation.updateOne({ _id: q.id }, { validUntil: past });
    expect(await closeUnpaidOnOrders()).toBe(0); // its payment link is still open
    await Order.updateOne({}, { 'paymentParts.0.expiresAt': past });
    expect((await g.get(`/pre-orders/on-order/${key}`)).body.booking.expired).toBe(true);
    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(409);
    await Order.updateOne({}, { 'paymentParts.0.status': 'paid' });
    expect(await closeUnpaidOnOrders()).toBe(0);
    await Order.updateOne({}, { 'paymentParts.0.status': 'pending' });
    expect(await closeUnpaidOnOrders()).toBe(1);
    expect(await closeUnpaidOnOrders()).toBe(0);
    expect((await Order.findOne()).status).toBe('cancelled');
    expect(await Quotation.findById(q.id).lean()).toMatchObject({ status: 'open', expiredAt: expect.any(Date), order: null });
    const edited = await s.put(`/staff/sales/quotations/${q.id}`, quoteBody());
    expect(edited.body.quotation).toMatchObject({ status: 'open', onOrder: null });
    expect((await send(s, q)).status).toBe(200);
  });

  it('an odd-rupee price splits exactly', async () => {
    const { key } = await approved({ items: [{ custom: true, name: 'AFN front bumper', quantity: 1, price: 99999 }] });
    const { price, token, balance } = (await (await guest()).get(`/pre-orders/on-order/${key}`)).body.booking;
    expect([price, token, balance]).toEqual([99999, 49999.5, 49999.5]);
  });

  it('a wrong key, an unapproved booking and an ended offer cannot be booked', async () => {
    const { q, key } = await approved();
    const g = await guest();
    expect((await g.get(`/pre-orders/on-order/${key.slice(0, -1)}${key.endsWith('0') ? '1' : '0'}`)).status).toBe(404);
    expect((await g.get(`/pre-orders/on-order/${q.id}-undefined`)).status).toBe(404);
    await Quotation.updateOne({ _id: q.id }, { validUntil: new Date(Date.now() - 1000) });
    expect((await g.post(`/pre-orders/on-order/${key}`, accept())).status).toBe(409);
  });
});

describe('the refund date (clause 9.3)', () => {
  const booking = { bookingId: 'PB-1' };
  const paidAt = new Date('2027-01-01T06:00:00Z');
  const plus = (days, from = paidAt) => new Date(from.getTime() + days * DAY);

  it('exactly 120 days keeps the 120-day rule; a day more makes the expected date the refund date', () => {
    expect(refundByExpected(plus(120), paidAt)).toBe(false);
    expect(refundByExpected(plus(121), paidAt)).toBe(true);
    expect(confirmationDates(paidAt, { ...booking, expectedBy: plus(120), refundByExpected: false }).outerDate).toEqual(plus(120));
    expect(confirmationDates(paidAt, { ...booking, expectedBy: plus(30), refundByExpected: false }).outerDate).toEqual(plus(120));
    expect(confirmationDates(paidAt, { ...booking, expectedBy: plus(121), refundByExpected: true }).outerDate).toEqual(plus(121));
  });

  /** An on-order booking expected in 300 days, 50% paid. */
  async function longBooking() {
    const s = await seller();
    const q = await quote(s);
    expect((await send(s, q, { expectedBy: inDays(300) })).status).toBe(200);
    const a = await accounts();
    await decide(a, q);
    const key = await keyOf(q);
    const g = await guest();
    expect((await g.get(`/pre-orders/on-order/${key}`)).body.booking).toMatchObject({ refundByExpected: true });
    await g.post(`/pre-orders/on-order/${key}`, accept());
    const o = await Order.findOne();
    await razorpayService.processPaymentPart(String(o._id), o.paymentParts[0].linkId, capture(92500));
    return { a, g, key, o: await Order.findOne() };
  }

  it('a booking due in 300 days: no refund right at day 121; the right starts when that date passes', async () => {
    const { o, g, key } = await longBooking();
    expect(o.preOrder.outerDate).toEqual(o.preOrder.expectedBy);
    expect(lateCancelOpen(o, new Date(Date.now() + 121 * DAY))).toBe(false);
    expect(lateCancelOpen(o, new Date(o.preOrder.expectedBy.getTime() - 1))).toBe(false);
    expect(lateCancelOpen(o, o.preOrder.expectedBy)).toBe(true);
    const seen = (await g.get(`/pre-orders/on-order/${key}`)).body.booking.preOrder;
    expect(seen.expectedBy).toBe(o.preOrder.expectedBy.toISOString());
    expect(preOrderEmailContent('confirmation', o)).toContain('Expected by');
  });

  it('a later date from staff tells the customer, but the refund date stays', async () => {
    const { a, g, key, o } = await longBooking();
    const res = await a.post(`/staff/pre-orders/${o._id}/extend`, { days: 60, note: 'Factory is late' });
    expect(res.status).toBe(200);
    const moved = await Order.findById(o._id);
    expect(moved.preOrder.outerDate).toEqual(o.preOrder.outerDate);
    expect(moved.preOrder.expectedBy).toEqual(o.preOrder.expectedBy);
    expect(moved.preOrder.newExpectedBy - o.preOrder.expectedBy).toBe(60 * DAY);
    expect(lateCancelOpen(moved, o.preOrder.expectedBy)).toBe(true);
    expect((await g.get(`/pre-orders/on-order/${key}`)).body.booking.preOrder.expectedBy).toBe(moved.preOrder.newExpectedBy.toISOString());
    expect(preOrderEmailContent('extended', moved)).toMatch(/refund has not moved/);
  });

  it('ready on time but the balance never paid: no refund right, and the advance is kept only when staff record it', async () => {
    const { a, o, key } = await longBooking();
    expect(preOrderEmailContent('confirmation', o)).toContain(`/on-order/${key}`); // no login needed
    await Order.updateOne({ _id: o._id }, { 'preOrder.cancelUntil': new Date(Date.now() - DAY) });
    expect((await a.post(`/staff/pre-orders/${o._id}/ready`, { freight: 0 })).status).toBe(200);
    // Paying the balance brings the customer back to their own page, not one that needs a login.
    expect(link.mock.calls.at(-1)[2].callbackUrl).toMatch(new RegExp(`/on-order/${key}$`));
    const ready = new Date(o.preOrder.expectedBy.getTime() - 30 * DAY);
    await Order.updateOne({ _id: o._id }, { 'preOrder.readyAt': ready, 'preOrder.freight': 0, 'preOrder.cancelUntil': new Date(Date.now() - DAY), 'preOrder.balanceDueAt': new Date(Date.now() - DAY) });
    const overdue = await Order.findById(o._id);
    expect(lateCancelOpen(overdue, new Date(o.preOrder.expectedBy.getTime() + DAY))).toBe(false);
    expect(overdue.status).toBe('processing'); // nothing closes it by itself
    const kept = await a.post(`/staff/pre-orders/${o._id}/keep-token`, { note: 'Three reminders, no answer', confirm: true });
    expect(kept.status).toBe(200);
    const closed = await Order.findById(o._id);
    expect(closed.status).toBe('cancelled');
    expect(closed.preOrder.refunds || []).toHaveLength(0);
    expect(closed.preOrder.decisions.at(-1)).toMatchObject({ action: 'token_kept', note: 'Three reminders, no answer' });
  });
});

it('booking from a product page stays shut even with the switch on: it has no approval step yet', async () => {
  const c = await login('customer');
  expect((await c.get(`/pre-orders/quote?productId=${new mongoose.Types.ObjectId()}`)).body.message).toMatch(/not open/);
});
