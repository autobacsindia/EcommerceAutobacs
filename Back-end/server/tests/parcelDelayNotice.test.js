/**
 * "Your delivery is running late" (services/parcelDelayNoticeService.js), driven
 * through the REAL team-panel date change and morning job against an in-memory Mongo.
 *
 * What must hold:
 *   - a date moved LATER sends ONE message (email + WhatsApp + app) with the new date
 *   - the same job twice, or two workers at once, still send one
 *   - a date moved earlier, the first date ever set, or a move undone → nothing
 *   - delivered (or lost) → nothing
 *   - on a multi-parcel order only the delayed parcel is messaged about, by number
 *   - a date that passes while in transit → one "running late" (no date), not one a day
 *   - no customer was told a later date that is still ahead → no "late" for the team's
 *     own earlier date
 *   - at most one per parcel per day; the next goes the next morning
 *   - never a staff-only overdue reason or note
 *   - WhatsApp is a no-op until its template is named; email + app go regardless
 *   - a parcel in transit 2+ days with no date nudges #operations once a day
 *
 * The provider (emailHandler.sendEmail) is stubbed and the queue is captured:
 * nothing leaves the machine.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const enqueued = [];
const mockQueue = { add: (name, data, opts) => { enqueued.push({ name, data, opts }); return Promise.resolve({}); } };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue,
  getOrderQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue,
  getMediaQueue: () => mockQueue,
  variantJobId: () => 'x',
  enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {},
  closeQueues: () => Promise.resolve(),
}));
const storageMock = {
  resourceTypeFor: () => 'image',
  putPrivateAsset: async ({ buffer, folder, basename }) => ({ publicId: `${folder}/${basename}`, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' }),
  deletePrivateAsset: async () => true,
  readPrivateAsset: async () => Buffer.alloc(0),
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));

const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');
const { default: ChatMessage } = await import('../models/ChatMessage.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');
const { default: emailHandler } = await import('../services/emailHandler.js');
const wf = await import('../services/teamWorkflowService.js');
const { postEtaReminders } = await import('../services/parcelEtaReminders.js');
const {
  sendParcelDelayNotice, DELAY_JOB, SETTLE_MS, nextIstMorning,
} = await import('../services/parcelDelayNoticeService.js');
const { delayDecision, delayDayLabel, delayDateLine, firstEtaDay } = await import('../utils/parcelDelay.js');
const { buildTemplateParams, WHATSAPP_JOB } = await import('../services/whatsapp/orderWhatsAppService.js');
const { buildOrderPushMessage, ORDER_PUSH_JOB } = await import('../services/appPush/orderPush.js');
const { istDay, addDays } = await import('../utils/parcelEta.js');

/*
  Pin this file's clock to 12:00 IST on today's India date, still ticking.
  The service decides by India calendar day, and run() looks SETTLE_MS (2 min)
  ahead: on a real clock just before midnight IST that crosses into tomorrow,
  while the expectations say today() — the test failed in CI at 23:59:45 IST.
  Only Date is faked; timers stay real, so Mongo and the queue behave as usual.
*/
const IST_MS = 5.5 * 60 * 60 * 1000;
const middayIst = Date.parse(`${new Date(Date.now() + IST_MS).toISOString().slice(0, 10)}T06:30:00Z`);
jest.useFakeTimers({
  now: middayIst,
  advanceTimers: true,
  doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
    'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval',
    'setTimeout', 'clearTimeout'],
});
afterAll(() => jest.useRealTimers());

