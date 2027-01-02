/**
 * The stop before dispatch, through every door a parcel can leave by: the team panel, the
 * admin's parcel, the status menu, the bulk bar, a packed box and "mark delivered". Which
 * orders it holds, who may let one go and why, and that nothing changes while it is off.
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

jest.unstable_mockModule('../services/storage/privateUploads.js', () => {
  const api = {
    resourceTypeFor: () => 'image', deletePrivateAsset: async () => {}, readPrivateAsset: async () => PNG,
    putPrivateAsset: async ({ folder, basename }) => ({ publicId: `${folder}/${basename}`, provider: 'r2', bytes: 1, resourceType: 'image', url: '' }),
  };
  return { ...api, default: api };
});

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: OrderLifeCycle } = await import('../models/OrderLifeCycle.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { istDay } = await import('../utils/parcelEta.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(64, 1)]);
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
    photo: (url, body = {}) => {
      const req = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(body)) req.field(k, String(v));
      return req.attach('photo', PNG, 'parcel.png');
    },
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

describe('Order life cycle: no dispatch before the customer call', () => {
  let gtm; let ops; let proc; let head; let admin; let order; let web;
  const HELD = expect.stringContaining('GTM has not called this customer yet');

  beforeAll(() => dbHandler.connect());
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await settle(); await dbHandler.clearDatabase(); });
  beforeEach(async () => {
    await switchOn();
    customer = await User.create({ name: 'Made Up Customer', email: `ldc${++n}@autobacs.test`, role: 'customer', phone: '9000000001', passwordHash: hash });
    [gtm, ops, proc, head, admin] = await Promise.all([
      team('sales', { gtmRole: 'lead' }), team('operations'), team('procurement'), team('procurement', { isHead: true }), make('admin'),
    ]);
    [order, web] = await Promise.all([sale(gtm), makeOrder()]);
  });

  const call = (who, o = order, extra = {}) => who.send('put', at(o, '/call'), {
    rev: 0, requestId: `req-${++n}-abcdef`, needs: 'Before a trip', fitting: false, handoverDate: day(5), ...extra,
  });
  const release = (who, o = order, extra = {}) => who.send('post', at(o, '/release'), { rev: 0, requestId: `req-${++n}-abcdef`, reason: 'Customer is at the counter', ...extra });
  const teamShip = (o = order) => proc.photo(`/staff/work/orders/${o._id}/ship`, { courierName: 'Made Up Courier', trackingNumber: 'T1' });
  const parcel = (o = order, extra = {}) => admin.send('post', `/orders/${o._id}/shipments`, { carrierCode: 'OTHER', carrierName: 'Made Up Courier', trackingNumber: 'T1', ...extra });
  const parcels = async (o = order) => (await Order.findById(o._id).lean()).shipments.map((s) => s.status);
  const read = async (who, o = order) => (await who.get(at(o))).body.lifeCycle;

  it('holds our own sale at the team panel and the admin parcel, and lets it go once GTM has called', async () => {
    const refused = [await teamShip(), await parcel()];
    expect(refused.map((r) => [r.status, r.body.message])).toEqual([[409, HELD], [400, HELD]]);
    expect(await parcels()).toEqual([]);
    expect((await read(proc)).held).toEqual(HELD);
    await call(gtm);
    expect((await read(proc)).held).toBe('');
    expect((await teamShip()).status).toBe(200);
    expect(await parcels()).toEqual(['shipped']);
  });

  it('a website order is never held, unless it is marked for fitting', async () => {
    const fitted = await makeOrder();
    await ops.send('post', `/staff/order-installers/${fitted._id}`, {});
    expect((await parcel(web)).status).toBe(201);
    expect((await parcel(fitted)).body.message).toEqual(HELD);
    await call(gtm, fitted, { fitting: true });
    expect((await parcel(fitted)).status).toBe(201);
  });

  it('a website order whose seller only gets the credit is still a website order', async () => {
    const credited = await makeOrder({ salesUser: gtm.user._id });
    expect((await parcel(credited)).status).toBe(201);
  });

  it('packing may go on, but the packed box waits at every way out', async () => {
    expect((await parcel(order, { dispatch: false })).status).toBe(201);
    const box = (await Order.findById(order._id).lean()).shipments[0]._id;
    expect((await admin.send('patch', `/orders/${order._id}/shipments/${box}/dispatch`)).body.message).toEqual(HELD);
    for (const status of ['shipped', 'delivered']) {
      const res = await admin.send('post', '/orders/bulk/status', { orderIds: [String(order._id)], status });
      expect(JSON.stringify(res.body)).toContain('GTM has not called this customer yet');
    }
    expect((await admin.send('put', `/orders/${order._id}/status`, { status: 'delivered' })).body.message).toEqual(HELD);
    expect(await parcels()).toEqual(['packed']);
    expect((await Order.findById(order._id).lean()).status).toBe('processing');
    await call(gtm);
    expect((await admin.send('patch', `/orders/${order._id}/shipments/${box}/dispatch`)).status).toBe(200);
    expect(await parcels()).toEqual(['shipped']);
  });

  it('a head or an admin lets it go with a reason everyone can read; nobody else can', async () => {
    for (const who of [gtm, ops, proc]) expect((await release(who)).status).toBe(403);
    expect((await release(head, order, { reason: ' ' })).status).toBe(400);
    expect((await release(head)).status).toBe(200);
    expect(await read(ops)).toMatchObject({ held: '', release: { by: head.user.name, reason: 'Customer is at the counter' }, waiting: [{ key: 'call' }] });
    expect((await teamShip()).status).toBe(200);
    // The call can still be written down afterwards.
    expect((await call(gtm, order, { rev: 1 })).status).toBe(200);
    expect((await read(ops)).release.reason).toBe('Customer is at the counter');
  });

  it('the same permission twice is one, and there is nothing to allow on an order that is not held', async () => {
    const form = { rev: 0, requestId: 'req-same-abcdef', reason: 'Urgent' };
    const answers = await Promise.all([1, 2].map(() => admin.send('post', at(order, '/release'), form)));
    expect(answers.map((a) => a.status)).toEqual([200, 200]);
    expect((await OrderLifeCycle.findById(order._id).lean()).history).toHaveLength(1);
    expect((await release(admin, web)).status).toBe(409);
    expect((await release(admin, order, { rev: 1 })).status).toBe(409);
  });

  it('switched off, or placed before it was on: ships exactly as before', async () => {
    const old = await sale(gtm);
    await Order.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date(Date.now() - 3 * 3_600_000) } });
    expect((await parcel(old)).status).toBe(201);
    await switchOn(false);
    expect((await parcel()).status).toBe(201);
  });

  it('a ship-before-payment order is held too, and its payment is left alone', async () => {
    const later = await sale(gtm, { paymentStatus: 'pending', paidAt: undefined, payLater: { approvedAt: new Date(), approvedBy: admin.user._id, dueDate: new Date(Date.now() + 7 * 86_400_000) } });
    expect((await parcel(later)).body.message).toEqual(HELD);
    await call(gtm, later);
    expect((await parcel(later)).status).toBe(201);
    expect((await Order.findById(later._id).lean()).paymentStatus).toBe('pending');
  });
});
