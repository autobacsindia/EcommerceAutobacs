/**
 * Ships-from over HTTP: the supplier's saved city, and procurement confirming it on an
 * order (services/shipsFromService.js).
 *
 * What must hold:
 *   - switched off: nothing on the panel, and confirming is refused — so there is never a
 *     backlog of cities waiting to be announced when it is switched on;
 *   - picking a supplier changes nothing for the customer; only Confirm does;
 *   - only procurement and the admin; only a listed city; only while the item has not left;
 *   - a double click, or two people at once, land once;
 *   - `noticeRev` (what the messages are keyed on) moves only when what the customer reads
 *     changes: same city from another supplier is silent, another city is an update;
 *   - correcting a supplier's city later never changes an order.
 */

import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const stored = new Map();
const storageMock = {
  resourceTypeFor: (t) => (String(t).startsWith('image/') ? 'image' : 'raw'),
  putPrivateAsset: async ({ buffer, folder, basename }) => {
    const publicId = `${folder}/${basename}`;
    stored.set(publicId, buffer);
    return { publicId, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' };
  },
  deletePrivateAsset: async ({ publicId }) => { stored.delete(publicId); return true; },
  readPrivateAsset: async (ref) => stored.get(ref.publicId),
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';

const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    patch: (url, body = {}) => agent.patch(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    form: (url, fields = {}, files = []) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      for (const f of files) r = r.attach(f.field, f.buffer, { filename: f.name, contentType: f.type });
      return r;
    },
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s+/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, session: await signIn(email) };
};
const staff = (team, isHead = false) => ({ team, isHead, active: true });

async function paidOrder() {
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Jerry Can 20L', variantLabel: 'jerry can with locking mount', price: 4500, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 4500, totalAmount: 4500, status: 'awaiting_payment', paymentStatus: 'pending',
  });
  const res = await orderStatusService.updateOrderStatus(String(order._id), 'processing', { isAdmin: true, reason: 'payment_verified', paymentVerification: { source: 'razorpay', reference: 'pay_test' } });
  if (!res?.success) throw new Error(res?.message);
  return Order.findById(order._id).lean();
}