const ENV_KEYS = ['REDIS_URL', 'FRONTEND_URL', 'WHATSAPP_MODE', 'WHATSAPP_TEMPLATE_ORDER_DELAYED'];
const ORIGINAL = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
beforeAll(() => {
  process.env.REDIS_URL = 'redis://localhost:6379';
  process.env.FRONTEND_URL = 'https://shop.example.test';
  process.env.WHATSAPP_MODE = 'shadow';
  delete process.env.WHATSAPP_TEMPLATE_ORDER_DELAYED;
});
afterAll(() => {
  for (const [k, v] of Object.entries(ORIGINAL)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };

let sent;
let n = 0;
beforeEach(() => {
  enqueued.length = 0;
  sent = [];
  jest.spyOn(emailHandler, 'sendEmail').mockImplementation(async (msg) => { sent.push(msg); return { success: true }; });
});
afterEach(async () => {
  jest.restoreAllMocks();
  delete process.env.WHATSAPP_TEMPLATE_ORDER_DELAYED;
  await Order.deleteMany({});
  await ChatMessage.deleteMany({});
});

const procurement = () => User.create({
  name: `Proc ${++n}`, email: `delay-proc${n}@autobacs.test`, phone: '9000000001',
  passwordHash: 'x', role: 'staff', staff: { team: 'procurement', isHead: false, active: true },
});
const customer = (email = `delay-asha${++n}@example.test`) => User.create({ name: 'Asha', email, passwordHash: 'x', role: 'customer' });

async function paidOrder(user) {
  const order = await Order.create({
    user: user?._id || new mongoose.Types.ObjectId(),
    items: [
      { product: new mongoose.Types.ObjectId(), name: 'Seat cover', price: 5000, quantity: 1 },
      { product: new mongoose.Types.ObjectId(), name: 'Floor mat', price: 1000, quantity: 1 },
    ],
    shippingAddress: { fullName: 'Asha K', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 6000, totalAmount: 6000, status: 'awaiting_payment', paymentStatus: 'pending',
    whatsappOptIn: true,
  });
  const res = await orderStatusService.updateOrderStatus(String(order._id), 'processing', { isAdmin: true, reason: 'payment_verified', paymentVerification: { source: 'razorpay', reference: 'pay_test' } });
  if (!res?.success) throw new Error(res?.message);
  return Order.findById(order._id).lean();
}

/** A paid order dispatched from our own stock: one parcel, or one per item. */
async function shippedOrder({ parcels = 1, user } = {}) {
  const p = await procurement();
  user = user === undefined ? await customer() : user;
  const order = await paidOrder(user);
  const id = String(order._id);
  const [cover, mat] = order.items.map((i) => String(i._id));
  for (const i of [cover, mat]) await wf.setStock(p, id, i, { stock: 'own_stock' }, req);
  if (parcels === 1) {
    await wf.dispatchOwnStock(p, id, { courierName: 'Delhivery', trackingNumber: 'DL555' }, null, req);
  } else {
    await wf.dispatchOwnStock(p, id, { courierName: 'Delhivery', trackingNumber: 'DL555', itemIds: [cover] }, null, req);
    await wf.dispatchOwnStock(p, id, { courierName: 'Blue Dart', trackingNumber: 'BD9', itemIds: [mat] }, null, req);
  }
  const fresh = await Order.findById(id).lean();
  enqueued.length = 0;
  sent.length = 0;
  return { id, p, parcelIds: fresh.shipments.map((s) => String(s._id)) };
}

const today = () => istDay();
/** 09:00 IST on the day `k` days from today. */
const morningIn = (k) => Date.parse(`${addDays(today(), k)}T03:30:00Z`);
const setEta = (actor, id, sid, date, previousDate) => wf.setParcelEta(actor, id, sid, { date, previousDate }, req);
const delayJobs = () => enqueued.filter((j) => j.name === DELAY_JOB);
const jobsNamed = (name) => enqueued.filter((j) => j.name === name);
const parcelOf = async (id, sid) => (await Order.findById(id).lean()).shipments.find((s) => String(s._id) === sid);
const run = (id, sid, at = Date.now() + SETTLE_MS) => sendParcelDelayNotice(id, sid, { now: at });
const refOf = (id) => `AB-${id.slice(-8).toUpperCase()}`;

describe('a date moved later', () => {
  it('sends ONE email with the order id, the new date, an apology and how to reach us — plus the app notification', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    const first = addDays(today(), 3);
    const later = addDays(today(), 7);
    await setEta(p, id, sid, first);
    expect(delayJobs()).toHaveLength(0); // the first date is not a delay

    await setEta(p, id, sid, later, first);
    expect(delayJobs()).toEqual([{ name: DELAY_JOB, data: { orderId: id, shipmentId: sid }, opts: expect.objectContaining({ delay: SETTLE_MS }) }]);

    expect(await run(id, sid)).toEqual({ status: 'sent', key: `date-${later}` });
    expect(sent).toHaveLength(1);
    const [mail] = sent;
    expect(mail.subject).toBe(`Your order ${refOf(id)} is running late`);
    expect(mail.text).toContain(`Order: ${refOf(id)}`);
    expect(mail.text).toContain(`New expected delivery date: ${delayDayLabel(later)}`);
    expect(mail.text).toMatch(/sorry/i);
    expect(mail.text).toMatch(/following it up with the courier/);
    expect(mail.text).toMatch(/^Hi Asha,/);
    expect(mail.html).toContain('#0A5C33');
    expect(mail.html).not.toContain('background:#111');
    expect(mail.text).toContain('support@autobacsindia.com');
    expect(mail.text).toContain('https://shop.example.test/contact');
    expect(mail.html).toContain(delayDayLabel(later));

    // App notification queued with the decision as its once-only key.
    expect(jobsNamed(ORDER_PUSH_JOB)).toEqual([expect.objectContaining({
      data: { orderId: id, status: 'delayed', shipmentId: sid, occurrence: `date-${later}` },
    })]);
    // WhatsApp: no template named yet → nothing queued (safe no-op).
    expect(jobsNamed(WHATSAPP_JOB)).toHaveLength(0);

    expect((await parcelOf(id, sid)).delayNotice).toMatchObject({ key: `date-${later}`, day: later, kind: 'date', sentDay: today() });
    expect((await parcelOf(id, sid)).delayNotice.claimKey).toBeUndefined();
  });

  it('the same job twice, or two workers at once → one message', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    await setEta(p, id, sid, addDays(today(), 2));
    await setEta(p, id, sid, addDays(today(), 5), addDays(today(), 2));
    const results = await Promise.all([run(id, sid), run(id, sid)]);
    expect(results.map((r) => r.status).sort()).toEqual(['busy', 'sent']);
    expect(await run(id, sid)).toEqual({ status: 'nothing' });
    expect(sent).toHaveLength(1);
  });

  it('a date moved earlier → nothing', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    await setEta(p, id, sid, addDays(today(), 6));
    await setEta(p, id, sid, addDays(today(), 3), addDays(today(), 6));
    expect(delayJobs()).toHaveLength(0);
    expect(await run(id, sid)).toEqual({ status: 'nothing' });
    expect(sent).toHaveLength(0);
  });

  it('moved later and back before the job runs → nothing', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    await setEta(p, id, sid, addDays(today(), 3));
    await setEta(p, id, sid, addDays(today(), 8), addDays(today(), 3));
    await setEta(p, id, sid, addDays(today(), 3), addDays(today(), 8));
    expect(await run(id, sid)).toEqual({ status: 'nothing' });
    expect(sent).toHaveLength(0);
  });

  it('a move that stays within the date already told → nothing; past it → one more', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    const d = (k) => addDays(today(), k);
    await setEta(p, id, sid, d(2));
    await setEta(p, id, sid, d(8), d(2));
    await run(id, sid);
    await setEta(p, id, sid, d(4), d(8)); // earlier: nothing
    await setEta(p, id, sid, d(7), d(4)); // later than 4 but not than the 8 told
    expect(await run(id, sid, morningIn(1))).toEqual({ status: 'nothing' });
    await setEta(p, id, sid, d(10), d(7));
    expect(await run(id, sid, morningIn(1))).toEqual({ status: 'sent', key: `date-${d(10)}` });
    expect(sent).toHaveLength(2);
  });

  it('a delivered parcel → nothing', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    await setEta(p, id, sid, addDays(today(), 2));
    await setEta(p, id, sid, addDays(today(), 5), addDays(today(), 2));
    await Order.updateOne({ _id: id, 'shipments._id': sid }, { $set: { 'shipments.$.status': 'delivered' } });
    expect(await run(id, sid)).toEqual({ status: 'not-in-transit' });
    expect(sent).toHaveLength(0);
    expect(jobsNamed(ORDER_PUSH_JOB)).toHaveLength(0);
  });

  it('multi-parcel: only the delayed parcel, named by number', async () => {
    const { id, p, parcelIds: [one, two] } = await shippedOrder({ parcels: 2 });
    for (const sid of [one, two]) await setEta(p, id, sid, addDays(today(), 2));
    await setEta(p, id, two, addDays(today(), 6), addDays(today(), 2));
    expect(delayJobs().map((j) => j.data.shipmentId)).toEqual([two]);

    expect(await run(id, one)).toEqual({ status: 'nothing' });
    expect(await run(id, two)).toMatchObject({ status: 'sent' });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('This is about parcel 2 of 2.');
    expect((await parcelOf(id, one)).delayNotice?.key).toBeUndefined();
    expect((await parcelOf(id, two)).delayNotice.key).toBe(`date-${addDays(today(), 6)}`);
  });

  it('no customer email → WhatsApp / app only, still recorded once', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder({ user: null });
    await setEta(p, id, sid, addDays(today(), 2));
    await setEta(p, id, sid, addDays(today(), 5), addDays(today(), 2));
    expect(await run(id, sid)).toMatchObject({ status: 'sent' });
    expect(sent).toHaveLength(0);
    expect(await run(id, sid)).toEqual({ status: 'nothing' });
  });

  it('a transient email failure is retried, and sends once', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    await setEta(p, id, sid, addDays(today(), 2));
    await setEta(p, id, sid, addDays(today(), 5), addDays(today(), 2));
    emailHandler.sendEmail.mockImplementationOnce(async () => ({ success: false, error: 'provider down' }));
    await expect(run(id, sid)).rejects.toThrow(/provider down/);
    expect((await parcelOf(id, sid)).delayNotice?.claimKey).toBeUndefined();
    expect(await run(id, sid)).toMatchObject({ status: 'sent' });
    expect(await run(id, sid)).toEqual({ status: 'nothing' });
    // The app notification job is deterministic: the retry re-adds the SAME job id.
    const ids = new Set(jobsNamed(ORDER_PUSH_JOB).map((j) => j.opts.jobId));
    expect(ids.size).toBe(1);
  });
});

