/**
 * Customer app inbox — models/AppInboxItem.js, services/appPush/appInboxService.js,
 * routes/appInbox.js, and the hooks in orderPush / sendBackInStockPush.
 *
 * What must hold:
 *   - every order update / back-in-stock alert saves ONE inbox row, even when the
 *     customer has no phone registered (push off / Firebase not set up)
 *   - the same event twice — one after the other OR at the same instant — is ONE row
 *   - a guest order or a stale event saves nothing
 *   - list: signed-in only, own rows only, newest first, cursor-paginated, bounded,
 *     unread count for the badge
 *   - mark read: own rows only (another customer's id is a no-op), all:true, bad input → 400
 *   - the TTL is scoped with a partialFilterExpression (never blanket)
 *
 * Expo is never called: the transport is injected.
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

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Product } = await import('../models/Product.js');
const { default: StockNotificationRequest } = await import('../models/StockNotificationRequest.js');
const { default: AppPushDevice } = await import('../models/AppPushDevice.js');
const { default: AppPushSend } = await import('../models/AppPushSend.js');
const { default: AppInboxItem } = await import('../models/AppInboxItem.js');
const appPush = await import('../services/appPush/appPushService.js');
const inbox = await import('../services/appPush/appInboxService.js');
const { sendOrderPush } = await import('../services/appPush/orderPush.js');
const { buildIndexes: buildPushIndexes } = await import('../scripts/create-app-push-indexes.js');
const { buildIndexes, INDEXES } = await import('../scripts/create-app-inbox-indexes.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const TOKEN = (s) => `ExponentPushToken[${String(s).padEnd(12, 'x')}]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  };
}
let n = 0;
const customer = async (over = {}) => {
  n += 1;
  return User.create({ name: `Ravi ${n}`, email: `ravi${n}@example.com`, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4), ...over });
};
const seedOrder = (user, over = {}) => Order.create({
  user: user._id,
  items: [{ product: new mongoose.Types.ObjectId(), name: 'Wax', price: 500, quantity: 2 }],
  shippingAddress: {
    fullName: 'Ravi K', phone: '98765 43210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001',
  },
  subtotal: 1000, totalAmount: 1000, status: 'processing', paymentStatus: 'paid',
  ...over,
});
const fakeExpo = () => {
  const calls = [];
  return {
    calls,
    sendExpoPush: async (messages) => {
      await sleep(5);
      calls.push(messages);
      return messages.map((_, i) => ({ ok: true, id: `t-${calls.length}-${i}` }));
    },
  };
};
/** Save N rows directly (newest last), for the list tests. */
async function seedRows(user, count) {
  for (let i = 0; i < count; i += 1) {
    const oid = new mongoose.Types.ObjectId();
    await inbox.saveToInbox(`order:${oid}:confirmed`, user._id, {
      title: `Update ${i}`, body: 'b', data: { type: 'order', orderId: String(oid), url: `/order/${oid}` },
    });
  }
}

