/**
 * After the handover: GTM asks the customer how it went. When it is due (the agreed day,
 * and the customer has it), who may write it, that a problem reaches Operations, and that
 * it is asked once.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const mockQueue = { add: jest.fn(() => Promise.resolve({})) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: jest.fn(), closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: OrderInstallerRequest } = await import('../models/OrderInstallerRequest.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { orderFeedbackSource } = await import('../services/hotSoup/sources.js');
const { loadHotSoupConfig } = await import('../config/hotSoup.js');
const { default: OrderLifeCycle } = await import('../models/OrderLifeCycle.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { istDay } = await import('../utils/parcelEta.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const hash = await bcrypt.hash(PW, 4);
const day = (plus) => istDay(Date.now() + plus * 86_400_000);

let n = 0;
const make = async (role, staff) => {
  n += 1;
  const email = `lc${n}@autobacs.test`;
  const user = await User.create({ name: `Person ${n}`, email, role, staff, phone: '9876543210', passwordHash: hash });
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
  return {
    user,
    get: (url) => agent.get(`${BASE}${url}`),
    send: (method, url, body = {}) => agent[method](`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
};
const team = (name, extra = {}) => make('staff', { team: name, isHead: false, active: true, ...extra });

let customer;
const makeOrder = (extra = {}, itemId = new mongoose.Types.ObjectId()) => Order.create({
  user: customer._id,
  items: [{ _id: itemId, product: new mongoose.Types.ObjectId(), name: 'Roof rack', quantity: 1, price: 5000 }],
  shippingAddress: { fullName: 'Made Up Customer', phone: '9000000001', addressLine1: '1 Test Road', city: 'Kochi', state: 'Kerala', postalCode: '682001', country: 'India' },
  subtotal: 5000, totalAmount: 5000, status: 'processing', paymentStatus: 'paid', paidAt: new Date(),
  workflow: { enteredAt: new Date(), open: true, lines: [{ itemId }] },
  ...extra,
});
const sale = (who, extra = {}) => makeOrder({ source: 'offline', salesUser: who.user._id, ...extra });
const at = (o, rest = '') => `/staff/life-cycle/${o._id}${rest}`;
/** The switch, turned on `minutesAgo`: only orders placed after that moment are in the life cycle. */
const switchOn = async (enabled = true, minutesAgo = 60) => {
  await FeatureFlag.findOneAndUpdate({ app: 'team-panel', key: 'life-cycle' }, { enabled }, { upsert: true });
  await FeatureFlag.collection.updateOne({ app: 'team-panel', key: 'life-cycle' }, { $set: { updatedAt: new Date(Date.now() - minutesAgo * 60_000) } });
  await cacheService.delete(featureCacheKey('team-panel'));
};
const settle = () => new Promise((r) => { setTimeout(r, 150); });