describe('a date that passes while in transit (morning job)', () => {
  it('queues one check per overdue parcel per day; the customer hears "running late" ONCE', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    await setEta(p, id, sid, addDays(today(), 1));
    // Staff-only reason: must never reach the customer.
    await Order.updateOne({ _id: id, 'shipments._id': sid }, { $set: {
      'shipments.$.overdueReason': { code: 'supplier_delay', note: 'SECRET supplier issue', forDay: addDays(today(), 1) },
    } });

    await postEtaReminders(morningIn(1)); // due today, not overdue
    expect(delayJobs()).toHaveLength(0);

    await postEtaReminders(morningIn(2));
    expect(delayJobs()).toEqual([expect.objectContaining({
      data: { orderId: id, shipmentId: sid },
      opts: expect.objectContaining({ jobId: `delay-${id}-${sid}-${addDays(today(), 2)}` }),
    })]);
    expect(await run(id, sid, morningIn(2))).toEqual({ status: 'sent', key: `late-${addDays(today(), 1)}` });
    expect(sent[0].text).toContain("We're checking with the courier and will update you as soon as we have a new date.");
    expect(sent[0].text).not.toMatch(/SECRET|supplier/i);
    expect(sent[0].html).not.toMatch(/SECRET|supplier/i);

    for (const k of [3, 4]) {
      await postEtaReminders(morningIn(k));
      expect(await run(id, sid, morningIn(k))).toEqual({ status: 'nothing' });
    }
    expect(sent).toHaveLength(1);
  });

  it('then a new later date the same day waits for the next morning (one per day)', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    // Overdue in simulated time: date set for tomorrow, now is two mornings later.
    await setEta(p, id, sid, addDays(today(), 1));
    expect(await run(id, sid, morningIn(2))).toMatchObject({ status: 'sent' });
    await setEta(p, id, sid, addDays(today(), 6), addDays(today(), 1));
    enqueued.length = 0;
    const noon = morningIn(2) + 3 * 3600 * 1000;
    expect(await run(id, sid, noon)).toEqual({ status: 'rescheduled' });
    expect(delayJobs()).toEqual([expect.objectContaining({
      opts: expect.objectContaining({ delay: nextIstMorning(noon) - noon, jobId: `delay-${id}-${sid}-${addDays(today(), 3)}` }),
    })]);
    expect(await run(id, sid, morningIn(3))).toEqual({ status: 'sent', key: `date-${addDays(today(), 6)}` });
    expect(sent).toHaveLength(2);
  });

  it('the team’s own earlier date passing is not "late" while the date we told is still ahead', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    const d = (k) => addDays(today(), k);
    await setEta(p, id, sid, d(1));
    await setEta(p, id, sid, d(5), d(1));
    await run(id, sid); // told: d(5)
    await setEta(p, id, sid, d(2), d(5)); // team moves it earlier
    expect(await run(id, sid, morningIn(3))).toEqual({ status: 'nothing' });
    expect(await run(id, sid, morningIn(6))).toEqual({ status: 'sent', key: `late-${d(2)}` });
  });

  it('a delivered parcel is never "late"', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    await setEta(p, id, sid, addDays(today(), 1));
    await Order.updateOne({ _id: id, 'shipments._id': sid }, { $set: { 'shipments.$.status': 'delivered' } });
    await postEtaReminders(morningIn(3));
    expect(delayJobs()).toHaveLength(0);
    expect(await run(id, sid, morningIn(3))).toEqual({ status: 'not-in-transit' });
  });
});

