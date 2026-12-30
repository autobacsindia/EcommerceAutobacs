/**
 * Cancelling a pre-order with a refund: the 2 hours, the outer date and its extensions, and
 * sending the money back once. Real database; Razorpay's HTTP calls, the queue and the email
 * provider are stubbed.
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
const { default: orderRepository } = await import('../repositories/orderRepository.js');
const { customerPreOrder, lateCancelOpen } = await import('../utils/preOrder.js');
const staff = await import('../services/preOrderStaffService.js');
const svc = await import('../services/preOrderRefundService.js');

const HOUR = 3600e3; const DAY = 24 * HOUR;
const person = (team) => ({ _id: new mongoose.Types.ObjectId(), name: `${team} person`, role: 'staff', staff: { active: true, team } });
const ACCOUNTS = person('accounts'); const OPS = person('operations'); const GTM = person('sales');
const ADMIN = { _id: new mongoose.Types.ObjectId(), name: 'Admin', role: 'admin' };

let refund; let cancelLink; let n = 0;
beforeAll(async () => { await Payment.syncIndexes(); });
beforeEach(() => {
  jobs.length = 0;
  jest.spyOn(razorpayService, 'createPaymentLink').mockImplementation(async () => ({ id: `plink_${++n}`, shortUrl: `https://rzp.io/i/${n}` }));
  cancelLink = jest.spyOn(razorpayService, 'cancelPaymentLink').mockResolvedValue({ status: 'cancelled' });
  refund = jest.spyOn(razorpayService, 'refundPayment').mockImplementation(async (id, paise) => ({ success: true, refundId: `rfnd_${id}`, status: 'pending', amount: paise }));
  jest.spyOn(razorpayService, '_afterOrderPaid').mockImplementation(() => {});
  jest.spyOn(razorpayService, '_afterPreOrderConfirmed').mockImplementation(() => {});
});
afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([Order, Payment, User].map((M) => M.deleteMany({})));
});

const capture = (amount) => ({ id: `pay_${++n}`, amount: amount * 100, currency: 'INR', method: 'upi', status: 'captured' });
const again = (o) => Order.findById(o._id);
const shift = (o, fields) => Order.updateOne({ _id: o._id }, { $set: fields });

/** Booked and confirmed through the real payment routine, then aged by `agoMs`. */
async function booking({ agoMs = 0 } = {}) {
  const user = await User.create({ name: 'Asha', email: `asha${++n}@example.com`, role: 'customer', phone: '9876543210', passwordHash: 'x' });
  const id = new mongoose.Types.ObjectId();
  const linkId = `plink_t${++n}`;
  const o = await Order.create({
    _id: id, user: user._id,
    items: [{ product: new mongoose.Types.ObjectId(), quantity: 1, price: 185000, name: 'Profender APEX kit' }],
    shippingAddress: { fullName: 'Asha Menon', phone: '9876543210', addressLine1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682024', country: 'India' },
    subtotal: 185000, totalAmount: 185000, shippingCost: 0, status: 'awaiting_payment', paymentStatus: 'pending',
    paymentParts: [{ amount: 92500, linkId, linkUrl: 'https://rzp.io/i/t', expiresAt: new Date(Date.now() + HOUR) }],
    preOrder: {
      bookingId: `PB-${String(id).slice(-8).toUpperCase()}`, termsVersion: '1.0', termsShownAt: new Date(),
      vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: 2025, modifications: 'None' }, lockedPrice: 185000, token: 92500,
    },
  });
  await razorpayService.processPaymentPart(String(id), linkId, capture(92500));
  const p = (await again(o)).preOrder;
  if (agoMs) {
    await shift(o, Object.fromEntries(['confirmedAt', 'cancelUntil', 'outerDate'].map((k) => [`preOrder.${k}`, new Date(p[k] - agoMs)])));
  }
  jobs.length = 0;
  return again(o);
}
const payBalance = async (o) => {
  await staff.markReady(OPS, o._id, { freight: 4500 });
  const part = (await again(o)).paymentParts.find((x) => x.status === 'pending');
  await razorpayService.processPaymentPart(String(o._id), part.linkId, capture(97000));
  return again(o);
};
const owner = (o) => ({ id: String(o.user) });
const kinds = () => jobs.map((j) => j.kind || j.name);

