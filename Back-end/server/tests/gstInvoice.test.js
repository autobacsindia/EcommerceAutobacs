/**
 * The real GST invoice Accounts uploads for a dispatched order (owner, 2026-12-03).
 *
 * What must hold:
 *   - only accounts and the admin upload, see, send (other staff and customers: 403)
 *   - only after dispatch; a PDF only (decided from the bytes), with a size limit
 *   - replacing needs `replace`, is logged, and deletes the wrong file
 *   - sending is idempotent: a double click is one email; a re-send needs
 *     confirmation and is logged; a worker retry never emails twice
 *   - the customer downloads only their OWN invoice (someone else's → 404)
 *   - the customer order page gets the number/date only, never staff history
 *   - the Accounts list shows dispatched orders with no invoice, cursor-paginated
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
const stored = new Map();
const storageMock = {
  resourceTypeFor: () => 'raw',
  putPrivateAsset: async ({ buffer, folder, basename }) => {
    const publicId = `${folder}/${basename}`;
    stored.set(publicId, buffer);
    return { publicId, provider: 'r2', bytes: buffer.length, resourceType: 'raw', url: '' };
  },
  deletePrivateAsset: async ({ publicId }) => { stored.delete(publicId); return true; },
  readPrivateAsset: async (ref) => {
    if (!stored.has(ref.publicId)) throw new Error('missing');
    return stored.get(ref.publicId);
  },
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));
const signed = [];
const urlMock = {
  providerOf: (ref) => (ref?.provider === 'r2' ? 'r2' : 'cloudinary'),
  r2PrivateUrl: async (opts) => { signed.push(opts); return `https://r2.test/${opts.key}?sig=x`; },
};
jest.unstable_mockModule('../services/storage/privateAssetUrl.js', () => ({ ...urlMock, default: urlMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: emailHandler } = await import('../services/emailHandler.js');
const gst = await import('../services/gstInvoiceService.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(400, 32)]);
const PDF2 = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(500, 33)]);
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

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
    form: (url, fields = {}, file = null) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
      if (file) r = r.attach('invoice', file.buffer, { filename: file.name || 'invoice.pdf', contentType: file.type || 'application/pdf' });
      return r;
    },
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, session: await signIn(email) };
};
const staff = (team) => ({ team, isHead: false, active: true });

async function makeOrder(user, status = 'shipped') {
  const order = await Order.create({
    user: user._id,
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Floor mat', price: 2000, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 2000, totalAmount: 2000, status, paymentStatus: 'paid',
    statusHistory: status === 'shipped' ? [{ status: 'shipped', timestamp: new Date() }] : [],
  });
  return order;
}

const upload = (s, orderId, fields = {}, file = { buffer: PDF }) => s.form(`/gst-invoices/orders/${orderId}`, { number: 'INV-000123', date: today(), ...fields }, file);

describe('GST invoice upload, send and download', () => {
  let sendSpy;
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  beforeEach(() => {
    delete process.env.REDIS_URL;
    delete process.env.QUEUE_REDIS_URL;
    sendSpy = jest.spyOn(emailHandler, 'sendEmail').mockResolvedValue({ success: true });
  });
  afterEach(async () => {
    sendSpy.mockRestore();
    stored.clear();
    queued.length = 0;
    await dbHandler.clearDatabase();
  });

  describe('who may do it', () => {
    it('lets accounts and the admin upload; refuses other staff and customers', async () => {
      const customer = await makeUser('Cust', 'customer');
      const order = await makeOrder(customer.user);
      const ops = await makeUser('Ops', 'staff', staff('operations'));
      const sales = await makeUser('Sales', 'staff', staff('sales'));

      expect((await upload(ops.session, order._id)).status).toBe(403);
      expect((await upload(sales.session, order._id)).status).toBe(403);
      expect((await upload(customer.session, order._id)).status).toBe(403);
      expect((await ops.session.get(`/gst-invoices/orders/${order._id}`)).status).toBe(403);
      expect((await ops.session.get('/gst-invoices/pending')).status).toBe(403);
      expect((await customer.session.get('/gst-invoices/pending')).status).toBe(403);
      expect(stored.size).toBe(0);

      const accounts = await makeUser('Acc', 'staff', staff('accounts'));
      const res = await upload(accounts.session, order._id);
      expect(res.status).toBe(200);
      expect(res.body.invoice).toMatchObject({ uploaded: true, number: 'INV-000123', date: today(), version: 1, uploadedByName: 'Acc' });

      const admin = await makeUser('Boss', 'admin');
      const state = await admin.session.get(`/gst-invoices/orders/${order._id}`);
      expect(state.status).toBe(200);
      expect(state.body.invoice.uploaded).toBe(true);
    });

    it('an inactive accounts login is refused', async () => {
      const customer = await makeUser('Cust', 'customer');
      const order = await makeOrder(customer.user);
      const gone = await makeUser('Gone', 'staff', staff('accounts'));
      await User.updateOne({ _id: gone.user._id }, { $set: { 'staff.active': false } });
      expect((await upload(gone.session, order._id)).status).toBe(403);
    });
  });

  describe('what can be uploaded', () => {
    let accounts; let customer;
    beforeEach(async () => {
      accounts = await makeUser('Acc', 'staff', staff('accounts'));
      customer = await makeUser('Cust', 'customer');
    });

    it.each(['processing', 'awaiting_payment', 'cancelled'])('refuses an order that is %s (not dispatched)', async (status) => {
      const order = await makeOrder(customer.user, status);
      const res = await upload(accounts.session, order._id);
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/not been dispatched/);
      expect(stored.size).toBe(0);
    });

    it('accepts delivered orders too', async () => {
      const order = await makeOrder(customer.user, 'delivered');
      expect((await upload(accounts.session, order._id)).status).toBe(200);
    });

    it('refuses a photo, and a picture renamed .pdf (the bytes decide)', async () => {
      const order = await makeOrder(customer.user);
      const photo = await upload(accounts.session, order._id, {}, { buffer: JPEG, name: 'invoice.jpg', type: 'image/jpeg' });
      expect(photo.status).toBe(400);
      expect(photo.body.message).toMatch(/Only a PDF/);
      const renamed = await upload(accounts.session, order._id, {}, { buffer: JPEG, name: 'invoice.pdf', type: 'application/pdf' });
      expect(renamed.status).toBe(400);
      expect(stored.size).toBe(0);
      expect((await Order.findById(order._id).lean()).gstInvoice?.uploadedAt).toBeUndefined();
    });

    it('refuses a file over the size limit', async () => {
      const order = await makeOrder(customer.user);
      const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(11 * 1024 * 1024, 32)]);
      const res = await upload(accounts.session, order._id, {}, { buffer: big });
      expect([400, 413]).toContain(res.status);
      expect(stored.size).toBe(0);
    });

    it('needs a file, a number and a sensible date', async () => {
      const order = await makeOrder(customer.user);
      expect((await upload(accounts.session, order._id, {}, null)).status).toBe(400);
      expect((await upload(accounts.session, order._id, { number: '' })).status).toBe(400);
      expect((await upload(accounts.session, order._id, { number: '<script>' })).status).toBe(400);
      expect((await upload(accounts.session, order._id, { date: '2099-01-01' })).status).toBe(400);
      expect((await upload(accounts.session, order._id, { date: '2020-01-01' })).status).toBe(400);
      expect((await upload(accounts.session, order._id, { date: '2026-02-30' })).status).toBe(400);
      expect(stored.size).toBe(0);
    });

    it('404s an unknown or malformed order id', async () => {
      expect((await upload(accounts.session, new mongoose.Types.ObjectId())).status).toBe(404);
      expect((await upload(accounts.session, 'nope')).status).toBe(404);
    });
  });

  describe('replacing', () => {
    it('needs replace, logs it, bumps the version and deletes the wrong file', async () => {
      const accounts = await makeUser('Acc', 'staff', staff('accounts'));
      const customer = await makeUser('Cust', 'customer');
      const order = await makeOrder(customer.user);
      await upload(accounts.session, order._id);
      const first = [...stored.keys()];
      expect(first).toHaveLength(1);

      const again = await upload(accounts.session, order._id, { number: 'INV-000124' }, { buffer: PDF2 });
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('already_uploaded');

      const stale = await upload(accounts.session, order._id, { replace: 'true', version: '7' }, { buffer: PDF2 });
      expect(stale.status).toBe(409);

      const res = await upload(accounts.session, order._id, { number: 'INV-000124', replace: 'true', version: '1', note: 'wrong customer' }, { buffer: PDF2 });
      expect(res.status).toBe(200);
      expect(res.body.invoice).toMatchObject({ number: 'INV-000124', version: 2 });
      expect(res.body.invoice.history[0]).toMatchObject({ action: 'replaced', number: 'INV-000124', note: 'wrong customer' });
      expect(stored.has(first[0])).toBe(false);
      expect(stored.size).toBe(1);

      const audit = await AuditLog.find({ resource: 'OrderGstInvoice', resourceId: String(order._id) }).lean();
      expect(audit.map((a) => a.details.action).sort()).toEqual(['replaced', 'uploaded']);
      expect(audit.find((a) => a.details.action === 'replaced').details.previousNumber).toBe('INV-000123');

      // Correcting the number alone keeps the file and the version.
      const fix = await upload(accounts.session, order._id, { number: 'INV-000125', replace: 'true', version: '2' }, null);
      expect(fix.status).toBe(200);
      expect(fix.body.invoice).toMatchObject({ number: 'INV-000125', version: 2 });
      expect(fix.body.invoice.history[0].action).toBe('details_changed');
    });
  });

  describe('sending', () => {
    let accounts; let customer; let order;
    beforeEach(async () => {
      accounts = await makeUser('Acc', 'staff', staff('accounts'));
      customer = await makeUser('Cust', 'customer');
      order = await makeOrder(customer.user);
    });

    it('cannot send before an upload', async () => {
      const res = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      expect(res.status).toBe(409);
      expect(sendSpy).not.toHaveBeenCalled();
    });

    it('emails the PDF with the order ID in subject and body', async () => {
      await upload(accounts.session, order._id);
      const res = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      expect(res.status).toBe(200);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      const mail = sendSpy.mock.calls[0][0];
      const ref = `AB-${String(order._id).slice(-8).toUpperCase()}`;
      expect(mail.to).toBe(customer.user.email);
      expect(mail.subject).toContain(ref);
      expect(mail.text).toContain(ref);
      expect(mail.html).toContain(ref);
      expect(mail.text).toContain('INV-000123');
      expect(mail.text).toContain('Roavion Automotive Pvt. Ltd.');
      expect(mail.attachments).toHaveLength(1);
      expect(Buffer.from(mail.attachments[0].Content, 'base64').equals(PDF)).toBe(true);
      expect(mail.attachments[0].ContentType).toBe('application/pdf');
      expect(res.body.invoice).toMatchObject({ sendCount: 1, sentCount: 1, sending: false, lastSentTo: customer.user.email });
    });

    it('a double click sends ONE email', async () => {
      await upload(accounts.session, order._id);
      const [a, b] = await Promise.all([
        accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 }),
        accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 }),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect([a.body.duplicate, b.body.duplicate].filter(Boolean)).toHaveLength(1);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      const saved = (await Order.findById(order._id).lean()).gstInvoice;
      expect(saved.sendCount).toBe(1);
      expect(saved.deliveredSends).toEqual([1]);
    });

    it('a re-send needs confirmation and is logged', async () => {
      await upload(accounts.session, order._id);
      await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      const noConfirm = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 1 });
      expect(noConfirm.status).toBe(409);
      expect(noConfirm.body.code).toBe('confirm_resend');
      expect(sendSpy).toHaveBeenCalledTimes(1);

      const ok = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 1, confirmResend: true, note: 'customer lost it' });
      expect(ok.status).toBe(200);
      expect(sendSpy).toHaveBeenCalledTimes(2);
      expect(ok.body.invoice.sentCount).toBe(2);
      expect(ok.body.invoice.history.map((h) => h.action)).toEqual(expect.arrayContaining(['resend_requested', 'send_requested', 'sent']));
      const audit = await AuditLog.find({ resource: 'OrderGstInvoice', action: 'RESEND' }).lean();
      expect(audit).toHaveLength(1);
      expect(audit[0].details.note).toBe('customer lost it');

      // A double click on the confirmed re-send is still one more email.
      const dup = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 1, confirmResend: true });
      expect(dup.body.duplicate).toBe(true);
      expect(sendSpy).toHaveBeenCalledTimes(2);
    });

    it('with a queue: one job per claim (deterministic jobId) and a worker retry sends once', async () => {
      process.env.QUEUE_REDIS_URL = 'redis://test';
      await upload(accounts.session, order._id);
      const res = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      expect(res.body.queued).toBe(true);
      expect(res.body.invoice.sending).toBe(true);
      expect(sendSpy).not.toHaveBeenCalled();
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({ name: gst.GST_INVOICE_JOB, data: { sendNo: 1 }, opts: { jobId: `gst-invoice|${order._id}|1` } });

      // While it is queued, another send is refused (it would be a second email).
      const busy = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 1, confirmResend: true });
      expect(busy.status).toBe(409);
      expect(busy.body.code).toBe('sending');

      expect(await gst.deliver(String(order._id), 1)).toEqual({ status: 'sent' });
      expect(await gst.deliver(String(order._id), 1)).toEqual({ status: 'skipped' });
      expect(await gst.deliver(String(order._id), 2)).toEqual({ status: 'skipped' }); // never claimed
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });

    it('a provider failure is recorded and retried without a second email', async () => {
      process.env.QUEUE_REDIS_URL = 'redis://test';
      await upload(accounts.session, order._id);
      await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      sendSpy.mockResolvedValueOnce({ success: false, error: 'provider down' });
      await expect(gst.deliver(String(order._id), 1)).rejects.toThrow(/provider down/);
      const state = (await accounts.session.get(`/gst-invoices/orders/${order._id}`)).body.invoice;
      expect(state).toMatchObject({ lastSendFailed: true, sending: false, sentCount: 0 });
      expect(await gst.deliver(String(order._id), 1)).toEqual({ status: 'sent' });
      expect(await gst.deliver(String(order._id), 1)).toEqual({ status: 'skipped' });
    });

    it('refuses an order with no customer email', async () => {
      await upload(accounts.session, order._id);
      await Order.collection.updateOne({ _id: order._id }, { $unset: { user: '' } });
      const res = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      expect(res.status).toBe(409);
      expect(sendSpy).not.toHaveBeenCalled();
    });
  });

  describe('customer side', () => {
    it('the owner downloads it; someone else (or before upload) gets 404', async () => {
      const accounts = await makeUser('Acc', 'staff', staff('accounts'));
      const owner = await makeUser('Owner', 'customer');
      const stranger = await makeUser('Stranger', 'customer');
      const order = await makeOrder(owner.user);

      expect((await owner.session.get(`/gst-invoices/mine/${order._id}/file`)).status).toBe(404);
      await upload(accounts.session, order._id);

      const mine = await owner.session.get(`/gst-invoices/mine/${order._id}/file`).buffer(true).parse((res, cb) => {
        const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(mine.status).toBe(200);
      expect(mine.headers['content-type']).toMatch(/application\/pdf/);
      expect(mine.headers['cache-control']).toMatch(/no-store/);
      expect(Buffer.from(mine.body).equals(PDF)).toBe(true);

      expect((await stranger.session.get(`/gst-invoices/mine/${order._id}/file`)).status).toBe(404);
      expect((await stranger.session.get(`/gst-invoices/orders/${order._id}/file`)).status).toBe(403);
      expect((await request(app).get(`${BASE}/gst-invoices/mine/${order._id}/file`)).status).toBe(401);
    });

    it('the app link: the owner gets a 5-minute private link; anyone else 404', async () => {
      const accounts = await makeUser('Acc', 'staff', staff('accounts'));
      const owner = await makeUser('Owner', 'customer');
      const stranger = await makeUser('Stranger', 'customer');
      const order = await makeOrder(owner.user);
      expect((await owner.session.get(`/gst-invoices/mine/${order._id}/link`)).status).toBe(404);
      await upload(accounts.session, order._id);
      const res = await owner.session.get(`/gst-invoices/mine/${order._id}/link`);
      expect(res.status).toBe(200);
      expect(res.body.expiresIn).toBe(300);
      expect(res.body.url).toMatch(/^https:\/\/r2\.test\/invoices\/gst\//);
      expect(signed[signed.length - 1]).toMatchObject({ ttlSeconds: 300, contentType: 'application/pdf' });
      expect((await stranger.session.get(`/gst-invoices/mine/${order._id}/link`)).status).toBe(404);
      expect((await stranger.session.get(`/gst-invoices/mine/nope/link`)).status).toBe(404);
    });

    it('the order page shows the number and date only', async () => {
      const accounts = await makeUser('Acc', 'staff', staff('accounts'));
      const owner = await makeUser('Owner', 'customer');
      const order = await makeOrder(owner.user);
      expect((await owner.session.get(`/orders/${order._id}`)).body.data?.gstInvoice ?? null).toBeNull();
      await upload(accounts.session, order._id);
      const res = await owner.session.get(`/orders/${order._id}`);
      expect(res.status).toBe(200);
      const body = res.body.data ?? res.body.order;
      expect(body.gstInvoice).toEqual({ number: 'INV-000123', date: today() });
      expect(JSON.stringify(body)).not.toContain('invoices/gst');
    });
  });

  describe('the Accounts list', () => {
    it('lists dispatched orders with no invoice, newest first, cursor-paginated', async () => {
      const accounts = await makeUser('Acc', 'staff', staff('accounts'));
      const customer = await makeUser('Cust', 'customer');
      const shipped = [];
      for (let i = 0; i < 27; i += 1) shipped.push(await makeOrder(customer.user, i % 2 ? 'shipped' : 'delivered'));
      await makeOrder(customer.user, 'processing');
      await makeOrder(customer.user, 'cancelled');
      await upload(accounts.session, shipped[0]._id);

      const p1 = await accounts.session.get('/gst-invoices/pending');
      expect(p1.status).toBe(200);
      expect(p1.body.orders).toHaveLength(25);
      expect(p1.body.summary).toEqual({ count: 26, capped: false });
      expect(p1.body.nextCursor).toBeTruthy();
      const p2 = await accounts.session.get(`/gst-invoices/pending?cursor=${encodeURIComponent(p1.body.nextCursor)}`);
      expect(p2.body.orders).toHaveLength(1);
      expect(p2.body.nextCursor).toBeNull();
      const ids = [...p1.body.orders, ...p2.body.orders].map((o) => o.orderId);
      expect(new Set(ids).size).toBe(26);
      expect(ids).not.toContain(String(shipped[0]._id));

      // The list (and the hot-soup walk) read through the { status, createdAt } index, never a collection scan.
      await Order.syncIndexes();
      const plan = await Order.find(gst.pendingQuery('missing')).sort({ createdAt: -1, _id: -1 }).limit(26).explain('executionStats');
      const planText = JSON.stringify(plan.queryPlanner.winningPlan);
      expect(planText).not.toContain('COLLSCAN');
      expect(planText).toContain('IXSCAN');
      expect(plan.executionStats.totalDocsExamined).toBeLessThanOrEqual(30 + 2);

      const unsent = await accounts.session.get('/gst-invoices/pending?show=unsent');
      expect(unsent.body.orders.map((o) => o.orderId)).toEqual([String(shipped[0]._id)]);
    });
  });
});