describe('WhatsApp', () => {
  it('is queued once its template is named, with the order id, the date and the contact link', async () => {
    process.env.WHATSAPP_TEMPLATE_ORDER_DELAYED = 'order_delayed';
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    await setEta(p, id, sid, addDays(today(), 2));
    await setEta(p, id, sid, addDays(today(), 5), addDays(today(), 2));
    await run(id, sid);
    expect(jobsNamed(WHATSAPP_JOB)).toEqual([expect.objectContaining({
      data: { orderId: id, status: 'delayed', shipmentId: sid, occurrence: `date-${addDays(today(), 5)}` },
    })]);

    const order = await Order.findById(id).lean();
    const parcel = order.shipments[0];
    expect(buildTemplateParams(order, 'delayed', { shipment: parcel, stage: `date-${addDays(today(), 5)}` }))
      .toEqual(['Asha K', refOf(id), delayDayLabel(addDays(today(), 5)), 'https://shop.example.test/contact']);
    expect(buildTemplateParams(order, 'delayed', { shipment: parcel, stage: 'late-2026-12-20' }))
      .toEqual(['Asha K', refOf(id), 'to be confirmed — we will update you soon', 'https://shop.example.test/contact']);
    expect(buildTemplateParams(order, 'delayed', { shipment: parcel, stage: 'nonsense' })).toBeNull();
  });
});