describe('the 2 hours', () => {
  it('the customer cancels: closed, the full token is due back, everyone is told, and asking twice changes nothing', async () => {
    const o = await booking();
    const first = await svc.cancelByCustomer(owner(o), o._id);
    expect(first).toMatchObject({ stage: 'closed', canCancel: false, refund: { amount: 92500, done: false } });
    const c = await again(o);
    expect(c).toMatchObject({ status: 'cancelled', cancelledBy: 'customer' });
    expect(c.refundDetails?.requestedAt).toBeUndefined();
    expect(c.preOrder.cancelledFor).toBe('two_hours');
    expect(c.preOrder.refunds.map((r) => [r.amount, r.status, r.gatewayPaymentId])).toEqual([[92500, 'due', o.paymentParts[0].gatewayPaymentId]]);
    expect(kinds()).toEqual(['cancelled', 'send-staff-preorder-cancelled-alert']);
    expect(await svc.cancelByCustomer(owner(o), o._id)).toMatchObject({ stage: 'closed' });
    expect(jobs).toHaveLength(2);
    expect((await again(o)).preOrder.refunds).toHaveLength(1);
  });

  it('two clicks at once record one refund', async () => {
    const o = await booking();
    await Promise.allSettled([svc.cancelByCustomer(owner(o), o._id), svc.cancelByCustomer(owner(o), o._id)]);
    expect((await again(o)).preOrder.refunds).toHaveLength(1);
    expect(kinds().filter((k) => k === 'cancelled')).toHaveLength(1);
  });

  it('after the 2 hours it is blocked, and nobody can cancel somebody else\'s', async () => {
    const o = await booking({ agoMs: 2 * HOUR + 1000 });
    await expect(svc.cancelByCustomer(owner(o), o._id)).rejects.toMatchObject({ statusCode: 409 });
    const fresh = await booking();
    await expect(svc.cancelByCustomer({ id: String(new mongoose.Types.ObjectId()) }, fresh._id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await again(fresh)).status).toBe('processing');
  });
});

