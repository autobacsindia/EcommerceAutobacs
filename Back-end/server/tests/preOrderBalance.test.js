/**
 * Pre-orders after the token: ready to dispatch, freight, the balance, more time, and the
 * staff decision to close a booking. Real database and transactions; only Razorpay's HTTP
 * calls, the queue and the email provider are stubbed.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

jest.setTimeout(120000);
process.env.RAZORPAY_KEY_ID ||= 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET ||= 'rzp_test_secret';

const jobs = [];
const queues = await import('../queue/queues.js');
jest.unstable_mockModule('../queue/queues.js', () => ({ ...queues, enqueueNotification: (name, data) => { jobs.push({ name, ...data }); } }));

const { default: Order } = await import('../models/Order.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: User } = await import('../models/User.js');
const { default: razorpayService } = await import('../services/razorpayService.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');
const { default: emailHandler } = await import('../services/emailHandler.js');
const { reconcileSalesLinks } = await import('../services/paymentReconciliationService.js');
const { targetProblem } = await import('../services/orderTransferService.js');
const { emailPreOrder } = await import('../services/preOrderEmailService.js');
const { customerPreOrder } = await import('../utils/preOrder.js');
const svc = await import('../services/preOrderStaffService.js');

const HOUR = 3600e3; const DAY = 24 * HOUR;
const NOON = new Date('2026-12-30T06:30:00Z'); // 12:00 IST
const NIGHT = new Date('2026-12-30T20:30:00Z'); // 02:00 IST
const person = (team, isHead = false) => ({ _id: new mongoose.Types.ObjectId(), name: `${team} person`, role: 'staff', staff: { active: true, team, isHead } });
const ACCOUNTS = person('accounts'); const OPS = person('operations'); const BUYER = person('procurement'); const GTM = person('sales');
const ADMIN = { _id: new mongoose.Types.ObjectId(), name: 'Admin', role: 'admin' };

let makeLink; let cancelLink; let orderPaid; let n = 0;
beforeAll(async () => { await Payment.syncIndexes(); });
beforeEach(() => {
  jobs.length = 0;
  makeLink = jest.spyOn(razorpayService, 'createPaymentLink').mockImplementation(async () => ({ id: `plink_${++n}`, shortUrl: `https://rzp.io/i/${n}` }));
  cancelLink = jest.spyOn(razorpayService, 'cancelPaymentLink').mockResolvedValue({ status: 'cancelled' });
  orderPaid = jest.spyOn(razorpayService, '_afterOrderPaid').mockImplementation(() => {});
});
afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([Order, Payment, User].map((M) => M.deleteMany({})));
});

/** A confirmed booking, token paid `agoMs` ago. */
async function booking({ agoMs = 10 * DAY, ...over } = {}) {
  const at = new Date(Date.now() - agoMs);
  const user = await User.create({ name: 'Asha', email: `asha${++n}@example.com`, role: 'customer', phone: '9876543210', passwordHash: 'x' });
  const id = new mongoose.Types.ObjectId();
  return Order.create({
    _id: id, user: user._id,
    items: [{ product: new mongoose.Types.ObjectId(), quantity: 1, price: 185000, name: 'Profender APEX kit' }],
    shippingAddress: { fullName: 'Asha Menon', phone: '9876543210', addressLine1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682024', country: 'India' },
    subtotal: 185000, totalAmount: 185000, shippingCost: 0, status: 'processing', paymentStatus: 'pending',
    paymentParts: [{ amount: 74000, linkId: `plink_t${++n}`, linkUrl: 'https://rzp.io/i/t', expiresAt: at, status: 'paid', gatewayPaymentId: `pay_t${n}`, paidAt: at, createdAt: at }],
    preOrder: {
      bookingId: `PB-${String(id).slice(-8).toUpperCase()}`, termsVersion: '1.0', acceptedAt: at,
      vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: 2025, modifications: 'None' },
      lockedPrice: 185000, token: 74000, confirmedAt: at, cancelUntil: new Date(at.getTime() + 2 * HOUR), outerDate: new Date(at.getTime() + 120 * DAY),
      sent: { confirmation: { claimedAt: at, sentAt: at } },
      ...over,
    },
  });
}
const again = (o) => Order.findById(o._id);
const ready = async (over) => { const o = await booking(over); await svc.markReady(OPS, o._id, { freight: 4500 }); return again(o); };
const overdue = async () => { const o = await ready(); await Order.updateOne({ _id: o._id }, { $set: { 'preOrder.balanceDueAt': new Date(Date.now() - DAY) } }); return again(o); };
const capture = (amount, id = `pay_${++n}`) => ({ id, amount: amount * 100, currency: 'INR', method: 'netbanking', status: 'captured' });

