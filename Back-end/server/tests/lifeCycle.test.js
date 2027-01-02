/**
 * The order life cycle over HTTP: real sign-in, CSRF and order rules. Who may record the
 * customer call, two people at once, the same form twice, the installer mark that follows
 * the answer, which orders are in it at all, and that the order itself is never written.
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
const { default: OrderLifeCycle } = await import('../models/OrderLifeCycle.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { loadHotSoupConfig } = await import('../config/hotSoup.js');
const { lifeCycleSource } = await import('../services/hotSoup/sources.js');
const { handoverDates } = await import('../services/lifeCycle/handoverDates.js');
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

describe('Order life cycle: the customer call', () => {
  let gtm; let other; let ops; let proc; let acc; let admin; let order;

  beforeAll(() => dbHandler.connect());
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await settle(); await dbHandler.clearDatabase(); });
  beforeEach(async () => {
    await switchOn();
    customer = await User.create({ name: 'Made Up Customer', email: `lcc${++n}@autobacs.test`, role: 'customer', phone: '9000000001', passwordHash: hash });
    [gtm, other, ops, proc, acc, admin] = await Promise.all([
      team('sales', { gtmRole: 'lead' }), team('sales', { gtmRole: 'executive' }), team('operations'), team('procurement'), team('accounts'), make('admin'),
    ]);
    order = await sale(gtm);
  });

  const body = (extra = {}) => ({ rev: 0, requestId: `req-${++n}-abcdef`, needs: 'Needs it before a trip', fitting: false, handoverDate: day(5), ...extra });
  const call = (who, extra = {}, o = order) => who.send('put', at(o, '/call'), body(extra));
  const read = async (o = order, who = admin) => (await who.get(at(o))).body.lifeCycle;

  it('records the call, shows it to every team, and never writes the order', async () => {
    const before = await Order.findById(order._id).lean();
    const res = await call(gtm);
    expect(res.status).toBe(200);
    expect(res.body.lifeCycle).toMatchObject({ rev: 1, call: { needs: 'Needs it before a trip', fitting: false, handoverDate: day(5), by: gtm.user.name }, waiting: [] });
    for (const who of [gtm, ops, proc, acc, admin]) expect((await read(order, who)).call.handoverDate).toBe(day(5));
    expect(await Order.findById(order._id).lean()).toEqual(before);
    expect(await OrderInstallerRequest.countDocuments()).toBe(0);
  });

  it('any GTM member covers, on a website order too; other teams may not', async () => {
    const web = await makeOrder();
    expect((await call(other)).status).toBe(200);
    expect((await call(other, {}, web)).status).toBe(200);
    for (const who of [ops, proc, acc]) expect((await call(who, { rev: 1 })).status).toBe(403);
    expect((await call(admin, { rev: 1 })).status).toBe(200);
  });

  it('a customer, and an order that is not there, are refused', async () => {
    const shopper = await make('customer');
    expect((await shopper.get(at(order))).status).toBe(403);
    expect((await gtm.get(`/staff/life-cycle/${new mongoose.Types.ObjectId()}`)).status).toBe(404);
    expect((await gtm.get('/staff/life-cycle/nonsense')).status).toBe(404);
  });

  it.each([
    ['no needs', { needs: '  ' }], ['too long', { needs: 'x'.repeat(501) }], ['no answer on fitting', { fitting: undefined }],
    ['fitting as text', { fitting: 'yes' }], ['no date', { handoverDate: '' }], ['not a date', { handoverDate: '2027-02-31' }],
    ['a past day', { handoverDate: day(-1) }], ['no request id', { requestId: '' }],
  ])('refuses %s and saves nothing', async (_name, extra) => {
    expect((await call(gtm, extra)).status).toBe(400);
    expect(await OrderLifeCycle.countDocuments()).toBe(0);
  });

  it('the same form twice, even at once, is one call', async () => {
    const form = body({ fitting: true });
    const answers = await Promise.all([1, 2, 3].map(() => gtm.send('put', at(order, '/call'), form)));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect((await gtm.send('put', at(order, '/call'), form)).status).toBe(200);
    const saved = await OrderLifeCycle.findById(order._id).lean();
    expect([saved.rev, saved.history.length]).toEqual([1, 1]);
    expect((await OrderInstallerRequest.findById(order._id).lean()).history).toHaveLength(1);
  });

  it('two people at once: one is saved, the other is told', async () => {
    const answers = await Promise.all([call(gtm, { needs: 'One' }), call(other, { needs: 'Two' })]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect((await call(gtm, { rev: 7 })).status).toBe(409);
  });

  it('fitting: yes marks the order for an installer; changing to no takes the mark off', async () => {
    await call(gtm, { fitting: true });
    expect((await OrderInstallerRequest.findById(order._id).lean()).status).toBe('needed');
    await call(gtm, { rev: 1, fitting: false });
    expect((await OrderInstallerRequest.findById(order._id).lean()).status).toBe('removed');
    await call(gtm, { rev: 2, fitting: true });
    expect((await OrderInstallerRequest.findById(order._id).lean()).status).toBe('needed');
  });

  it('keeps an installer mark somebody already made, and Operations\' work cannot be undone from the call', async () => {
    await gtm.send('post', `/staff/order-installers/${order._id}`, { note: 'Customer asked in the shop' });
    await call(gtm, { fitting: true });
    expect(await OrderInstallerRequest.findById(order._id).lean()).toMatchObject({ status: 'needed', note: 'Customer asked in the shop', rev: 1 });
    await ops.send('put', `/staff/order-installers/${order._id}/details`, { rev: 1, status: 'found', name: 'Ravi', phone: '', note: '' });
    const res = await call(gtm, { rev: 1, fitting: false });
    expect([res.status, res.body.message]).toEqual([409, expect.stringContaining('Operations has already found an installer')]);
    expect((await read()).call.fitting).toBe(true);
  });

  it('a mark cut short is finished when the form is sent again', async () => {
    const form = body({ fitting: true });
    await gtm.send('put', at(order, '/call'), form);
    await OrderInstallerRequest.deleteMany({});
    await gtm.send('put', at(order, '/call'), form);
    expect((await OrderInstallerRequest.findById(order._id).lean()).status).toBe('needed');
  });

  it('a moved date keeps the old one in the history and tells Operations and Procurement once', async () => {
    await call(gtm);
    await settle();
    expect(await WorkspaceNotification.countDocuments()).toBe(0);
    await call(gtm, { rev: 1, handoverDate: day(8) });
    await settle();
    expect((await read()).history[0]).toMatchObject({ action: 'Changed the customer call', note: expect.stringContaining(`${day(5)} → ${day(8)}`) });
    const told = await WorkspaceNotification.find().lean();
    expect(told.map((x) => String(x.user)).sort()).toEqual([ops, proc].map((x) => String(x.user._id)).sort());
    expect(JSON.stringify(told)).not.toMatch(/Made Up|9000000001/);
  });

  it('a note can be corrected after the handover date has passed', async () => {
    await call(gtm);
    await OrderLifeCycle.updateOne({ _id: order._id }, { 'call.handoverDate': day(-3) });
    expect((await call(gtm, { rev: 1, handoverDate: day(-3), needs: 'Corrected' })).status).toBe(200);
    expect((await call(gtm, { rev: 2, handoverDate: day(-2) })).status).toBe(400);
  });

  it('orders placed before the switch, imported and cancelled orders are left alone', async () => {
    const [old, imported, cancelled] = await Promise.all([sale(gtm), makeOrder({ source: 'woocommerce' }), sale(gtm, { status: 'cancelled' })]);
    await Order.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date(Date.now() - 3 * 3_600_000) } });
    for (const o of [old, imported]) {
      expect(await read(o)).toBeNull();
      expect((await call(admin, {}, o)).status).toBe(409);
    }
    expect((await call(gtm, {}, cancelled)).status).toBe(409);
    const ids = (await gtm.get('/staff/life-cycle/calls')).body.calls.map((c) => c.id);
    expect(ids).toEqual([String(order._id)]);
  });

  it('switched off: nothing shows, nothing is asked and nothing is saved', async () => {
    await call(gtm);
    await switchOn(false);
    expect(await read()).toBeNull();
    expect((await call(gtm, { rev: 1 })).status).toBe(409);
    expect((await gtm.get('/staff/life-cycle/calls')).body).toMatchObject({ calls: [], nextCursor: null });
    expect((await handoverDates([order._id])).size).toBe(0);
    expect(await lifeCycleSource.page({ after: null, limit: 50, now: new Date(), cfg: loadHotSoupConfig({}) })).toEqual([]);
  });

  it('the list: GTM and the admin only, longest waiting first, paged, and it empties as calls are made', async () => {
    for (const who of [ops, proc, acc]) expect((await who.get('/staff/life-cycle/calls')).status).toBe(403);
    await Promise.all(Array.from({ length: 27 }, () => makeOrder()));
    const first = (await other.get('/staff/life-cycle/calls')).body;
    expect(first.calls).toHaveLength(25);
    expect(first.calls[0]).toMatchObject({ id: String(order._id), soldBy: gtm.user.name, customer: { phone: '9000000001' }, items: ['Roof rack × 1'] });
    const second = (await other.get(`/staff/life-cycle/calls?cursor=${first.nextCursor}`)).body;
    expect(second.calls).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.calls, ...second.calls].map((c) => c.id)).size).toBe(28);
    await call(gtm);
    expect((await gtm.get('/staff/life-cycle/calls')).body.calls.map((c) => c.id)).not.toContain(String(order._id));
  });

  it('reminders: the seller holds their own, a website order waits on GTM, unpaid ones wait on nobody', async () => {
    const web = await makeOrder();
    await sale(gtm, { status: 'awaiting_payment', paymentStatus: 'pending', paidAt: undefined, workflow: undefined });
    const cfg = loadHotSoupConfig({});
    const soup = async () => (await lifeCycleSource.page({ after: null, limit: 50, now: new Date(), cfg })).flatMap((o) => lifeCycleSource.steps(o, cfg, new Date()));
    const steps = await soup();
    expect(steps.map((s) => [String(s.itemId), s.stage, s.team, s.candidate?.user ?? null])).toEqual([
      [String(order._id), 'life_cycle.call', 'sales', String(gtm.user._id)], [String(web._id), 'life_cycle.call', 'sales', null],
    ]);
    await call(other, {}, web);
    expect((await soup()).map((s) => String(s.itemId))).toEqual([String(order._id)]);
  });

  it('the order lists of the teams carry the date', async () => {
    await call(gtm);
    const res = await proc.get('/staff/work?queue=procurement');
    const rows = res.body.orders ?? [];
    expect([res.status, rows.find((r) => r.id === String(order._id))?.handoverDate]).toEqual([200, day(5)]);
  });
});