describe('sending the refund', () => {
  const cancelled = async () => { const o = await booking(); await svc.cancelByCustomer(owner(o), o._id); jobs.length = 0; return again(o); };
  const part = (o) => String(o.preOrder.refunds[0].part);

  it('goes to the token\'s own payment; the webhook finishes it once', async () => {
    const o = await cancelled();
    await svc.sendRefunds(ACCOUNTS, o._id);
    expect(refund).toHaveBeenCalledWith(o.paymentParts[0].gatewayPaymentId, 9250000, expect.objectContaining({ preOrderPartId: part(o) }));
    await expect(svc.sendRefunds(ACCOUNTS, o._id)).rejects.toMatchObject({ statusCode: 409 });
    const entity = { id: `rfnd_${o.paymentParts[0].gatewayPaymentId}`, amount: 9250000, notes: { orderId: String(o._id), preOrderPartId: part(o) } };
    await razorpayService.applyRefundWebhook(entity, 'completed');
    await razorpayService.applyRefundWebhook(entity, 'completed');
    expect(await again(o)).toMatchObject({ status: 'cancelled', paymentStatus: 'refunded' });
    expect(await Payment.findOne({ order: o._id })).toMatchObject({ refundAmount: 92500, status: 'refunded' });
    expect(kinds()).toEqual(['refunded']);
    expect(refund).toHaveBeenCalledTimes(1);
  });

  it('two people pressing at once send it once', async () => {
    const o = await cancelled();
    await Promise.allSettled([svc.sendRefunds(ACCOUNTS, o._id), svc.sendRefunds(ADMIN, o._id)]);
    expect(refund).toHaveBeenCalledTimes(1);
  });

  it('a refusal is shown and can be tried again', async () => {
    const o = await cancelled();
    refund.mockRejectedValueOnce(new Error('Not enough balance in Razorpay'));
    await expect(svc.sendRefunds(ACCOUNTS, o._id)).rejects.toMatchObject({ statusCode: 502 });
    const row = (await staff.listPreOrders(ACCOUNTS, { view: 'refund' })).bookings[0];
    expect(row).toMatchObject({ refund: { state: 'failed', problem: 'Not enough balance in Razorpay' }, can: { refund: true, recordRefund: false } });
    await svc.sendRefunds(ACCOUNTS, o._id);
    expect((await again(o)).preOrder.refunds[0]).toMatchObject({ status: 'processing', failureReason: '' });
  });

  it('one stuck by a crash can be sent again after a while; the hourly check finds a lost webhook', async () => {
    const o = await cancelled();
    await shift(o, { 'preOrder.refunds.0.status': 'processing', 'preOrder.refunds.0.startedAt': new Date() });
    await expect(svc.sendRefunds(ACCOUNTS, o._id)).rejects.toMatchObject({ statusCode: 409 });
    await shift(o, { 'preOrder.refunds.0.startedAt': new Date(Date.now() - HOUR) });
    await svc.sendRefunds(ACCOUNTS, o._id);
    const { refundId } = (await again(o)).preOrder.refunds[0];
    const ask = jest.spyOn(razorpayService, 'listPaymentRefunds').mockResolvedValue([{ id: refundId, status: 'pending' }]);
    expect(await svc.recheckRefunds()).toEqual({ checked: 1, settled: 0 });
    ask.mockResolvedValue([{ id: refundId, status: 'processed' }]);
    expect(await svc.recheckRefunds()).toEqual({ checked: 1, settled: 1 });
    expect((await again(o)).paymentStatus).toBe('refunded');
    expect(await svc.recheckRefunds()).toEqual({ checked: 0, settled: 0 });
  });

  it('only the admin can record one paid outside Razorpay, and only money people can send it', async () => {
    const o = await cancelled();
    for (const who of [OPS, GTM]) await expect(svc.sendRefunds(who, o._id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.sendRefunds(ACCOUNTS, o._id, { reference: 'UTR12345' })).rejects.toMatchObject({ statusCode: 403 });
    await svc.sendRefunds(ADMIN, o._id, { reference: 'UTR12345' });
    expect(refund).not.toHaveBeenCalled();
    expect((await again(o)).preOrder.refunds[0]).toMatchObject({ status: 'completed', reference: 'UTR12345' });
  });
});

describe('the outer date', () => {
  it('opens a 15-day right to a refund, and only then', async () => {
    const o = await booking({ agoMs: 119 * DAY });
    const at = (days) => new Date(o.preOrder.outerDate.getTime() + days * DAY);
    expect([at(-0.01), at(0), at(14.9), at(15)].map((t) => lateCancelOpen(o, t))).toEqual([false, true, true, false]);
    expect(customerPreOrder(o, at(1))).toMatchObject({ canCancel: true });
  });

  it('gives back everything paid, each payment on its own', async () => {
    const o = await payBalance(await booking({ agoMs: 100 * DAY }));
    await shift(o, { 'preOrder.outerDate': new Date(Date.now() - DAY) });
    await svc.cancelByCustomer(owner(o), o._id, { note: 'Too late for me' });
    const c = await again(o);
    expect(c.preOrder.cancelledFor).toBe('outer_date');
    expect(c.preOrder.refunds.map((r) => r.amount)).toEqual([92500, 97000]);
    expect(c.refundDetails?.requestedAt).toBeUndefined();
    await svc.sendRefunds(ACCOUNTS, o._id);
    expect(refund.mock.calls.map((x) => x[1])).toEqual([9250000, 9700000]);
    // One of two done: the order is not "refunded" yet.
    await svc.settlePreOrderRefund(o._id, c.preOrder.refunds[0].part, { id: 'rfnd_a' }, 'completed');
    expect((await again(o)).paymentStatus).toBe('paid');
    await svc.settlePreOrderRefund(o._id, c.preOrder.refunds[1].part, { id: 'rfnd_b' }, 'completed');
    expect((await again(o)).paymentStatus).toBe('refunded');
  });

  it('waits while we wait for the balance, but a late request for it does not take the right away', async () => {
    const o = await booking({ agoMs: 119 * DAY });
    await staff.markReady(OPS, o._id, { freight: 0 });
    const inTime = await again(o);
    expect(lateCancelOpen(inTime, new Date(inTime.preOrder.outerDate.getTime() + DAY))).toBe(false);
    const late = await booking({ agoMs: 121 * DAY });
    await staff.markReady(OPS, late._id, { freight: 0 });
    await shift(late, { 'preOrder.balanceDueAt': new Date(Date.now() - HOUR) });
    expect(lateCancelOpen(await again(late))).toBe(true);
    await expect(staff.keepToken(ACCOUNTS, late._id, { note: 'no answer', confirm: true })).rejects.toMatchObject({ statusCode: 409 });
    await svc.cancelByCustomer(owner(late), late._id);
    expect(cancelLink).toHaveBeenCalledTimes(1);
  });

  it('the days spent waiting for the balance are added to it', async () => {
    const o = await booking({ agoMs: 50 * DAY });
    await staff.markReady(OPS, o._id, { freight: 4500 });
    await shift(o, { 'preOrder.readyAt': new Date(Date.now() - 4 * DAY) });
    const part = (await again(o)).paymentParts[1];
    await razorpayService.processPaymentPart(String(o._id), part.linkId, capture(97000));
    expect(Math.round(((await again(o)).preOrder.outerDate - o.preOrder.outerDate) / DAY)).toBe(4);
  });

  it('can be moved with a reason the customer is told, but never once it has passed', async () => {
    const o = await booking({ agoMs: 100 * DAY });
    await expect(svc.extendOuterDate(OPS, o._id, { days: 10, note: 'Port strike' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.extendOuterDate(ACCOUNTS, o._id, { days: 10 })).rejects.toMatchObject({ statusCode: 400 });
    await svc.extendOuterDate(ACCOUNTS, o._id, { days: 10, note: 'Port strike' });
    const e = await again(o);
    expect(e.preOrder.outerDate - o.preOrder.outerDate).toBe(10 * DAY);
    expect(e.preOrder.decisions[0]).toMatchObject({ action: 'extended', note: 'Port strike', byName: 'accounts person' });
    expect(kinds()).toEqual(['extended']);
    const passed = await booking({ agoMs: 121 * DAY });
    await expect(svc.extendOuterDate(ACCOUNTS, passed._id, { days: 10, note: 'Port strike' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('the sweep warns the teams 2 weeks before, then tells the customer once it passes', async () => {
    const o = await booking({ agoMs: 110 * DAY });
    await shift(o, { 'preOrder.sent': { confirmation: { sentAt: new Date() } } });
    const noon = new Date(new Date().toISOString().slice(0, 10) + 'T06:30:00Z');
    await staff.sweepPreOrders({ now: noon });
    await staff.sweepPreOrders({ now: noon });
    expect(jobs).toEqual([{ name: 'send-staff-preorder-late-alert', orderIds: [String(o._id)] }]);
    jobs.length = 0;
    await staff.sweepPreOrders({ now: new Date(noon.getTime() + 12 * DAY) });
    expect(kinds().sort()).toEqual(['outer_date', 'send-staff-preorder-late-alert']);
    expect((await again(o)).status).toBe('processing');
  });
});

describe('when we cannot fulfil it', () => {
  it('accounts cancels with a full refund and a reason; not after dispatch, not by others', async () => {
    const o = await booking({ agoMs: 30 * DAY });
    for (const who of [OPS, GTM]) await expect(svc.cancelByStaff(who, o._id, { note: 'Discontinued' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.cancelByStaff(ACCOUNTS, o._id, {})).rejects.toMatchObject({ statusCode: 400 });
    const row = await svc.cancelByStaff(ACCOUNTS, o._id, { note: 'Discontinued by the maker' });
    expect(row).toMatchObject({ stage: 'closed', refund: { state: 'due', amount: 92500 } });
    expect((await again(o)).preOrder.cancelledFor).toBe('cannot_fulfil');
    const sent = await payBalance(await booking({ agoMs: 30 * DAY }));
    await shift(sent, { status: 'shipped' });
    await expect(svc.cancelByStaff(ACCOUNTS, sent._id, { note: 'Discontinued' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('the slower of two people cancelling is told in plain words, and nothing changes', async () => {
    const o = await booking({ agoMs: 30 * DAY });
    const save = orderRepository.save.bind(orderRepository);
    jest.spyOn(orderRepository, 'save').mockImplementationOnce(async (...args) => {
      await Order.updateOne({ _id: o._id }, { $inc: { __v: 1 } }); // someone else saved first
      return save(...args);
    });
    await expect(svc.cancelByStaff(ACCOUNTS, o._id, { note: 'Discontinued' })).rejects.toMatchObject({
      statusCode: 409, message: expect.stringMatching(/just updated by someone else/),
    });
    const after = await again(o);
    expect(after.status).toBe('processing');
    expect(after.preOrder.refunds ?? []).toHaveLength(0);
  });

  it('money that lands on a booking being cancelled goes on the refund list, and never reopens it', async () => {
    const o = await booking({ agoMs: 30 * DAY });
    await staff.markReady(OPS, o._id, { freight: 4500 });
    const { linkId } = (await again(o)).paymentParts[1];
    await svc.cancelByStaff(ACCOUNTS, o._id, { note: 'Discontinued' });
    const pay = capture(97000);
    await razorpayService.processPaymentPart(String(o._id), linkId, pay);
    await razorpayService.processPaymentPart(String(o._id), linkId, pay);
    const c = await again(o);
    expect(c.status).toBe('cancelled');
    expect(c.preOrder.refunds.map((r) => [r.amount, r.status])).toEqual([[92500, 'due'], [97000, 'due']]);
    expect(razorpayService._afterOrderPaid).not.toHaveBeenCalled();
  });
});

describe('the customer\'s lifetime spend', () => {
  const spend = async (o) => (await User.findById(o.user).lean()).totalSpentPaise || 0;
  it('counts a booking only when it is paid in full, once', async () => {
    const o = await booking({ agoMs: 30 * DAY });
    expect(await spend(o)).toBe(0);
    await payBalance(o);
    expect(await spend(o)).toBe(18950000);
    await svc.cancelByStaff(ACCOUNTS, o._id, { note: 'Discontinued' });
    expect(await spend(o)).toBe(0);
  });
});

it('every email states the refund or the date in plain words', async () => {
  const { PRE_ORDER_EMAILS } = await import('../utils/preOrderEmails.js');
  const { companyInfo } = await import('../config/company.js');
  const o = await booking({ agoMs: 30 * DAY });
  await svc.extendOuterDate(ACCOUNTS, o._id, { days: 10, note: 'Port strike in Laem Chabang' });
  const send = (kind, order) => PRE_ORDER_EMAILS[kind]({ order: order.toObject(), company: companyInfo });
  expect(send('extended', await again(o)).text).toContain('Port strike in Laem Chabang');
  expect(send('outer_date', await again(o)).text).toMatch(/full refund/);
  await svc.cancelByStaff(ACCOUNTS, o._id, { note: 'Discontinued' });
  const mail = send('cancelled', await again(o));
  expect(mail.text).toContain('92,500');
  expect(mail.text).toContain('5 to 9 business days');
  await svc.sendRefunds(ADMIN, o._id, { reference: 'UTR98765' });
  expect(send('refunded', await again(o)).text).toContain('UTR98765');
});