describe('Order life cycle: asking how it went', () => {
  let gtm; let other; let ops; let order;

  beforeAll(() => dbHandler.connect());
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await settle(); await dbHandler.clearDatabase(); });
  beforeEach(async () => {
    await switchOn();
    customer = await User.create({ name: 'Made Up Customer', email: `lfc${++n}@autobacs.test`, role: 'customer', phone: '9000000001', passwordHash: hash });
    [gtm, other, ops] = await Promise.all([team('sales', { gtmRole: 'lead' }), team('sales', { gtmRole: 'lead' }), team('operations')]);
    order = await sale(gtm);
  });

  const call = (o = order, extra = {}) => gtm.send('put', at(o, '/call'), { rev: 0, requestId: `req-${++n}-abcdef`, needs: 'Before a trip', fitting: false, handoverDate: day(0), ...extra });
  const say = (who, body = {}, o = order) => who.send('put', at(o, '/feedback'), { rev: 1, requestId: `req-${++n}-abcdef`, result: 'good', note: '', ...body });
  const delivered = (o = order) => Order.collection.updateOne({ _id: o._id }, { $set: { status: 'delivered', fulfillmentMetrics: { deliveredAt: new Date() } } });
  const due = async () => (await gtm.get('/staff/life-cycle/feedback')).body.calls.map((c) => c.id);
  const soup = async () => {
    const [cfg, now] = [loadHotSoupConfig({}), new Date()];
    return (await orderFeedbackSource.page({ after: null, limit: 50, now, cfg })).flatMap((r) => orderFeedbackSource.steps(r, cfg, now));
  };

  it('is asked once the customer has it and the day has come, then never again', async () => {
    await call();
    expect([await due(), await soup()]).toEqual([[], []]);
    expect((await say(gtm)).body.message).toMatch(/does not have it yet/);
    await delivered();
    expect(await due()).toEqual([String(order._id)]);
    expect((await soup()).map((s) => [s.stage, s.team, s.candidate?.user])).toEqual([['order_feedback.feedback', 'sales', String(gtm.user._id)]]);
    expect((await say(ops)).status).toBe(403);
    const res = await say(other, { note: 'Very happy' }); // a colleague covers
    expect([res.status, res.body.lifeCycle.feedback, res.body.lifeCycle.waiting, res.body.lifeCycle.can.feedback])
      .toEqual([200, expect.objectContaining({ result: 'good', note: 'Very happy', by: other.user.name }), [], false]);
    expect([await due(), await soup()]).toEqual([[], []]);
    expect((await say(gtm, { rev: 2 })).status).toBe(409);
  });

  it('waits for the agreed day when it was delivered early', async () => {
    await call(order, { handoverDate: day(3) });
    await delivered();
    expect(await due()).toEqual([]);
  });

  it('with fitting, it waits for the vehicle to be back, not for the parcel', async () => {
    await call(order, { fitting: true });
    await delivered();
    expect(await due()).toEqual([]);
    await OrderInstallerRequest.updateOne({ _id: order._id }, { $set: { status: 'done', journey: { handover: { at: new Date(), by: ops.user._id, date: day(0) } } } });
    expect(await due()).toEqual([String(order._id)]);
    expect(await soup()).toHaveLength(1);
  });

  it('a problem needs words, and reaches Operations once', async () => {
    await call();
    await delivered();
    expect((await say(gtm, { result: 'problem' })).status).toBe(400);
    expect((await say(gtm, { result: 'great' })).status).toBe(400);
    const form = { rev: 1, requestId: 'req-same-abcdef', result: 'problem', note: 'A door light does not work' };
    const both = await Promise.all([1, 2].map(() => gtm.send('put', at(order, '/feedback'), form)));
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    await settle();
    const told = await WorkspaceNotification.find({ body: /reported a problem/ }).lean();
    expect(told.map((t) => String(t.user))).toEqual([String(ops.user._id)]);
    expect(told[0].body).not.toContain('door light');
  });

  it('a cancelled order, one nobody called, and a switched-off panel ask nothing', async () => {
    const quiet = await sale(gtm);
    await delivered(quiet);
    await call();
    await delivered();
    await Order.collection.updateOne({ _id: order._id }, { $set: { status: 'returned' } });
    expect([await due(), await soup()]).toEqual([[], []]);
    expect((await say(gtm)).status).toBe(409);
    await delivered();
    expect(await due()).toEqual([String(order._id)]);
    await switchOn(false);
    expect([await due(), await soup()]).toEqual([[], []]);
    expect(await OrderLifeCycle.countDocuments()).toBe(1);
  });

  it('an order from more than a year ago is no longer on the list', async () => {
    const idFrom = (days) => mongoose.Types.ObjectId.createFromTime(Math.floor(Date.now() / 1000) - days * 24 * 3600);
    const rec = (_id) => ({ _id, rev: 1, feedback: null, call: { handoverDate: day(-1), fitting: false } });
    const [recent, old] = [idFrom(360), idFrom(370)];
    await OrderLifeCycle.collection.insertMany([rec(recent), rec(old)]);
    const { default: repo } = await import('../repositories/orderLifeCycleRepository.js');
    expect((await repo.awaitingFeedback(day(0), null, 50)).map((r) => String(r._id))).toEqual([String(recent)]);
  });
});