describe('ready to dispatch', () => {
  it('asks for exactly price − token + freight, due in 7 days, and tells the customer once', async () => {
    const o = await ready();
    expect(o).toMatchObject({ totalAmount: 189500, shippingCost: 4500, paymentStatus: 'pending', status: 'processing' });
    expect(o.paymentParts.map((p) => [p.amount, p.status])).toEqual([[74000, 'paid'], [115500, 'pending']]);
    expect(o.preOrder).toMatchObject({ lockedPrice: 185000, freight: 4500 });
    expect(o.preOrder.balanceDueAt - o.preOrder.readyAt).toBe(7 * DAY);
    expect(o.preOrder.decisions[0]).toMatchObject({ action: 'ready', byName: 'operations person' });
    expect(makeLink.mock.calls[0][2].part).toMatchObject({ amount: 115500, ref: 2 });
    expect(jobs).toEqual([{ name: 'send-preorder-email', orderId: String(o._id), kind: 'ready', key: 'ready' }]);
    expect(customerPreOrder(o)).toMatchObject({ stage: 'balance_due', balance: 115500, freight: 4500, payAmount: 115500 });
  });

  it('two people at once make one link', async () => {
    const o = await booking();
    const r = await Promise.allSettled([svc.markReady(OPS, o._id, { freight: 1 }), svc.markReady(ACCOUNTS, o._id, { freight: 2 })]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(makeLink).toHaveBeenCalledTimes(1);
    expect((await again(o)).paymentParts).toHaveLength(2);
  });

  it('works on the next try when Razorpay failed the first time, with nothing changed in between', async () => {
    const o = await booking();
    makeLink.mockRejectedValueOnce(new Error('gateway down'));
    await expect(svc.markReady(OPS, o._id, { freight: 4500 })).rejects.toMatchObject({ statusCode: 502 });
    expect(await again(o)).toMatchObject({ totalAmount: 185000, shippingCost: 0 });
    expect(jobs).toEqual([]);
    await svc.markReady(OPS, o._id, { freight: 4500 });
    expect((await again(o)).totalAmount).toBe(189500);
  });

  it.each([undefined, '', '  ', -1, 'abc', null, [], 300000])('refuses freight %p', async (freight) => {
    const o = await booking();
    await expect(svc.markReady(OPS, o._id, { freight })).rejects.toMatchObject({ statusCode: 400 });
    expect(makeLink).not.toHaveBeenCalled();
  });

  it('accepts a typed 0, but not during the 2 hours, and not twice', async () => {
    const fresh = await booking({ agoMs: HOUR });
    await expect(svc.markReady(OPS, fresh._id, { freight: 0 })).rejects.toMatchObject({ statusCode: 409 });
    const o = await booking();
    await svc.markReady(OPS, o._id, { freight: 0 });
    expect((await again(o)).paymentParts[1].amount).toBe(111000);
    await expect(svc.markReady(OPS, o._id, { freight: 0 })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('the balance', () => {
  it('the same webhook twice pays it once, and only then can it be dispatched', async () => {
    const o = await ready();
    expect((await orderStatusService.updateOrderStatus(String(o._id), 'shipped', { isAdmin: true })).success).toBe(false);
    const pay = capture(115500);
    const link = o.paymentParts[1].linkId;
    await razorpayService.processPaymentPart(String(o._id), link, pay);
    await razorpayService.processPaymentPart(String(o._id), link, pay);
    const paid = await again(o);
    expect(paid).toMatchObject({ paymentStatus: 'paid', status: 'processing' });
    expect(paid.preOrder.balancePaidAt).toBeInstanceOf(Date);
    expect(await Payment.countDocuments({ order: o._id })).toBe(1);
    expect(orderPaid).toHaveBeenCalledTimes(1);
    expect(orderPaid).toHaveBeenCalledWith(String(o._id), { preOrder: true });
    expect((await orderStatusService.updateOrderStatus(String(o._id), 'shipped', { isAdmin: true })).success).toBe(true);
  });

  it('a wrong amount is refused and the balance stays due', async () => {
    const o = await ready();
    await expect(razorpayService.processPaymentPart(String(o._id), o.paymentParts[1].linkId, capture(1))).rejects.toThrow(/amount mismatch/i);
    expect((await again(o)).paymentStatus).toBe('pending');
  });

  it('a missed webhook is recovered by the reconciliation sweep', async () => {
    const o = await ready();
    jest.spyOn(razorpayService, 'fetchPaymentLinkCaptures').mockResolvedValue({ status: 'paid', payments: [capture(115500)] });
    expect((await reconcileSalesLinks({ now: Date.now() + HOUR })).recovered).toBe(1);
    expect((await again(o)).paymentStatus).toBe('paid');
  });

  it('money from another order cannot be moved onto a booking', () => {
    const user = new mongoose.Types.ObjectId();
    expect(targetProblem({ _id: 'a', user }, { _id: 'b', user, status: 'awaiting_payment', paymentStatus: 'pending', preOrder: { bookingId: 'PB-1' } })).toMatch(/pre-order/);
  });
});

describe('more time', () => {
  it('counts from today when it is already late, keeps the live link, and records why', async () => {
    const o = await overdue();
    const row = await svc.giveMoreTime(ACCOUNTS, o._id, { days: 5, note: 'Loan is being released' });
    expect(row.stage).toBe('balance_due');
    expect(Math.round((new Date(row.balanceDueAt) - Date.now()) / DAY)).toBe(5);
    expect(row.decisions[1]).toMatchObject({ action: 'more_time', note: '5 more days: Loan is being released' });
    expect(makeLink).toHaveBeenCalledTimes(1);
  });

  it('replaces a link that would end too soon: the old one is stopped first', async () => {
    const o = await overdue();
    await Order.updateOne({ _id: o._id }, { $set: { 'paymentParts.1.expiresAt': new Date() } });
    await svc.giveMoreTime(ACCOUNTS, o._id, { days: 5, note: 'Loan delay' });
    const after = await again(o);
    expect(cancelLink).toHaveBeenCalledWith(o.paymentParts[1].linkId);
    expect(after.paymentParts.map((p) => [p.amount, p.status])).toEqual([[74000, 'paid'], [115500, 'cancelled'], [115500, 'pending']]);
  });

  it('stops when Razorpay will not cancel the old link: it was probably just paid', async () => {
    const o = await overdue();
    await Order.updateOne({ _id: o._id }, { $set: { 'paymentParts.1.expiresAt': new Date() } });
    cancelLink.mockRejectedValue(new Error('already paid'));
    jest.spyOn(razorpayService, 'fetchPaymentLinkStatus').mockResolvedValue({ status: 'paid' });
    await expect(svc.giveMoreTime(ACCOUNTS, o._id, { days: 5, note: 'Loan delay' })).rejects.toMatchObject({ statusCode: 409 });
    expect(makeLink).toHaveBeenCalledTimes(1);
  });

  it.each([[0, 'why'], [31, 'why'], [1.5, 'why'], [5, ''], [5, 'x']])('refuses %p days with note %p', async (days, note) => {
    const o = await overdue();
    await expect(svc.giveMoreTime(ACCOUNTS, o._id, { days, note })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('closing a booking and keeping the token', () => {
  const YES = { note: 'No answer to three calls', confirm: true };

  it('only after the due date, with a reason and a confirmation', async () => {
    const early = await ready();
    await expect(svc.keepToken(ACCOUNTS, early._id, YES)).rejects.toMatchObject({ statusCode: 409 });
    const o = await overdue();
    await expect(svc.keepToken(ACCOUNTS, o._id, { note: 'No answer' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(svc.keepToken(ACCOUNTS, o._id, { confirm: true })).rejects.toMatchObject({ statusCode: 400 });
    expect((await again(o)).status).toBe('processing');
  });

  it('stops the link, closes the order, flags no refund and tells the customer', async () => {
    const o = await overdue();
    jobs.length = 0;
    const row = await svc.keepToken(ACCOUNTS, o._id, YES);
    expect(row).toMatchObject({ stage: 'closed', balance: 0 });
    const closed = await again(o);
    expect(closed.status).toBe('cancelled');
    expect(closed.refundDetails?.requestedAt).toBeUndefined();
    expect(closed.paymentParts.map((p) => p.status)).toEqual(['paid', 'cancelled']);
    expect(closed.preOrder.decisions.at(-1)).toMatchObject({ action: 'token_kept', note: YES.note, byName: 'accounts person' });
    expect(cancelLink).toHaveBeenCalledWith(o.paymentParts[1].linkId);
    expect(jobs).toEqual([{ name: 'send-preorder-email', orderId: String(o._id), kind: 'token_kept', key: 'token_kept' }]);
    await expect(svc.keepToken(ACCOUNTS, o._id, YES)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('a balance that lands while it is being closed wins', async () => {
    const o = await overdue();
    cancelLink.mockImplementation(async (linkId) => { await razorpayService.processPaymentPart(String(o._id), linkId, capture(115500)); });
    await expect(svc.keepToken(ACCOUNTS, o._id, YES)).rejects.toMatchObject({ statusCode: 409 });
    expect(await again(o)).toMatchObject({ status: 'processing', paymentStatus: 'paid' });
  });

  it('the ordinary cancel is still refused', async () => {
    const o = await overdue();
    expect((await orderStatusService.updateOrderStatus(String(o._id), 'cancelled', { isAdmin: true })).success).toBe(false);
  });
});

describe('who may do what', () => {
  it('buyers and GTM can look, operations can mark ready, only accounts and the admin decide', async () => {
    const o = await booking();
    for (const who of [BUYER, GTM]) await expect(svc.markReady(who, o._id, { freight: 0 })).rejects.toMatchObject({ statusCode: 403 });
    const late = await overdue();
    for (const who of [BUYER, GTM, OPS]) {
      await expect(svc.giveMoreTime(who, late._id, { days: 1, note: 'please' })).rejects.toMatchObject({ statusCode: 403 });
      await expect(svc.keepToken(who, late._id, { note: 'please', confirm: true })).rejects.toMatchObject({ statusCode: 403 });
    }
    expect((await svc.listPreOrders(OPS, { view: 'overdue' })).bookings[0].can).toMatchObject({ ready: false, moreTime: false, keepToken: false });
    expect((await svc.listPreOrders(ADMIN, { view: 'overdue' })).bookings[0].can).toMatchObject({ ready: false, moreTime: true, keepToken: true });
    await expect(svc.listPreOrders(person('marketing'), {})).rejects.toMatchObject({ statusCode: 403 });
  });

  it('an order that is not a confirmed booking is not found', async () => {
    await expect(svc.markReady(OPS, new mongoose.Types.ObjectId(), { freight: 0 })).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.markReady(OPS, 'nonsense', { freight: 0 })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('the list', () => {
  it('puts each booking in one tab and pages without gaps or repeats', async () => {
    const o = await booking(); const r = await ready(); const late = await overdue();
    const ids = async (view) => (await svc.listPreOrders(ACCOUNTS, { view })).bookings.map((b) => b.id);
    expect(await ids('waiting')).toEqual([String(o._id)]);
    expect(await ids('balance')).toEqual([String(r._id)]);
    expect(await ids('overdue')).toEqual([String(late._id)]);

    const sameMoment = new Date();
    await Order.insertMany(await Promise.all(Array.from({ length: 27 }, async () => {
      const x = (await booking()).toObject(); await Order.deleteOne({ _id: x._id }); x.preOrder.confirmedAt = sameMoment; return x;
    })));
    const first = await svc.listPreOrders(ACCOUNTS, { view: 'waiting' });
    const second = await svc.listPreOrders(ACCOUNTS, { view: 'waiting', cursor: first.nextCursor });
    expect(first.bookings).toHaveLength(25);
    expect(new Set([...first.bookings, ...second.bookings].map((b) => b.id)).size).toBe(28);
    expect(second.nextCursor).toBeNull();
    await expect(svc.listPreOrders(ACCOUNTS, { view: 'waiting', cursor: 'rubbish' })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('the hourly sweep', () => {
  const dueIn = (o, ms, from) => Order.updateOne({ _id: o._id }, { $set: { 'preOrder.balanceDueAt': new Date(from.getTime() + ms), 'preOrder.sent.ready': { sentAt: from } } });
  const kinds = () => jobs.map((j) => j.key || j.name);

  it('reminds at 3 days and at 1 day, once each, never at night', async () => {
    const send = jest.spyOn(emailHandler, 'sendPreOrder').mockResolvedValue({ success: true });
    const o = await ready();
    await dueIn(o, 5 * DAY, NOON); jobs.length = 0;
    await svc.sweepPreOrders({ now: NOON });
    expect(jobs).toEqual([]);
    await dueIn(o, 2.5 * DAY, NOON);
    await svc.sweepPreOrders({ now: NIGHT });
    expect(jobs).toEqual([]);
    await svc.sweepPreOrders({ now: NOON });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].key).toMatch(/^reminder_3_/);
    // Send it for real (the email's own check uses today's clock, so the due date must be ahead).
    if (new Date(NOON.getTime() + 2.5 * DAY) > new Date()) {
      await emailPreOrder(jobs[0].orderId, jobs[0].kind, jobs[0].key);
      expect(send).toHaveBeenCalledTimes(1);
    } else {
      await Order.updateOne({ _id: o._id }, { $set: { [`preOrder.sent.${jobs[0].key}`]: { sentAt: NOON } } });
    }
    jobs.length = 0;
    await svc.sweepPreOrders({ now: NOON });
    expect(jobs).toEqual([]);
    await dueIn(o, 0.5 * DAY, NOON);
    await svc.sweepPreOrders({ now: NOON });
    expect(kinds()[0]).toMatch(/^reminder_1_/);
  });

  it('an overdue balance is only reported: weekly, and the booking stays open', async () => {
    const o = await ready();
    await dueIn(o, -HOUR, NOON); jobs.length = 0;
    await svc.sweepPreOrders({ now: NOON });
    await svc.sweepPreOrders({ now: new Date(NOON.getTime() + DAY) });
    expect(jobs).toEqual([{ name: 'send-staff-preorder-overdue-alert', orderIds: [String(o._id)] }]);
    await svc.sweepPreOrders({ now: new Date(NOON.getTime() + 8 * DAY) });
    expect(jobs).toHaveLength(2);
    expect(await again(o)).toMatchObject({ status: 'processing', paymentStatus: 'pending' });
    expect((await again(o)).preOrder.decisions).toHaveLength(1);
  });

  it('sends again an email the queue lost', async () => {
    await booking({ sent: undefined });
    await svc.sweepPreOrders({ now: NIGHT > new Date() ? NIGHT : new Date() });
    expect(kinds()).toEqual(['confirmation']);
  });
});

describe('emails', () => {
  it('each goes once, a failed one can be retried, and an outdated one is dropped', async () => {
    const o = await ready();
    const send = jest.spyOn(emailHandler, 'sendPreOrder').mockResolvedValueOnce({ success: false, error: 'provider down' }).mockResolvedValue({ success: true });
    await expect(emailPreOrder(o._id, 'ready')).rejects.toThrow(/provider down/);
    expect(await emailPreOrder(o._id, 'ready')).toEqual({ status: 'sent' });
    expect(await emailPreOrder(o._id, 'ready')).toEqual({ status: 'already-sent' });
    expect(send).toHaveBeenCalledTimes(2);
    await razorpayService.processPaymentPart(String(o._id), o.paymentParts[1].linkId, capture(115500));
    expect(await emailPreOrder(o._id, 'reminder', 'reminder_1_x')).toEqual({ status: 'not-current' });
  });

  it('states the exact amounts, the due date and the link', async () => {
    const { PRE_ORDER_EMAILS } = await import('../utils/preOrderEmails.js');
    const { companyInfo } = await import('../config/company.js');
    const o = (await ready()).toObject();
    const { subject, text, html } = PRE_ORDER_EMAILS.ready({ order: o, company: companyInfo });
    expect(subject).toContain(o.preOrder.bookingId);
    for (const s of ['1,15,500', '4,500', '74,000', '1,85,000']) { expect(text).toContain(s); expect(html).toContain(s); }
    expect(html).toContain(o.paymentParts[1].linkUrl);
    const kept = PRE_ORDER_EMAILS.token_kept({ order: o, company: companyInfo });
    expect(kept.text).toMatch(/not refunded/);
  });
});
