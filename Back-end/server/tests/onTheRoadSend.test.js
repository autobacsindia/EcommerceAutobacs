/**
 * "On the road" against a real (in-memory) database: the claim, the send and the sweep.
 * Nothing real is sent: the email provider is a fake and the queue is captured.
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
  enqueueNotification: () => {},
  closeQueues: () => Promise.resolve(),
}));

const sent = [];
let reply = { success: true };
jest.unstable_mockModule('../services/emailHandler.js', () => {
  const sendOrderProgress = async (args) => {
    if (reply.success) sent.push({ kind: args.kind, to: args.to, parcels: args.shipments.map((s) => String(s._id)), logKey: args.logKey });
    return reply;
  };
  return { default: new Proxy({ sendOrderProgress }, { get: (t, k) => (k in t ? t[k] : async () => ({ success: true })) }) };
});

const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const { default: orderRepository } = await import('../repositories/orderRepository.js');
const { emailOnTheRoad, emailOrderProgress, enqueueOnTheRoad, runCustomerProgressSweep, PROGRESS_EMAIL_JOB } = await import('../services/orderProgressService.js');
const { loadCustomerProgressConfig } = await import('../config/customerProgress.js');
const { PROGRESS_EVENT } = await import('../services/customerMessageLog.js');
const { MESSAGE_TYPE_LABELS } = await import('../services/customerMessageService.js');

const cfg = loadCustomerProgressConfig({});
const ist = (s) => new Date(`${s}+05:30`);
const SHIPPED = ist('2026-12-07T11:00:00');
const NOW = ist('2026-12-09T12:00:00');
const at = (now, over = {}) => ({ now, cfg, ...over });

let savedRedis;
beforeAll(() => { savedRedis = process.env.REDIS_URL; process.env.REDIS_URL = 'redis://localhost:6379'; });
afterAll(() => { if (savedRedis === undefined) delete process.env.REDIS_URL; else process.env.REDIS_URL = savedRedis; });
beforeEach(() => {
  enqueued.length = 0; sent.length = 0; reply = { success: true };
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await Order.deleteMany({});
  await User.deleteMany({});
  jest.restoreAllMocks();
});

let n = 0;
async function shippedOrder(over = {}, parcels = [{}]) {
  const itemId = new mongoose.Types.ObjectId();
  const email = over.email || `asha${++n}@example.test`;
  const user = await User.create({ name: 'Asha', email, passwordHash: 'x' });
  const { email: _drop, ...rest } = over;
  const order = await Order.create({
    user: user._id,
    items: [{ _id: itemId, product: new mongoose.Types.ObjectId(), name: 'Seat cover', price: 5000, quantity: 5 }],
    shippingAddress: { fullName: 'Asha K', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 5000, totalAmount: 5000, status: 'shipped', paymentStatus: 'paid',
    shipments: parcels.map((p, i) => ({
      sequence: i + 1, status: 'shipped', shippedAt: SHIPPED, lines: [{ itemId, quantity: 1 }],
      trackingNumber: `AWB${i}`, carrier: { name: 'Kallada Logistics' }, ...p,
    })),
    ...rest,
  });
  // createdAt is immutable to Mongoose; the fixture needs the past.
  await Order.collection.updateOne({ _id: order._id }, { $set: { createdAt: rest.createdAt || ist('2026-12-05T10:00:00') } });
  return String(order._id);
}
const read = (id) => Order.findById(id).lean();

describe('one email per parcel per occurrence', () => {
  it('sends, records the key and the time, and a retry sends nothing', async () => {
    const id = await shippedOrder();
    expect(await emailOnTheRoad(id, at(NOW))).toEqual({ status: 'sent' });
    expect(await emailOnTheRoad(id, at(NOW))).toEqual({ status: 'nothing' });
    expect(sent).toHaveLength(1);
    const o = await read(id);
    const parcel = String(o.shipments[0]._id);
    expect(o.notifiedStatuses).toEqual([`on_the_road:${parcel}:1`]);
    expect(o.roadUpdates).toEqual([{ parcel, n: 1, at: NOW }]);
  });

  it('five workers at once send one email', async () => {
    const id = await shippedOrder({}, [{}, {}]);
    await Promise.all(Array.from({ length: 5 }, () => emailOnTheRoad(id, at(NOW))));
    expect(sent).toHaveLength(1);
    expect(sent[0].parcels).toHaveLength(2);
    expect((await read(id)).roadUpdates).toHaveLength(2);
  });

  it('a stale claim loses even when its keys are different', async () => {
    const id = await shippedOrder({}, [{}, {}]);
    const [a, b] = (await read(id)).shipments.map((s) => String(s._id));
    const claim = (parcel) => orderRepository.claimRoadUpdate(id, { entries: [{ parcel, n: 1 }], keys: [`on_the_road:${parcel}:1`], at: NOW, seen: 0 });
    expect([await claim(a), await claim(b)]).toEqual([true, false]);
  });

  it('three in all over two weeks of quiet, one per 2 office days', async () => {
    const id = await shippedOrder();
    for (let d = 7; d <= 20; d += 1) {
      await emailOnTheRoad(id, at(ist(`2026-12-${String(d).padStart(2, '0')}T12:00:00`)));
    }
    expect((await read(id)).roadUpdates.map((r) => r.at)).toEqual(['09', '11', '14'].map((d) => ist(`2026-12-${d}T12:00:00`)));
  });

  it('a provider failure gives the claim back and throws, so the retry sends', async () => {
    const id = await shippedOrder();
    reply = { success: false, error: 'ZeptoMail 503' };
    await expect(emailOnTheRoad(id, at(NOW))).rejects.toThrow(/ZeptoMail 503/);
    expect(await read(id)).toMatchObject({ notifiedStatuses: [], roadUpdates: [] });
    reply = { success: true };
    expect(await emailOnTheRoad(id, at(NOW))).toEqual({ status: 'sent' });
  });

  it('a refusal that can never succeed is not tried again', async () => {
    const id = await shippedOrder();
    reply = { success: false, retryable: false, error: 'Invalid recipient' };
    expect(await emailOnTheRoad(id, at(NOW))).toEqual({ status: 'not-sent' });
    expect(await emailOnTheRoad(id, at(NOW))).toEqual({ status: 'nothing' });
  });
});

describe('re-checked at send time', () => {
  it.each([
    ['delivered', { 'shipments.0.status': 'delivered', status: 'delivered' }],
    ['cancelled', { status: 'cancelled' }],
    ['refunded', { paymentStatus: 'refunded' }],
    ['out for delivery', { 'shipments.0.trackingSteps': [{ status: 'out_for_delivery', at: NOW }] }],
    ['told it is late', { 'shipments.0.delayNotice': { key: 'late-2026-12-08' } }],
    ['date passed', { 'shipments.0.eta': { day: '2026-12-08' } }],
  ])('%s between queueing and sending → nothing', async (_, change) => {
    const id = await shippedOrder();
    const enqueueRoad = jest.fn();
    await runCustomerProgressSweep({ now: NOW, cfg, enqueueRoad });
    expect(enqueueRoad).toHaveBeenCalledTimes(1);
    await Order.updateOne({ _id: id }, { $set: change });
    expect(await emailOnTheRoad(id, at(NOW))).toEqual({ status: 'nothing' });
    expect(sent).toEqual([]);
  });

  it('outside office hours, switched off, or with no real mailbox → nothing', async () => {
    const id = await shippedOrder();
    expect(await emailOnTheRoad(id, at(ist('2026-12-09T18:30:00')))).toEqual({ status: 'closed' });
    expect(await emailOnTheRoad(id, at(ist('2026-12-13T12:00:00')))).toEqual({ status: 'closed' });
    expect(await emailOnTheRoad(id, { now: NOW, cfg: loadCustomerProgressConfig({ CUSTOMER_ON_THE_ROAD: 'off' }) })).toEqual({ status: 'off' });
    const phoneOnly = await shippedOrder({ email: 'm9876543210@phone.autobacs.invalid' });
    expect(await emailOnTheRoad(phoneOnly, at(NOW))).toEqual({ status: 'no-recipient' });
    expect(sent).toEqual([]);
    expect((await read(id)).notifiedStatuses).toEqual([]);
  });
});

describe('the sweep', () => {
  const sweep = async (now = NOW, over = {}) => {
    const ids = [];
    const res = await runCustomerProgressSweep({ now, cfg: { ...cfg, ...over }, enqueue: () => {}, enqueueRoad: (id) => ids.push(String(id)) });
    return { ids, res };
  };

  it('finds shipped, part-shipped and parcel-less orders across pages; skips the rest', async () => {
    const want = [
      await shippedOrder(),
      await shippedOrder({ createdAt: ist('2026-10-01T10:00:00') }), // slow supplier: placed long ago, shipped now
      await shippedOrder({ status: 'processing' }, [{}, { status: 'packed', shippedAt: undefined }]),
      await shippedOrder({ fulfillmentMetrics: { shippedAt: SHIPPED } }, []),
    ];
    await shippedOrder({ status: 'delivered' }, [{ status: 'delivered' }]);
    await shippedOrder({}, [{ shippedAt: ist('2026-11-10T11:00:00') }]); // old backlog
    const { ids } = await sweep(NOW, { pageSize: 1 });
    expect(ids.sort()).toEqual(want.sort());
  });

  it('switched off → no shipped order is even read', async () => {
    await shippedOrder();
    expect(await sweep(NOW, { roadEnabled: false })).toEqual({ ids: [], res: { scanned: 0, queued: 0 } });
  });

  it('is served by the existing { status, createdAt } index', async () => {
    await Order.syncIndexes();
    const spy = jest.spyOn(Order, 'find');
    await orderRepository.findRoadCandidatesPage({ since: SHIPPED, shippedSince: SHIPPED, after: { createdAt: NOW, id: new mongoose.Types.ObjectId() } });
    const query = spy.mock.calls[0][0];
    spy.mockRestore();
    const plan = JSON.stringify((await Order.find(query).sort({ createdAt: -1, _id: -1 }).limit(100).explain('queryPlanner')).queryPlanner.winningPlan);
    expect(plan).toMatch(/status_1_createdAt_-1/);
    expect(plan).not.toContain('COLLSCAN');
  });
});

describe('email only', () => {
  it('queues exactly one email job, one id per order per day, and no WhatsApp or app push', async () => {
    const id = await shippedOrder({ whatsappOptIn: true });
    await runCustomerProgressSweep({ now: NOW, cfg });
    await runCustomerProgressSweep({ now: new Date(NOW.getTime() + 15 * 60000), cfg });
    expect(enqueued.map((j) => [j.name, j.data])).toEqual(Array(2).fill([PROGRESS_EMAIL_JOB, { orderId: id, kind: 'on_the_road' }]));
    expect(new Set(enqueued.map((j) => j.opts.jobId)).size).toBe(1);
    expect(enqueueOnTheRoad(id, { now: ist('2026-12-10T12:00:00') })).not.toBe(enqueued[0].opts.jobId);
  });

  it('the worker entry point routes the job here', async () => {
    const spy = jest.spyOn(orderRepository, 'findById').mockResolvedValue(null);
    expect(['not-found', 'closed']).toContain((await emailOrderProgress(String(new mongoose.Types.ObjectId()), 'on_the_road')).status);
    spy.mockRestore();
  });

  it('is a known, labelled message in the staff log', () => {
    const event = PROGRESS_EVENT.on_the_road;
    expect(NotificationLog.schema.path('event').enumValues).toContain(event);
    expect(MESSAGE_TYPE_LABELS[event]).toBe('On the road');
  });
});