describe('Customer app inbox', () => {
  beforeAll(async () => {
    await dbHandler.connect();
    await buildPushIndexes({ apply: true, log: () => {} });
    await buildIndexes({ apply: true, log: () => {} });
  });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(async () => {
    await Promise.all([User, Order, Product, StockNotificationRequest, AppPushDevice, AppPushSend, AppInboxItem]
      .map((M) => M.deleteMany({})));
  });

  describe('saving', () => {
    it('an order update saves a row even when the customer has no phone (push off / not set up)', async () => {
      const u = await customer();
      const order = await seedOrder(u);
      const res = await sendOrderPush(order._id, 'confirmed');
      expect(res.status).toBe('no-device');
      const rows = await AppInboxItem.find().lean();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        key: `order:${order._id}:confirmed`, type: 'order', title: 'Order confirmed ✅', url: `/order/${order._id}`, read: false,
      });
      expect(String(rows[0].user)).toBe(String(u._id));
      expect(String(rows[0].orderId)).toBe(String(order._id));
      expect(rows[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 300 * 86_400_000);
    });

    it('same event twice → ONE row (and one push)', async () => {
      const u = await customer();
      await appPush.registerDevice(u, { token: TOKEN('a'), platform: 'ios' });
      const order = await seedOrder(u);
      const expo = fakeExpo();
      await sendOrderPush(order._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush });
      await sendOrderPush(order._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush });
      expect(await AppInboxItem.countDocuments()).toBe(1);
      expect(expo.calls).toHaveLength(1);
    });

    it('same event twice AT THE SAME INSTANT → ONE row', async () => {
      const u = await customer();
      const msg = { title: 't', body: 'b', data: { type: 'order', orderId: String(u._id), url: `/order/${u._id}` } };
      const results = await Promise.all(Array.from({ length: 5 }, () => inbox.saveToInbox('order:x:confirmed', u._id, msg)));
      expect(results.filter((r) => r === 'saved')).toHaveLength(1);
      expect(results.filter((r) => r === 'exists')).toHaveLength(4);
      expect(await AppInboxItem.countDocuments()).toBe(1);
    });

    it('a replay never rewrites a row the customer already read', async () => {
      const u = await customer();
      const order = await seedOrder(u);
      await sendOrderPush(order._id, 'confirmed');
      await AppInboxItem.updateMany({}, { $set: { read: true, title: 'kept' } });
      await sendOrderPush(order._id, 'confirmed');
      const [row] = await AppInboxItem.find().lean();
      expect(row).toMatchObject({ read: true, title: 'kept' });
    });

    it('two different events (confirmed, shipped) are two rows', async () => {
      const u = await customer();
      const order = await seedOrder(u);
      await sendOrderPush(order._id, 'confirmed');
      await Order.updateOne({ _id: order._id }, { $set: { status: 'shipped' } });
      await sendOrderPush(order._id, 'shipped');
      expect(await AppInboxItem.countDocuments()).toBe(2);
    });

    it('a guest order or a stale event saves nothing', async () => {
      const guest = await customer({ isGuest: true });
      const g = await seedOrder(guest);
      expect((await sendOrderPush(g._id, 'confirmed')).status).toBe('no-account');
      const u = await customer();
      const paid = await seedOrder(u); // paid already → "payment failed" is stale
      expect((await sendOrderPush(paid._id, 'payment_failed')).status).toBe('stale');
      expect(await AppInboxItem.countDocuments()).toBe(0);
    });

    it('back in stock saves a product row opening the product', async () => {
      const u = await customer();
      const p = await Product.create({
        name: 'Seat Cover', description: 'A perfectly valid product description over ten characters.', price: 100, stock: 'in',
      });
      const [reqDoc] = await StockNotificationRequest.create([{ product: p._id, user: u._id, email: u.email, status: 'notified' }]);
      await appPush.sendBackInStockPush(reqDoc._id);
      const rows = await AppInboxItem.find().lean();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ key: `restock:${reqDoc._id}`, type: 'product', slug: p.slug, url: `/product/${p.slug}` });
    });

    it('refuses rows that could deep-link anywhere else', async () => {
      const u = await customer();
      const bad = [
        { type: 'order', url: 'https://evil.example' },
        { type: 'order', url: '/checkout' },
        { type: 'other', url: '/product/x' },
        { type: 'product', url: '/product/../logout' },
      ];
      for (const data of bad) expect(await inbox.saveToInbox(`k:${data.url}`, u._id, { title: 't', data })).toBe('invalid');
      expect(await inbox.saveToInbox('k:p', u._id, { title: 't', data: { type: 'product', slug: 'abc', url: '/product/abc' } })).toBe('saved');
    });
  });

  describe('GET /app-inbox', () => {
    it('signed-in only', async () => {
      expect([401, 403]).toContain((await request(app).get(`${BASE}/app-inbox`)).status);
    });

    it('newest first, cursor-paginated with no gaps or repeats, own rows only, unread count', async () => {
      const a = await customer();
      const b = await customer();
      await seedRows(a, 25);
      await seedRows(b, 3);
      const s = await signIn(a.email);

      const p1 = await s.get('/app-inbox?limit=10');
      expect(p1.status).toBe(200);
      expect(p1.headers['cache-control']).toContain('no-store');
      expect(p1.body.items).toHaveLength(10);
      expect(p1.body.items[0].title).toBe('Update 24');
      expect(p1.body.unread).toBe(25);
      expect(p1.body.nextCursor).toBeTruthy();

      const seen = [...p1.body.items];
      let cursor = p1.body.nextCursor;
      while (cursor) {
        const p = await s.get(`/app-inbox?limit=10&cursor=${cursor}`);
        seen.push(...p.body.items);
        cursor = p.body.nextCursor;
      }
      expect(seen).toHaveLength(25);
      expect(new Set(seen.map((i) => i.id)).size).toBe(25);
      expect(seen.map((i) => i.title)).toEqual(Array.from({ length: 25 }, (_, i) => `Update ${24 - i}`));
    });

    it('an exact page boundary ends with nextCursor null', async () => {
      const a = await customer();
      await seedRows(a, 10);
      const s = await signIn(a.email);
      const p = await s.get('/app-inbox?limit=10');
      expect(p.body.items).toHaveLength(10);
      expect(p.body.nextCursor).toBeNull();
    });

    it('limit is bounded; junk cursor → 400; empty inbox → empty list', async () => {
      const a = await customer();
      const s = await signIn(a.email);
      const empty = await s.get('/app-inbox');
      expect(empty.body).toMatchObject({ items: [], nextCursor: null, unread: 0 });
      await seedRows(a, inbox.MAX_PAGE + 5);
      expect((await s.get('/app-inbox?limit=10000')).body.items).toHaveLength(inbox.MAX_PAGE);
      expect((await s.get('/app-inbox?limit=-3')).body.items).toHaveLength(inbox.DEFAULT_PAGE);
      expect((await s.get('/app-inbox?cursor=%7B%24gt%3A1%7D')).status).toBe(400);
    });
  });

  describe('POST /app-inbox/read', () => {
    it('marks own rows read; another customer\'s id is a no-op; all:true clears the badge', async () => {
      const a = await customer();
      const b = await customer();
      await seedRows(a, 3);
      await seedRows(b, 1);
      const bRow = await AppInboxItem.findOne({ user: b._id }).lean();
      const sa = await signIn(a.email);
      const list = (await sa.get('/app-inbox')).body.items;

      const one = await sa.post('/app-inbox/read', { ids: [list[0].id, String(bRow._id)] });
      expect(one.status).toBe(200);
      expect(one.body).toMatchObject({ updated: 1, unread: 2 });
      expect((await AppInboxItem.findById(bRow._id).lean()).read).toBe(false);

      // Idempotent
      expect((await sa.post('/app-inbox/read', { ids: [list[0].id] })).body).toMatchObject({ updated: 0, unread: 2 });

      const all = await sa.post('/app-inbox/read', { all: true });
      expect(all.body).toMatchObject({ updated: 2, unread: 0 });
      expect((await AppInboxItem.findById(bRow._id).lean()).read).toBe(false);
    });

    it('bad input → 400, signed-out → 401/403', async () => {
      const a = await customer();
      const s = await signIn(a.email);
      expect((await s.post('/app-inbox/read', {})).status).toBe(400);
      expect((await s.post('/app-inbox/read', { ids: ['nope'] })).status).toBe(400);
      expect((await s.post('/app-inbox/read', { ids: [{ $gt: '' }] })).status).toBe(400);
      const tooMany = Array.from({ length: inbox.MAX_MARK_IDS + 1 }, () => String(new mongoose.Types.ObjectId()));
      expect((await s.post('/app-inbox/read', { ids: tooMany })).status).toBe(400);
      expect([401, 403]).toContain((await request(app).post(`${BASE}/app-inbox/read`).send({ all: true })).status);
    });
  });

  describe('indexes', () => {
    it('the script builds every index, and running it again is a no-op', async () => {
      const again = await buildIndexes({ apply: true, log: () => {} });
      expect(again.every(([, state]) => state === 'already there')).toBe(true);
      const names = (await AppInboxItem.collection.indexes()).map((i) => i.name);
      for (const [, o] of INDEXES) expect(names).toContain(o.name);
    });

    it('the TTL is scoped with a partialFilterExpression, and the script matches the schema', () => {
      const ttl = INDEXES.find(([, o]) => o.expireAfterSeconds != null);
      expect(ttl[1].partialFilterExpression).toEqual({ expiresAt: { $type: 'date' } });
      const schemaNames = AppInboxItem.schema.indexes().map(([, o]) => o.name).sort();
      expect(INDEXES.map(([, o]) => o.name).sort()).toEqual(schemaNames);
    });

    it('dry run builds nothing', async () => {
      await AppInboxItem.collection.dropIndexes();
      const out = await buildIndexes({ apply: false, log: () => {} });
      expect(out.every(([, state]) => state === 'would build')).toBe(true);
      expect((await AppInboxItem.collection.indexes()).map((i) => i.name)).toEqual(['_id_']);
      await buildIndexes({ apply: true, log: () => {} });
    });
  });
});