const { default: Supplier } = await import('../models/Supplier.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { nameKeyOf } = await import('../utils/supplierParts.js');

const flag = async (enabled) => {
  await FeatureFlag.updateOne({ app: 'storefront', key: 'ships-from' }, { $set: { enabled } }, { upsert: true });
  await cacheService.delete(featureCacheKey('storefront'));
};
const supplier = (name, shipsFromCity = '') => Supplier.create({ name, nameKey: nameKeyOf(name), shipsFromCity, payment: { method: 'none' } });

describe('ships from', () => {
  let proc;
  let sales;
  beforeAll(async () => { await dbHandler.connect(); });
  beforeEach(async () => {
    await flag(true);
    proc = (await makeUser('Proc', 'staff', staff('procurement'))).session;
    sales = (await makeUser('Sales', 'staff', staff('sales', true))).session;
    await supplier('Sharma Traders', 'Delhi');
    await supplier('Gupta Motors', 'Mumbai');
    await supplier('Verma Auto', 'Delhi');
  });
  afterEach(async () => { await dbHandler.clearDatabase(); await cacheService.delete(featureCacheKey('storefront')); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  const line = (o) => String(o.items[0]._id);
  const buyFrom = (o, supplierName) => proc.post(`/staff/work/orders/${o._id}/lines/${line(o)}/stock`, { stock: 'ordered', supplierName });
  const confirm = (o, places, rev = null, who = proc) => who.post(`/staff/work/orders/${o._id}/ships-from`, { rev, places: places.map((p) => ({ itemId: line(o), ...p })) });
  const stored = async (o) => (await Order.findById(o._id).lean()).workflow.shipsFrom;
  const DELHI = { supplierName: 'Sharma Traders', city: 'Delhi' };

  test('the supplier city: from the list, kept when a form does not send it, editable', async () => {
    const base = { name: 'Rao Parts', payment: { method: 'none' } };
    expect((await proc.post('/suppliers', { ...base, shipsFromCity: 'Rao Parts, Delhi' })).status).toBe(400);
    const made = await proc.post('/suppliers', { ...base, shipsFromCity: 'bangalore' });
    expect(made.body.supplier.shipsFromCity).toBe('Bengaluru');
    const agent = await Supplier.db.collection('suppliers').findOne({ name: 'Rao Parts' });
    expect(agent.shipsFromCity).toBe('Bengaluru');
    const list = await proc.get('/suppliers/ships-from-cities');
    expect(list.body.cities).toContain('Delhi');
  });

  test('switched off: no card, and confirming is refused', async () => {
    await flag(false);
    const o = await paidOrder();
    await buyFrom(o, 'Sharma Traders');
    expect((await proc.get(`/staff/work/orders/${o._id}`)).body.order.shipsFrom).toBeNull();
    expect((await confirm(o, [DELHI])).status).toBe(409);
    expect(await stored(o)).toBeUndefined();
  });

  test('picking a supplier only fills the city in; Confirm is what the customer sees', async () => {
    const o = await paidOrder();
    const picked = (await buyFrom(o, 'sharma traders')).body.order.shipsFrom;
    expect(picked.lines[0].places).toEqual([expect.objectContaining({ suggestedCity: 'Delhi', confirmedCity: '' })]);
    expect(picked.customer.confirmed).toBe(false);
    expect(await stored(o)).toBeUndefined();

    const res = await confirm(o, [DELHI]);
    expect(res.status).toBe(200);
    expect(res.body.order.shipsFrom.customer.from).toBe('Partner warehouse, Delhi');
    expect(res.body.order.history[0].label || res.body.order.history[0].action).toMatch(/ships.from/i);
    expect(await stored(o)).toMatchObject({ rev: 1, noticeRev: 1, noticePlaces: ['Partner warehouse, Delhi'], noticeIsUpdate: false });
  });

  test('double click and same answer again: recorded once', async () => {
    const o = await paidOrder();
    await buyFrom(o, 'Sharma Traders');
    const both = await Promise.all([confirm(o, [DELHI]), confirm(o, [DELHI])]);
    expect(both.some((r) => r.status === 200)).toBe(true);
    await confirm(o, [DELHI], 1);
    const doc = await Order.findById(o._id).lean();
    expect(doc.workflow.shipsFrom).toMatchObject({ rev: 1, noticeRev: 1 });
    expect(doc.workflow.history.filter((h) => h.action === 'ships_from_confirmed')).toHaveLength(1);
  });

  test('a stale screen is refused', async () => {
    const o = await paidOrder();
    await buyFrom(o, 'Sharma Traders');
    await confirm(o, [DELHI]);
    expect((await confirm(o, [{ ...DELHI, city: 'Pune' }], null)).status).toBe(409);
    // The supplier this screen shows is no longer the order's.
    expect((await confirm(o, [{ supplierName: 'Gupta Motors', city: 'Mumbai' }], 1)).status).toBe(409);
    expect((await stored(o)).rev).toBe(1);
  });

  test('supplier replaced: same city is silent, another city is an update', async () => {
    const o = await paidOrder();
    await buyFrom(o, 'Sharma Traders');
    await confirm(o, [DELHI]);
    const change = (supplierName) => proc.post(`/staff/work/orders/${o._id}/lines/${line(o)}/parts/main/change`, { supplierName, reasonCode: 'late' });

    const changed = await change('Verma Auto');
    expect(changed.status).toBe(200);
    // Not confirmed for the new supplier yet: the customer is not shown the old one's city.
    expect(changed.body.order.shipsFrom.customer.confirmed).toBe(false);
    await confirm(o, [{ supplierName: 'Verma Auto', city: 'Delhi' }], 1);
    expect(await stored(o)).toMatchObject({ rev: 2, noticeRev: 1 });

    const parts = changed.body.order.lines[0].supplierParts;
    const active = parts.find((p) => p.status === 'active');
    await proc.post(`/staff/work/orders/${o._id}/lines/${line(o)}/parts/${active.id}/change`, { supplierName: 'Gupta Motors', reasonCode: 'late' });
    const res = await confirm(o, [{ supplierName: 'Gupta Motors', city: 'Mumbai' }], 2);
    expect(res.status).toBe(200);
    expect(await stored(o)).toMatchObject({ rev: 3, noticeRev: 3, noticePlaces: ['Partner warehouse, Mumbai'], noticeIsUpdate: true });
  });

  test("a supplier's city corrected later does not rewrite the order", async () => {
    const o = await paidOrder();
    await buyFrom(o, 'Sharma Traders');
    await confirm(o, [DELHI]);
    await Supplier.updateOne({ nameKey: 'sharma traders' }, { $set: { shipsFromCity: 'Pune' } });
    const view = (await proc.get(`/staff/work/orders/${o._id}`)).body.order.shipsFrom;
    expect(view.customer.from).toBe('Partner warehouse, Delhi');
    expect(view.lines[0].places[0]).toMatchObject({ confirmedCity: 'Delhi', suggestedCity: 'Pune' });
  });

  test('our own warehouse', async () => {
    const o = await paidOrder();
    await proc.post(`/staff/work/orders/${o._id}/lines/${line(o)}/stock`, { stock: 'own_stock' });
    const res = await confirm(o, [{ own: true, city: 'Kochi' }]);
    expect(res.body.order.shipsFrom.customer.from).toBe('Autobacs warehouse, Kochi');
  });

  test('who, what and when: refused', async () => {
    const o = await paidOrder();
    expect((await confirm(o, [DELHI])).status).toBe(409); // no supplier chosen yet
    await buyFrom(o, 'Sharma Traders');
    expect((await confirm(o, [DELHI], null, sales)).status).toBe(403);
    expect((await confirm(o, [{ ...DELHI, city: 'Sharma Traders, Delhi' }])).status).toBe(400);
    expect((await confirm(o, [])).status).toBe(400);
    for (const set of [{ status: 'shipped' }, { status: 'delivered' }, { status: 'cancelled' }, { status: 'processing', paymentStatus: 'refunded' }]) {
      await Order.updateOne({ _id: o._id }, { $set: set });
      expect((await confirm(o, [DELHI])).status).toBe(409);
    }
    expect(await stored(o)).toBeUndefined();
  });

  test('an order not yet with the teams (bank transfer waiting) cannot be confirmed', async () => {
    const o = await paidOrder();
    await Order.updateOne({ _id: o._id }, { $set: { status: 'awaiting_payment', paymentStatus: 'pending' }, $unset: { workflow: 1 } });
    expect((await confirm(o, [DELHI], null, (await makeUser('Boss', 'admin')).session)).status).toBe(409);
  });
});