describe('app notification text', () => {
  it('says the order id and the new date, or that a date will follow', () => {
    const order = { _id: new mongoose.Types.ObjectId() };
    const ref = refOf(String(order._id));
    expect(buildOrderPushMessage(order, 'delayed', { stage: 'date-2026-12-20' })).toMatchObject({
      title: 'Your delivery is running late',
      body: `Sorry — ${ref} is taking longer than expected. It's now expected by ${delayDayLabel('2026-12-20')}.`,
    });
    expect(buildOrderPushMessage(order, 'delayed', { stage: 'late-2026-12-20' }).body).toContain('new date soon');
    expect(buildOrderPushMessage(order, 'delayed', { stage: 'junk' })).toBeNull();
  });
});

describe('the rule (utils/parcelDelay.js)', () => {
  const parcel = (over = {}) => ({ status: 'shipped', eta: { day: '2026-12-20' }, etaHistory: [{ to: '2026-12-18' }, { from: '2026-12-18', to: '2026-12-20' }], ...over });

  it('later than the first date → new date; first date or earlier → nothing', () => {
    expect(delayDecision(parcel(), '2026-12-15')).toEqual({ kind: 'date', day: '2026-12-20', key: 'date-2026-12-20' });
    expect(delayDecision(parcel({ etaHistory: [{ to: '2026-12-20' }] }), '2026-12-15')).toBeNull();
    expect(delayDecision(parcel({ eta: { day: '2026-12-16' } }), '2026-12-15')).toBeNull();
  });

  it('already told → nothing; not in transit → nothing', () => {
    expect(delayDecision(parcel({ delayNotice: { key: 'date-2026-12-20', day: '2026-12-20', kind: 'date' } }), '2026-12-15')).toBeNull();
    for (const status of ['delivered', 'lost', 'packed']) expect(delayDecision(parcel({ status }), '2026-12-15')).toBeNull();
  });

  it('passed → late, once', () => {
    expect(delayDecision(parcel(), '2026-12-21')).toEqual({ kind: 'late', day: '2026-12-20', key: 'late-2026-12-20' });
    expect(delayDecision(parcel({ delayNotice: { key: 'late-2026-12-20', day: '2026-12-20', kind: 'late' } }), '2026-12-22')).toBeNull();
  });

  it('firstEtaDay reads the oldest kept change; the date line is day-first', () => {
    expect(firstEtaDay(parcel())).toBe('2026-12-18');
    expect(firstEtaDay({ eta: { day: '2026-12-19' } })).toBe('2026-12-19');
    expect(firstEtaDay({ etaHistory: [{ from: '2026-12-10', to: '2026-12-12' }] })).toBe('2026-12-10');
    expect(delayDateLine('date-2026-12-20')).toBe('Sun, 20 Dec 2026');
  });
});

describe('no expected date set (team nudge)', () => {
  it('2+ days after dispatch with no date → one #operations nudge a day; none once a date is set', async () => {
    const { id, p, parcelIds: [sid] } = await shippedOrder();
    const nudges = () => ChatMessage.find({ kind: 'system', clientId: /^nodate-/ }).lean();

    await postEtaReminders(morningIn(1));
    expect(await nudges()).toHaveLength(0);
    expect(await postEtaReminders(morningIn(2))).toMatchObject({ missing: 1, nudged: 1 });
    await postEtaReminders(morningIn(2) + 3600 * 1000); // a re-run the same day
    const [msg, ...rest] = await nudges();
    expect(rest).toHaveLength(0);
    expect(msg.text).toContain('No expected delivery date');
    expect(msg.text).toContain('dispatched 2 days ago');

    await setEta(p, id, sid, addDays(today(), 5));
    await postEtaReminders(morningIn(3));
    expect(await nudges()).toHaveLength(1);
  });
});
