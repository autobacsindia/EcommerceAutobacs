/**
 * "Please do not pay the delivery agent": when it is due, who gets it, that it goes once,
 * and what it says. In-memory database; the email provider, WhatsApp and queue are fakes.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const enqueued = [];
const mockQueue = { add: (name, data, opts) => { enqueued.push({ name, data, opts }); return Promise.resolve({}); } };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getSearchSyncQueue: () => mockQueue,
  getMediaQueue: () => mockQueue, enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const sent = [];
let reply = { success: true };
jest.unstable_mockModule('../services/emailHandler.js', () => {
  const sendOrderProgress = async (args) => { if (reply.success) sent.push(args); return reply; };
  return { default: new Proxy({ sendOrderProgress }, { get: (t, k) => (k in t ? t[k] : async () => ({ success: true })) }) };
});

const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const { default: OrderExtraCharge } = await import('../models/OrderExtraCharge.js');
const svc = await import('../services/orderProgressService.js');
const { sendOrderWhatsApp } = await import('../services/whatsapp/orderWhatsAppService.js');
const { loadCustomerProgressConfig } = await import('../config/customerProgress.js');
const { noExtraPaymentDue, workingDayBefore, NO_EXTRA_PAYMENT: KEY } = await import('../utils/noExtraPayment.js');
const { dueRoadUpdate } = await import('../utils/onTheRoad.js');
const { orderProgressEmail } = await import('../utils/orderProgressEmail.js');
const { companyInfo } = await import('../config/company.js');
const { PROGRESS_EVENT } = await import('../services/customerMessageLog.js');

const ist = (s) => new Date(`${s}+05:30`);
const cfg = loadCustomerProgressConfig({ CUSTOMER_NO_EXTRA_PAYMENT: '2027-01-04', STAFF_HOLIDAYS: '2027-01-14' });
const OFF = loadCustomerProgressConfig({});
// Mon 4 Jan 2027, 16:00. The next working day is Tue 5 Jan.
const SHIPPED = ist('2027-01-04T16:00:00');
const TUE = ist('2027-01-05T10:15:00');
const ofd = { trackingSteps: [{ status: 'out_for_delivery', at: SHIPPED }] };

const ENV = ['REDIS_URL', 'CUSTOMER_NO_EXTRA_PAYMENT', 'WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_TEMPLATE_NO_EXTRA_PAYMENT', 'WHATSAPP_TEST_RECIPIENTS', 'FRONTEND_URL'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const restore = () => ENV.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
beforeEach(() => {
  ENV.forEach((k) => delete process.env[k]);
  Object.assign(process.env, { REDIS_URL: 'redis://localhost:6379', FRONTEND_URL: 'https://autobacsindia.com' });
  enqueued.length = 0; sent.length = 0; reply = { success: true };
  for (const m of ['log', 'warn', 'error']) jest.spyOn(console, m).mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all([Order, User, NotificationLog, OrderExtraCharge].map((M) => M.deleteMany({})));
  jest.restoreAllMocks();
});
afterAll(restore);

const plain = (over = {}, parcels = [{}]) => ({
  _id: '65bbbbbbbbbbbbbbbbbbbbbb', status: 'shipped', paymentStatus: 'paid', createdAt: ist('2027-01-02T10:00:00'),
  shipments: parcels.map((p, i) => ({ _id: `65aaaaaaaaaaaaaaaaaaaaa${i}`, status: 'shipped', shippedAt: SHIPPED, ...p })), ...over,
});
const due = (o, at, c = cfg) => noExtraPaymentDue(o, ist(at), c);

let n = 0;
async function makeOrder({ email, createdAt = ist('2027-01-02T10:00:00'), ...rest } = {}, parcels = [{}]) {
  n += 1;
  const itemId = new mongoose.Types.ObjectId();
  const user = await User.create({ name: 'Asha', email: email || `asha${n}@example.test`, passwordHash: 'x' });
  const order = await Order.create({
    user: user._id, items: [{ _id: itemId, product: new mongoose.Types.ObjectId(), name: 'Seat cover', price: 5000, quantity: 5 }],
    shippingAddress: { fullName: 'Asha K', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 5000, totalAmount: 5000, status: 'shipped', paymentStatus: 'paid',
    shipments: parcels.map((p, i) => ({ sequence: i + 1, status: 'shipped', shippedAt: SHIPPED, lines: [{ itemId, quantity: 1 }], ...p })),
    ...rest,
  });
  await Order.collection.updateOne({ _id: order._id }, { $set: { createdAt } });
  return String(order._id);
}
const read = (id) => Order.findById(id).lean();
const extra = (order, status) => OrderExtraCharge.create({
  order, sequence: 1, clientKey: `k${n}`, amount: 500, reason: 'Fitting kit', customerConfirmed: true, status, requestedBy: new mongoose.Types.ObjectId(),
});
const email = (id, at = TUE, c = cfg) => svc.emailNoExtraPayment(id, { now: at, cfg: c });

describe('the switch', () => {
  it.each([undefined, '', 'off', 'on', 'true', '2027-02-30'])('%p is off', (v) => {
    expect(loadCustomerProgressConfig({ CUSTOMER_NO_EXTRA_PAYMENT: v }).noExtraPaymentFrom).toBeNull();
  });
  it('a date starts at midnight in India; stopping all progress messages stops it too', () => {
    expect(cfg.noExtraPaymentFrom).toEqual(ist('2027-01-04T00:00:00'));
    expect(loadCustomerProgressConfig({ CUSTOMER_NO_EXTRA_PAYMENT: '2027-01-04', CUSTOMER_PROGRESS_UPDATES: 'off' }).noExtraPaymentFrom).toBeNull();
  });
});

describe('timing', () => {
  it('no date: from the day after dispatch', () => {
    expect(due(plain(), '2027-01-04T17:59:00')).toBe(false);
    expect(due(plain(), '2027-01-05T10:00:00')).toBe(true);
  });
  it('a delivery date: from the last working day before it, for the team date and the customer date', () => {
    for (const p of [{ eta: { day: '2027-01-08' } }, { estimatedDelivery: ist('2027-01-08T12:00:00') }]) {
      expect(due(plain({}, [p]), '2027-01-06T17:00:00')).toBe(false);
      expect(due(plain({}, [p]), '2027-01-07T10:00:00')).toBe(true);
    }
  });
  it('skips Sunday and holidays when counting back', () => {
    expect(workingDayBefore('2027-01-11', cfg.office)).toBe('2027-01-09'); // Mon → Sat
    expect(workingDayBefore('2027-01-15', cfg.office)).toBe('2027-01-13'); // the 14th is a holiday
  });
  it('out for delivery: at once, whatever the date says, from staff or the courier', () => {
    const eta = { eta: { day: '2027-01-20' } };
    expect(due(plain({}, [{ ...eta, ...ofd }]), '2027-01-04T17:00:00')).toBe(true);
    expect(due(plain({}, [{ ...eta, courierSync: { lastStatus: 'out_for_delivery' } }]), '2027-01-04T17:00:00')).toBe(true);
  });
  it('an order shipped without parcels works too', () => {
    expect(due(plain({ fulfillmentMetrics: { shippedAt: SHIPPED } }, []), '2027-01-05T10:00:00')).toBe(true);
  });
});

describe('who gets nothing', () => {
  it.each([
    ['cancelled', { status: 'cancelled' }],
    ['returned', { status: 'returned' }],
    ['delivered', { status: 'delivered' }],
    ['refunded', { paymentStatus: 'refunded' }],
    ['full refund under way', { refundDetails: { status: 'processing' } }],
    ['return asked for', { returnRequest: { requestedAt: TUE, status: 'requested' } }],
    ['placed while emails said "pay the courier"', { createdAt: ist('2026-12-11T23:59:00') }],
  ])('%s', (_, over) => expect(due(plain(over), '2027-01-05T12:00:00')).toBe(false));

  it.each([
    ['on the road before the start day', { shippedAt: ist('2027-01-03T23:59:00'), ...ofd }],
    ['delivered parcel', { status: 'delivered' }],
    ['lost parcel', { status: 'lost' }],
    ['still packed', { status: 'packed', shippedAt: undefined }],
    ['courier gave up', { courierSync: { lastStatus: 'failed' } }],
  ])('%s', (_, p) => expect(due(plain({}, [p]), '2027-01-05T12:00:00')).toBe(false));

  it('switched off', () => expect(due(plain({}, [ofd]), '2027-01-05T12:00:00', OFF)).toBe(false));
});

describe('the email goes once', () => {
  it('sends, records it, and a retry sends nothing', async () => {
    const id = await makeOrder();
    expect(await email(id)).toEqual({ status: 'sent' });
    expect(await email(id)).toEqual({ status: 'skipped' });
    expect(sent).toHaveLength(1);
    expect(await read(id)).toMatchObject({ notifiedStatuses: [KEY], noExtraPaymentAt: TUE });
  });
  it('five workers at once send one', async () => {
    const id = await makeOrder();
    await Promise.all(Array.from({ length: 5 }, () => email(id)));
    expect(sent).toHaveLength(1);
  });
  it('split order: one email, not one per parcel, even when the second leaves later', async () => {
    const id = await makeOrder({ status: 'processing' }, [{}, { status: 'packed', shippedAt: undefined }]);
    expect(await email(id)).toEqual({ status: 'sent' });
    await Order.updateOne({ _id: id }, { $set: { status: 'shipped', 'shipments.1.status': 'shipped', 'shipments.1.shippedAt': ist('2027-01-08T12:00:00') } });
    expect(await email(id, ist('2027-01-11T12:00:00'))).toEqual({ status: 'skipped' });
    expect(sent).toHaveLength(1);
  });
  it('a provider failure gives the claim back and throws, so the retry sends', async () => {
    const id = await makeOrder();
    reply = { success: false, error: 'ZeptoMail 503' };
    await expect(email(id)).rejects.toThrow(/ZeptoMail 503/);
    const o = await read(id);
    expect(o.notifiedStatuses).toEqual([]);
    expect(o.noExtraPaymentAt).toBeUndefined();
    reply = { success: true };
    expect(await email(id)).toEqual({ status: 'sent' });
  });
  it('an address that can never work is not tried again', async () => {
    const id = await makeOrder();
    reply = { success: false, retryable: false };
    expect(await email(id)).toEqual({ status: 'not-sent' });
    expect(await email(id)).toEqual({ status: 'skipped' });
  });
  it('re-checked at send time: cancelled, off, opted out, no mailbox', async () => {
    expect(await email(await makeOrder({ status: 'cancelled' }))).toEqual({ status: 'stale' });
    expect(await email(await makeOrder(), TUE, OFF)).toEqual({ status: 'off' });
    expect(await email(await makeOrder({ emailUpdatesOptIn: false }))).toEqual({ status: 'opted-out' });
    expect(await email(await makeOrder({ email: 'm9876543210@phone.autobacs.invalid' }))).toEqual({ status: 'no-recipient' });
    expect(sent).toEqual([]);
  });
});

describe('a customer who still owes us', () => {
  it.each([['paid', 'paid', null, false], ['ship before payment', 'pending', null, true],
    ['extra approved', 'paid', 'approved', true], ['extra with Accounts', 'paid', 'awaiting_accounts', true],
    ['extra paid', 'paid', 'paid', false], ['extra cancelled', 'paid', 'cancelled', false],
  ])('%s', async (_, paymentStatus, extraStatus, owes) => {
    const id = await makeOrder({ paymentStatus });
    if (extraStatus) await extra(id, extraStatus);
    await email(id);
    expect(sent[0].balanceDue).toBe(owes);
  });
});

describe('the wording', () => {
  const build = (balanceDue) => orderProgressEmail({
    order: { ...plain(), user: 'u1', items: [], shippingAddress: { fullName: 'Asha K' } }, kind: KEY, balanceDue, company: companyInfo,
  });
  it('is what the owner approved, with the phone number from the company settings', () => {
    const { subject, text, html } = build(false);
    expect(subject).toBe('Please do not pay the delivery agent for order AB-BBBBBBBB');
    for (const out of [text, html]) {
      expect(out).toContain('The shipping charges have already been paid by Autobacs India. Please do not pay anything extra to the delivery agent when your order arrives.');
      expect(out).toContain(`Tell us immediately: call or WhatsApp ${companyInfo.phone}.`);
      expect(out).toContain('this applies to every parcel');
      expect(out).not.toMatch(/balance|undefined|nothing is due/i);
    }
  });
  it('tells a customer who owes us to pay only us', () => {
    const { text, html } = build(true);
    for (const out of [text, html]) expect(out).toContain('The balance on your order is separate. Please pay it only to Autobacs India, using the payment details we sent you, and never to the delivery agent.');
  });
});

describe('the sweep', () => {
  const sweep = async (now, c = cfg) => {
    const noPay = []; const road = [];
    const res = await svc.runCustomerProgressSweep({
      now, cfg: c, enqueue: () => {}, enqueueRoad: (id) => road.push(String(id)),
      enqueueNoPay: (id, o) => noPay.push([String(id), o.email, o.whatsapp]),
    });
    return { noPay, road, res };
  };
  it('finds shipped and part-shipped orders; not old, delivered or already told', async () => {
    const a = await makeOrder();
    const b = await makeOrder({ status: 'processing', whatsappOptIn: true }, [{}, { status: 'packed', shippedAt: undefined }]);
    await makeOrder({ status: 'delivered' }, [{ status: 'delivered' }]);
    await makeOrder({}, [{ shippedAt: ist('2027-01-02T12:00:00') }]);
    await makeOrder({ notifiedStatuses: [KEY], whatsappOptIn: true });
    const { noPay } = await sweep(TUE);
    expect(noPay.sort()).toEqual([[a, true, false], [b, true, true]].sort());
  });
  it('reads far-off delivery dates beyond the "on the road" age limit', async () => {
    const id = await makeOrder({}, [{ eta: { day: '2027-01-29' } }]);
    expect((await sweep(ist('2027-01-28T10:15:00'))).noPay).toEqual([[id, true, false]]);
  });
  it('works with "on the road" switched off, and reads nothing when both are off', async () => {
    const id = await makeOrder();
    expect((await sweep(TUE, { ...cfg, roadEnabled: false })).noPay).toEqual([[id, true, false]]);
    expect((await sweep(TUE, { ...OFF, roadEnabled: false })).res).toEqual({ scanned: 0, queued: 0 });
  });
  it('never with an "on the road" email the same day, whose clock starts again from it', async () => {
    const id = await makeOrder({}, [{ eta: { day: '2027-01-08' } }]);
    const THU = ist('2027-01-07T16:30:00');
    expect(dueRoadUpdate(await read(id), THU, cfg)).not.toBeNull();
    expect(await sweep(THU)).toMatchObject({ noPay: [[id, true, false]], road: [] });
    await email(id, THU);
    expect(await sweep(ist('2027-01-07T17:00:00'))).toMatchObject({ noPay: [], road: [] });
    const o = { ...(await read(id)) };
    o.shipments[0].eta = undefined;
    expect(dueRoadUpdate(o, ist('2027-01-08T12:00:00'), cfg)).toBeNull();
    expect(dueRoadUpdate(o, ist('2027-01-11T12:00:00'), cfg)).not.toBeNull();
  });
  it('WhatsApp-only customers are queued for WhatsApp until it is sent', async () => {
    const id = await makeOrder({ emailUpdatesOptIn: false, whatsappOptIn: true });
    expect((await sweep(TUE)).noPay).toEqual([[id, false, true]]);
    await Order.updateOne({ _id: id }, { $set: { whatsappNotified: [KEY] } });
    expect((await sweep(TUE)).noPay).toEqual([]);
  });
});

describe('the queue', () => {
  const live = () => Object.assign(process.env, {
    CUSTOMER_NO_EXTRA_PAYMENT: '2027-01-04', WHATSAPP_MODE: 'live', WHATSAPP_PROVIDER: 'meta',
    WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_ACCESS_TOKEN: 't',
  });
  const id = '65cccccccccccccccccccccc';
  it('switched off: an "out for delivery" tap queues nothing', () => {
    svc.onOutForDelivery(id);
    expect(enqueued).toEqual([]);
  });
  it('the email is queued without WhatsApp until its template is named; no app push', () => {
    live();
    svc.onOutForDelivery(id);
    expect(enqueued.map((j) => [j.name, j.data])).toEqual([[svc.PROGRESS_EMAIL_JOB, { orderId: id, kind: KEY }]]);
    process.env.WHATSAPP_TEMPLATE_NO_EXTRA_PAYMENT = 'order_no_extra_payment';
    svc.onOutForDelivery(id);
    svc.onOutForDelivery(id);
    expect([...new Set(enqueued.map((j) => j.opts.jobId))]).toHaveLength(2); // repeats collapse on the job id
  });
  it('has a name in the message history', async () => {
    expect(NotificationLog.schema.path('event').enumValues).toContain(PROGRESS_EVENT[KEY]);
  });
});

describe('WhatsApp', () => {
  const HOUR = 60 * 60 * 1000;
  const send = jest.fn();
  beforeEach(() => {
    // stillRelevant reads the real clock and setting: start 3 days ago, shipped 2 days ago.
    const start = new Date(Math.max(Date.now() - 72 * HOUR, 0));
    Object.assign(process.env, {
      CUSTOMER_NO_EXTRA_PAYMENT: start.toISOString().slice(0, 10), WHATSAPP_MODE: 'live', WHATSAPP_PROVIDER: 'meta',
      WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_TEMPLATE_NO_EXTRA_PAYMENT: 'order_no_extra_payment',
    });
    send.mockReset().mockResolvedValue({ messageId: 'wamid.1' });
  });
  const recent = (over = {}) => makeOrder(
    { whatsappOptIn: true, createdAt: new Date(Math.max(Date.now() - 60 * HOUR, ist('2026-12-12T01:00:00').getTime())), ...over },
    [{ shippedAt: new Date(Date.now() - 48 * HOUR) }],
  );
  const wa = (id) => sendOrderWhatsApp(id, KEY, {}, { send });

  it('sends the approved variables once, also with several workers', async () => {
    const id = await recent();
    const res = await Promise.all([wa(id), wa(id), wa(id)]);
    expect(res.filter((r) => r.status === 'sent')).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ template: 'order_no_extra_payment', params: ['Asha K', `AB-${id.slice(-8).toUpperCase()}`, companyInfo.phone] });
  });
  it('not to a customer who owes us; staff see why', async () => {
    const pending = await recent({ paymentStatus: 'pending' });
    const withExtra = await recent();
    await extra(withExtra, 'approved');
    expect([(await wa(pending)).status, (await wa(withExtra)).status]).toEqual(['balance-due', 'balance-due']);
    expect(send).not.toHaveBeenCalled();
    expect((await NotificationLog.findOne({ orderId: pending }).lean()).errorMessage).toMatch(/still owes us money/);
  });
  it('nothing without consent, a template, the switch, or a parcel on the way', async () => {
    expect((await wa(await recent({ whatsappOptIn: undefined }))).status).toBe('no-consent');
    expect((await wa(await recent({ status: 'cancelled' }))).status).toBe('stale');
    const id = await recent();
    delete process.env.WHATSAPP_TEMPLATE_NO_EXTRA_PAYMENT;
    expect((await wa(id)).status).toBe('no-template');
    process.env.CUSTOMER_NO_EXTRA_PAYMENT = 'off';
    expect((await wa(id)).status).toBe('stale');
    expect(send).not.toHaveBeenCalled();
  });
});
