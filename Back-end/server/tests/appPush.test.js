/**
 * Customer app notifications (Expo push) — services/appPush/*, routes/appPush.js.
 *
 * What must hold:
 *   - only signed-in customers can save a phone; only real Expo tokens are accepted;
 *     a shared phone moves to whoever signed in last; sign-out removes it; at most
 *     MAX_DEVICES_PER_USER phones per customer
 *   - the same order event twice — one after the other OR at the same instant —
 *     sends ONE notification; two parcels shipping are two notifications
 *   - Expo down → the claim is given back and the retry sends once
 *   - guest orders, customers without the app, and stale events send nothing
 *   - a phone Expo calls DeviceNotRegistered is removed (at send and from receipts)
 *   - a restock notifies each waiting customer once, and the request is cleared
 *   - every order event that queues WhatsApp also queues the push — even with
 *     WhatsApp switched off — with a deterministic job id
 *
 * Expo is never called: the transport is injected.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

const queued = [];
const mockQueue = { add: (name, data, opts) => { queued.push({ name, data, opts }); return Promise.resolve({}); } };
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
const appPush = await import('../services/appPush/appPushService.js');
const { sendOrderPush, enqueueOrderPush, buildOrderPushMessage, ORDER_PUSH_JOB } = await import('../services/appPush/orderPush.js');
const { fanOutRestock } = await import('../services/restockNotificationService.js');
const { enqueueOrderWhatsApp } = await import('../services/whatsapp/orderWhatsAppService.js');
const { ExpoTransportError } = await import('../services/hr/notify/expoPush.js');
const { buildIndexes } = await import('../scripts/create-app-push-indexes.js');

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
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    del: (url) => agent.delete(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf),
  };
}
let n = 0;
const customer = async (over = {}) => {
  n += 1;
  return User.create({ name: `Asha ${n}`, email: `asha${n}@example.com`, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4), ...over });
};
const phone = (user, t, platform = 'android') => appPush.registerDevice(user, { token: TOKEN(t), platform });

const seedOrder = (user, over = {}) => Order.create({
  user: user._id,
  items: [{ product: new mongoose.Types.ObjectId(), name: 'Wax', price: 500, quantity: 2 }],
  shippingAddress: {
    fullName: 'Asha K', phone: '98765 43210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001',
  },
  subtotal: 1000, totalAmount: 1000, status: 'processing', paymentStatus: 'paid',
  ...over,
});

/** A fake Expo: records each request; `dead` tokens come back DeviceNotRegistered. */
const fakeExpo = ({ dead = new Set(), failTimes = 0 } = {}) => {
  const calls = [];
  let failures = failTimes;
  const sendExpoPush = async (messages) => {
    await sleep(5); // let two concurrent jobs genuinely interleave
    if (failures > 0) { failures -= 1; throw new ExpoTransportError('Expo push answered 503', 503); }
    calls.push(messages);
    return messages.map((m, i) => (dead.has(m.to)
      ? { ok: false, gone: true, error: 'DeviceNotRegistered' }
      : { ok: true, id: `ticket-${calls.length}-${i}` }));
  };
  return { sendExpoPush, calls };
};

describe('Customer app push', () => {
  beforeAll(async () => {
    await dbHandler.connect();
    await buildIndexes({ apply: true, log: () => {} });
  });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  beforeEach(() => {
    queued.length = 0;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(async () => {
    // Keep the indexes (clearDatabase empties collections; it does not drop them).
    await Promise.all([User, Order, Product, StockNotificationRequest, AppPushDevice, AppPushSend].map((M) => M.deleteMany({})));
  });

  describe('phones', () => {
    it('saves a phone for the signed-in customer only, with a real Expo token', async () => {
      const u = await customer();
      const s = await signIn(u.email);
      expect([401, 403]).toContain((await request(app).post(`${BASE}/app-push/devices`).send({ token: TOKEN('a') })).status);
      expect((await s.post('/app-push/devices', { token: 'not-a-token' })).status).toBe(400);
      expect((await s.post('/app-push/devices', { token: 'https://evil.example/x' })).status).toBe(400);
      const ok = await s.post('/app-push/devices', { token: TOKEN('a'), platform: 'ios' });
      expect(ok.status).toBe(200);
      const rows = await AppPushDevice.find().lean();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ token: TOKEN('a'), platform: 'ios' });
      expect(String(rows[0].user)).toBe(String(u._id));
      // Registering again (every launch) is idempotent.
      await s.post('/app-push/devices', { token: TOKEN('a'), platform: 'ios' });
      expect(await AppPushDevice.countDocuments()).toBe(1);
    });

    it('a shared phone moves to whoever signed in last; sign-out removes it; another customer cannot remove it', async () => {
      const a = await customer();
      const b = await customer();
      const sa = await signIn(a.email);
      const sb = await signIn(b.email);
      await sa.post('/app-push/devices', { token: TOKEN('shared') });
      await sb.post('/app-push/devices', { token: TOKEN('shared') });
      let rows = await AppPushDevice.find().lean();
      expect(rows).toHaveLength(1);
      expect(String(rows[0].user)).toBe(String(b._id));

      const path = `/app-push/devices/${encodeURIComponent(TOKEN('shared'))}`;
      await sa.del(path); // not a's any more → no-op
      expect(await AppPushDevice.countDocuments()).toBe(1);
      expect((await sb.del(path)).status).toBe(200);
      rows = await AppPushDevice.find().lean();
      expect(rows).toHaveLength(0);
    });

    it(`keeps only the newest ${appPush.MAX_DEVICES_PER_USER} phones per customer`, async () => {
      const u = await customer();
      for (let i = 0; i < appPush.MAX_DEVICES_PER_USER + 2; i += 1) {
        await phone(u, `p${i}`);
        await sleep(2);
      }
      const tokens = (await AppPushDevice.find({ user: u._id }).lean()).map((d) => d.token);
      expect(tokens).toHaveLength(appPush.MAX_DEVICES_PER_USER);
      expect(tokens).not.toContain(TOKEN('p0'));
      expect(tokens).toContain(TOKEN(`p${appPush.MAX_DEVICES_PER_USER + 1}`));
    });

    it('the daily clean-up removes phones not seen for STALE_DAYS, nothing else', async () => {
      const u = await customer();
      await phone(u, 'old');
      await phone(u, 'new');
      const long = new Date(Date.now() - (appPush.STALE_DAYS + 1) * 86_400_000);
      await AppPushDevice.collection.updateOne({ token: TOKEN('old') }, { $set: { updatedAt: long } });
      expect(await appPush.removeStaleDevices()).toEqual({ removed: 1 });
      expect((await AppPushDevice.find().lean()).map((d) => d.token)).toEqual([TOKEN('new')]);
    });
  });

  describe('order updates', () => {
    it('sends one notification to every phone, opening the order', async () => {
      const u = await customer();
      await phone(u, 'one');
      await phone(u, 'two', 'ios');
      const order = await seedOrder(u);
      const expo = fakeExpo();
      const res = await sendOrderPush(order._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush });
      expect(res.status).toBe('sent');
      expect(expo.calls).toHaveLength(1);
      expect(expo.calls[0].map((m) => m.to).sort()).toEqual([TOKEN('one'), TOKEN('two')].sort());
      expect(expo.calls[0][0]).toMatchObject({
        title: 'Order confirmed ✅',
        data: { type: 'order', orderId: String(order._id), url: `/order/${order._id}` },
      });
      expect(expo.calls[0][0].body).toContain(`AB-${String(order._id).slice(-8).toUpperCase()}`);
    });

    it('the same status change twice — one after the other — sends ONE notification', async () => {
      const u = await customer();
      await phone(u, 'one');
      const order = await seedOrder(u);
      const expo = fakeExpo();
      const first = await sendOrderPush(order._id, 'delivered', {}, { sendExpoPush: expo.sendExpoPush });
      const again = await sendOrderPush(order._id, 'delivered', {}, { sendExpoPush: expo.sendExpoPush });
      expect([first.status, again.status]).toEqual(['sent', 'skipped']);
      expect(expo.calls).toHaveLength(1);
      expect(await AppPushSend.countDocuments({ key: `order:${order._id}:delivered` })).toBe(1);
    });

    it('the same status change twice at the same instant (webhook + retry) sends ONE notification', async () => {
      const u = await customer();
      await phone(u, 'one');
      const order = await seedOrder(u);
      const expo = fakeExpo();
      const results = await Promise.all([
        sendOrderPush(order._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush }),
        sendOrderPush(order._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush }),
        sendOrderPush(order._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush }),
      ]);
      expect(results.filter((r) => r.status === 'sent')).toHaveLength(1);
      expect(expo.calls).toHaveLength(1);
    });

    it('two parcels shipping are two notifications (keyed on the parcel)', async () => {
      const u = await customer();
      await phone(u, 'one');
      const order = await seedOrder(u);
      const [p1, p2] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
      await Order.collection.updateOne({ _id: order._id }, { $set: { shipments: [
        { _id: p1, status: 'shipped', items: [] }, { _id: p2, status: 'shipped', items: [] },
      ] } });
      const expo = fakeExpo();
      await sendOrderPush(order._id, 'shipped', { shipmentId: p1 }, { sendExpoPush: expo.sendExpoPush });
      await sendOrderPush(order._id, 'shipped', { shipmentId: p2 }, { sendExpoPush: expo.sendExpoPush });
      await sendOrderPush(order._id, 'shipped', { shipmentId: p1 }, { sendExpoPush: expo.sendExpoPush });
      expect(expo.calls).toHaveLength(2);
    });

    it('Expo down: the claim is given back, and the retry sends exactly once', async () => {
      const u = await customer();
      await phone(u, 'one');
      const order = await seedOrder(u);
      const expo = fakeExpo({ failTimes: 1 });
      await expect(sendOrderPush(order._id, 'cancelled', {}, { sendExpoPush: expo.sendExpoPush })).rejects.toThrow(ExpoTransportError);
      expect(await AppPushSend.countDocuments()).toBe(0);
      expect((await sendOrderPush(order._id, 'cancelled', {}, { sendExpoPush: expo.sendExpoPush })).status).toBe('sent');
      expect((await sendOrderPush(order._id, 'cancelled', {}, { sendExpoPush: expo.sendExpoPush })).status).toBe('skipped');
      expect(expo.calls).toHaveLength(1);
    });

    it('sends nothing for a guest order, a customer without the app, or an event no longer true', async () => {
      const expo = fakeExpo();
      const guest = await customer({ isGuest: true });
      await phone(guest, 'guest');
      expect((await sendOrderPush((await seedOrder(guest))._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush })).status).toBe('no-account');

      const noApp = await customer();
      const o = await seedOrder(noApp);
      expect((await sendOrderPush(o._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush })).status).toBe('no-device');
      expect(await AppPushSend.countDocuments()).toBe(0); // no claim: nothing was sent

      const u = await customer();
      await phone(u, 'one');
      const paid = await seedOrder(u); // paid already → "payment failed" is stale
      expect((await sendOrderPush(paid._id, 'payment_failed', {}, { sendExpoPush: expo.sendExpoPush })).status).toBe('stale');
      expect((await sendOrderPush(new mongoose.Types.ObjectId(), 'confirmed', {}, { sendExpoPush: expo.sendExpoPush })).status).toBe('not-found');
      expect(expo.calls).toHaveLength(0);
    });

    it('has a message for every order event', () => {
      const order = { _id: new mongoose.Types.ObjectId(), totalAmount: 1234.5 };
      for (const s of ['confirmed', 'preparing', 'packed', 'courier_booked', 'shipped', 'out_for_delivery', 'delivery_failed',
        'delivered', 'cancelled', 'payment_failed', 'refund_initiated', 'refunded', 'still_on_it']) {
        const m = buildOrderPushMessage(order, s, { stage: 'placed', amount: 500 });
        expect(m.title).toBeTruthy();
        expect(m.body).toContain('AB-');
      }
      expect(buildOrderPushMessage(order, 'refunded', { amount: 500 }).body).toContain('₹500');
      expect(buildOrderPushMessage(order, 'nonsense')).toBeNull();
    });
  });

  describe('dead phones', () => {
    it('a phone Expo calls DeviceNotRegistered is removed; the others still get it', async () => {
      const u = await customer();
      await phone(u, 'alive');
      await phone(u, 'gone');
      const order = await seedOrder(u);
      const expo = fakeExpo({ dead: new Set([TOKEN('gone')]) });
      const res = await sendOrderPush(order._id, 'confirmed', {}, { sendExpoPush: expo.sendExpoPush });
      expect(res).toMatchObject({ status: 'sent', accepted: 1, removed: 1 });
      expect((await AppPushDevice.find().lean()).map((d) => d.token)).toEqual([TOKEN('alive')]);
    });

    it('queues a receipt check, and a DeviceNotRegistered receipt removes the phone', async () => {
      process.env.QUEUE_REDIS_URL = 'redis://queue.test:6379';
      try {
        const u = await customer();
        await phone(u, 'a');
        await phone(u, 'b');
        const order = await seedOrder(u);
        await sendOrderPush(order._id, 'delivered', {}, { sendExpoPush: fakeExpo().sendExpoPush });
        const job = queued.find((q) => q.name === appPush.RECEIPTS_JOB);
        expect(job.opts.delay).toBe(appPush.RECEIPT_DELAY_MS);
        expect(job.data.tickets).toHaveLength(2);

        const [ta, tb] = job.data.tickets;
        const getExpoReceipts = async (ids) => ({
          [ids[0]]: { status: 'error', details: { error: 'DeviceNotRegistered' } },
          [ids[1]]: { status: 'ok' },
        });
        expect(await appPush.checkReceipts([ta, tb], { getExpoReceipts })).toEqual({ checked: 2, removed: 1 });
        expect((await AppPushDevice.find().lean()).map((d) => d.token)).toEqual([tb.token]);
      } finally {
        delete process.env.QUEUE_REDIS_URL;
      }
    });

    it('a receipt not ready yet, or a credentials error, removes nothing', async () => {
      const u = await customer();
      await phone(u, 'a');
      const tickets = [{ id: 't1', token: TOKEN('a') }, { id: 't2', token: TOKEN('a') }];
      const getExpoReceipts = async () => ({ t2: { status: 'error', details: { error: 'InvalidCredentials' } } });
      expect(await appPush.checkReceipts(tickets, { getExpoReceipts })).toEqual({ checked: 2, removed: 0 });
      expect(await AppPushDevice.countDocuments()).toBe(1);
    });
  });

  describe('back in stock', () => {
    const seedProduct = (stock = 'in') => Product.create({
      name: 'Seat Cover', description: 'A perfectly valid product description over ten characters.', price: 100, stock,
    });

    it('a restock notifies each waiting customer once, then clears the request', async () => {
      const [a, b] = [await customer(), await customer()];
      await phone(a, 'a');
      await phone(b, 'b');
      const product = await seedProduct('in');
      await StockNotificationRequest.create([
        { product: product._id, user: a._id, email: a.email },
        { product: product._id, user: b._id, email: b.email },
      ]);

      expect(await fanOutRestock(String(product._id))).toEqual({ status: 'ok', claimed: 2 });
      const pushJobs = queued.filter((q) => q.name === appPush.RESTOCK_PUSH_JOB);
      expect(pushJobs).toHaveLength(2);
      expect(pushJobs[0].opts.jobId).toMatch(/^app-push\|restock\|/);
      expect(queued.filter((q) => q.name === 'send-back-in-stock-email')).toHaveLength(2); // email unchanged
      expect(await StockNotificationRequest.countDocuments({ status: 'pending' })).toBe(0);

      // The restock hook firing again claims nothing and queues nothing.
      queued.length = 0;
      expect(await fanOutRestock(String(product._id))).toEqual({ status: 'ok', claimed: 0 });
      expect(queued).toHaveLength(0);

      // Each push job, even run twice, sends once.
      const expo = fakeExpo();
      for (const j of [...pushJobs, ...pushJobs]) await appPush.sendBackInStockPush(j.data.requestId, { sendExpoPush: expo.sendExpoPush });
      expect(expo.calls).toHaveLength(2);
      expect(expo.calls[0][0]).toMatchObject({ title: 'Back in stock 🎉', data: { type: 'product', slug: product.slug } });
    });

    it('sends nothing for a request that was never claimed or was cancelled', async () => {
      const u = await customer();
      await phone(u, 'a');
      const product = await seedProduct('out');
      const [pending] = await StockNotificationRequest.create([{ product: product._id, user: u._id }]);
      const expo = fakeExpo();
      expect((await appPush.sendBackInStockPush(pending._id, { sendExpoPush: expo.sendExpoPush })).status).toBe('not-claimed');
      await StockNotificationRequest.updateOne({ _id: pending._id }, { status: 'cancelled' });
      expect((await appPush.sendBackInStockPush(pending._id, { sendExpoPush: expo.sendExpoPush })).status).toBe('cancelled');
      expect(expo.calls).toHaveLength(0);
    });
  });

  describe('queueing beside WhatsApp', () => {
    it('every WhatsApp enqueue also queues the push — even with WhatsApp off — with one job id per event', async () => {
      process.env.QUEUE_REDIS_URL = 'redis://queue.test:6379';
      // "Off" is WHATSAPP_MODE=off since #835: with the mode unset the channel runs in
      // shadow and queues its job even without credentials.
      const savedWa = process.env.WHATSAPP_ACCESS_TOKEN;
      const savedMode = process.env.WHATSAPP_MODE;
      delete process.env.WHATSAPP_ACCESS_TOKEN;
      process.env.WHATSAPP_MODE = 'off';
      try {
        const id = new mongoose.Types.ObjectId();
        enqueueOrderWhatsApp(id, 'shipped', { shipmentId: 'p1' });
        enqueueOrderWhatsApp(id, 'payment_failed');
        enqueueOrderWhatsApp(id, 'not-an-event');
        const pushes = queued.filter((q) => q.name === ORDER_PUSH_JOB);
        expect(pushes).toHaveLength(2);
        expect(pushes[0]).toMatchObject({ data: { orderId: String(id), status: 'shipped', shipmentId: 'p1' }, opts: { jobId: `push|${id}|shipped|p1` } });
        expect(pushes[1].opts.delay).toBeGreaterThan(0); // same wait as the email
        expect(queued.some((q) => q.name === 'send-order-whatsapp')).toBe(false);
        expect(pushes.every((p) => !p.opts.jobId.includes(':'))).toBe(true);
      } finally {
        delete process.env.QUEUE_REDIS_URL;
        if (savedWa !== undefined) process.env.WHATSAPP_ACCESS_TOKEN = savedWa;
        if (savedMode === undefined) delete process.env.WHATSAPP_MODE;
        else process.env.WHATSAPP_MODE = savedMode;
      }
    });

    it('without a queue Redis, enqueue is a silent no-op', () => {
      expect(enqueueOrderPush(new mongoose.Types.ObjectId(), 'confirmed')).toBeNull();
      expect(queued).toHaveLength(0);
    });
  });
});
