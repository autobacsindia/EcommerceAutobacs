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
const { default: auditLogger } = await import('../services/auditLogger.js');
// The service fires audit writes without awaiting them (by design: auditing never
// blocks the audited request), so the HTTP response can arrive before the row exists.
// Spy through to the real logger and await the very promises it returned, instead of
// reading AuditLog and hoping the write already landed (the flake on PR #990).
// The spy is made in beforeEach: jest.config has restoreMocks, which undoes a
// file-level spy after the first test, and then auditWritten() awaited nothing
// (release #1044 failed on exactly that race).
let auditSpy;
const auditWritten = () => Promise.all(auditSpy.mock.results.map((r) => r.value));
const { default: emailHandler } = await import('../services/emailHandler.js');
const gst = await import('../services/gstInvoiceService.js');
const { gstInvoiceSource } = await import('../services/hotSoup/sources.js');
const { loadHotSoupConfig } = await import('../config/hotSoup.js');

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
    auditSpy = jest.spyOn(auditLogger, 'logAction');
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

      await auditWritten();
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
      await auditWritten();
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

    // Prod 2026-12-03 (order …01cdb974): ZeptoMail said "Credit exhausted (TM_5001)". The
    // job retried 5 times, each retry added a history line, Accounts sent again while
    // send 1 was still retrying (two jobs that could BOTH email once credits returned),
    // and the panel showed "Sending…" next to "did not go through" with no reason.
    describe('when the email provider fails (prod 2026-12-03)', () => {
      const OUT_OF_CREDITS = {
        success: false, error: 'Resource Limit Exhausted.: Credit exhausted (code TM_5001)', providerErrorCode: 'TM_5001', retryable: true,
      };
      const failedLines = async () => (await Order.findById(order._id).lean()).gstInvoice.history.filter((h) => h.action === 'send_failed');
      const state = async () => (await accounts.session.get(`/gst-invoices/orders/${order._id}`)).body.invoice;

      beforeEach(async () => {
        process.env.QUEUE_REDIS_URL = 'redis://test';
        await upload(accounts.session, order._id);
        await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      });

      it('out of credits: stops retrying at once, one history line, the panel shows why', async () => {
        sendSpy.mockResolvedValueOnce(OUT_OF_CREDITS);
        const err = await gst.deliver(String(order._id), 1, { finalAttempt: false }).catch((e) => e);
        expect(err.permanent).toBe(true);
        expect(await state()).toMatchObject({
          sending: false, lastSendFailed: true, sentCount: 0, sendError: expect.stringMatching(/run out of sending credits/),
        });
        expect(await failedLines()).toHaveLength(1);
      });

      it('a passing error retries quietly: still "sending" with the reason, one line only when it finally fails', async () => {
        sendSpy.mockResolvedValue({ success: false, error: 'Service Unavailable', statusCode: 503, retryable: true });
        const err = await gst.deliver(String(order._id), 1, { finalAttempt: false }).catch((e) => e);
        expect(err.permanent).toBe(false);
        expect(await state()).toMatchObject({ sending: true, lastSendFailed: false, sendError: expect.stringMatching(/Service Unavailable/) });
        expect(await failedLines()).toHaveLength(0);
        // While it retries, a second send is refused (it would be a second email).
        const busy = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 1 });
        expect(busy.body.code).toBe('sending');

        await expect(gst.deliver(String(order._id), 1, { finalAttempt: true })).rejects.toThrow(/Service Unavailable/);
        expect(await state()).toMatchObject({ sending: false, lastSendFailed: true });
        expect(await failedLines()).toHaveLength(1);
      });

      it('"Try sending again" really sends, and the older job can never email as well', async () => {
        sendSpy.mockResolvedValueOnce(OUT_OF_CREDITS);
        await gst.deliver(String(order._id), 1).catch(() => {});
        // No earlier email reached the customer, so no resend confirmation is needed.
        const again = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 1 });
        expect(again.status).toBe(200);
        expect(queued.map((j) => j.opts.jobId)).toEqual([`gst-invoice|${order._id}|1`, `gst-invoice|${order._id}|2`]);
        expect(again.body.invoice).toMatchObject({ sending: true, lastSendFailed: false, sendError: null });

        sendSpy.mockClear();
        expect(await gst.deliver(String(order._id), 1)).toEqual({ status: 'superseded' }); // a late retry of send 1
        expect(await gst.deliver(String(order._id), 2)).toEqual({ status: 'sent' });
        expect(await gst.deliver(String(order._id), 2)).toEqual({ status: 'skipped' });
        expect(sendSpy).toHaveBeenCalledTimes(1);
        const saved = (await Order.findById(order._id).lean()).gstInvoice;
        expect(saved.deliveredSends).toEqual([2]);
        expect(saved.lastError).toBeUndefined();
        expect(await state()).toMatchObject({ sending: false, lastSendFailed: false, sentCount: 1, sendError: null });
      });

      it('a late failure of the older send does not overwrite the newer send\'s status', async () => {
        // Accounts clicks again while send 1 is already talking to the provider.
        sendSpy.mockImplementationOnce(async () => {
          await Order.collection.updateOne({ _id: order._id }, {
            $set: { 'gstInvoice.sendCount': 2 }, $push: { 'gstInvoice.history': { action: 'send_requested', at: new Date() } },
          });
          return OUT_OF_CREDITS;
        });
        await expect(gst.deliver(String(order._id), 1)).rejects.toThrow();
        expect(await state()).toMatchObject({ sendCount: 2, sending: true, lastSendFailed: false, sendError: null });
        expect(await failedLines()).toHaveLength(0);
      });

      it('a send with no outcome after 15 minutes is shown as failed and can be sent again (never "Sending…" forever)', async () => {
        const old = new Date(Date.now() - gst.SEND_STALE_MS - 60_000);
        await Order.collection.updateOne({ _id: order._id }, { $set: { 'gstInvoice.history.$[h].at': old } }, { arrayFilters: [{ 'h.action': 'send_requested' }] });
        expect(await state()).toMatchObject({ sending: false, lastSendFailed: true, sendError: expect.stringMatching(/not sent in time/) });
        const again = await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 1 });
        expect(again.status).toBe(200);
        expect(again.body.invoice.sendCount).toBe(2);
      });

      it('the worker turns a permanent failure into "do not retry", and passes the last attempt through', async () => {
        const { UnrecoverableError } = await import('bullmq');
        const { notificationHandlers } = await import('../queue/workers/notificationWorker.js');
        const run = notificationHandlers[gst.GST_INVOICE_JOB];
        const job = (attemptsMade) => ({ data: { orderId: String(order._id), sendNo: 1 }, attemptsMade, opts: { attempts: 5 } });

        sendSpy.mockResolvedValueOnce({ success: false, error: 'Service Unavailable', retryable: true });
        const transient = await run(job(0)).catch((e) => e);
        expect(transient).not.toBeInstanceOf(UnrecoverableError);
        expect(await state()).toMatchObject({ sending: true });

        sendSpy.mockResolvedValueOnce({ success: false, error: 'Service Unavailable', retryable: true });
        await run(job(4)).catch(() => {}); // the 5th and last attempt
        expect(await state()).toMatchObject({ lastSendFailed: true });

        await Order.updateOne({ _id: order._id }, { $unset: { 'gstInvoice.lastError': '' } });
        sendSpy.mockResolvedValueOnce(OUT_OF_CREDITS);
        expect(await run(job(0)).catch((e) => e)).toBeInstanceOf(UnrecoverableError);
      });

      it('orders that failed before this fix (history only) read as failed, with a readable reason', () => {
        const gi = {
          sendCount: 2, deliveredSends: [],
          history: [
            { action: 'send_requested', at: new Date() },
            { action: 'send_failed', at: new Date(), note: OUT_OF_CREDITS.error },
            { action: 'send_requested', at: new Date() },
            { action: 'send_failed', at: new Date(), note: OUT_OF_CREDITS.error },
          ],
        };
        expect(gst.sendStatus(gi)).toEqual({ state: 'failed', reason: expect.stringMatching(/run out of sending credits/) });
      });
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

  // Fathima (Accounts head), 2026-12-11: "in hot soup the uploading of invoice is still
  // pending due to … zepto mail". Uploading is Accounts' step; the email is separate.
  describe('hot soup: uploading completes the step, whatever happens to the email', () => {
    const OUT_OF_CREDITS = {
      success: false, error: 'Resource Limit Exhausted.: Credit exhausted (code TM_5001)', providerErrorCode: 'TM_5001', retryable: true,
    };
    let accounts; let customer; let order;
    const soupSteps = async () => {
      const cfg = loadHotSoupConfig(process.env);
      const docs = await gstInvoiceSource.page({ after: null, limit: 100, now: new Date(), cfg });
      return docs.flatMap((d) => gstInvoiceSource.steps(d, cfg, new Date()));
    };
    const soupHas = async (id) => (await gstInvoiceSource.page({ after: null, limit: 100, now: new Date(), cfg: loadHotSoupConfig(process.env) }))
      .some((d) => String(d._id) === String(id));
    const unsentRow = async () => (await accounts.session.get('/gst-invoices/pending?show=unsent')).body.orders.find((o) => o.orderId === String(order._id));

    beforeEach(async () => {
      process.env.QUEUE_REDIS_URL = 'redis://test';
      accounts = await makeUser('Acc', 'staff', staff('accounts'));
      customer = await makeUser('Cust', 'customer');
      order = await makeOrder(customer.user);
    });

    it('before the upload the order is in hot soup for Accounts', async () => {
      expect(await soupHas(order._id)).toBe(true);
      expect(await soupSteps()).toHaveLength(1);
    });

    it('upload + email OK: the step is done and the order leaves both lists', async () => {
      await upload(accounts.session, order._id);
      expect(await soupHas(order._id)).toBe(false);
      await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      expect(await gst.deliver(String(order._id), 1)).toEqual({ status: 'sent' });
      expect(await soupHas(order._id)).toBe(false);
      expect(await unsentRow()).toBeUndefined();
    });

    it('upload + email out of credit: the step is still done; the list shows "email not sent" with the reason', async () => {
      await upload(accounts.session, order._id);
      await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      sendSpy.mockResolvedValueOnce(OUT_OF_CREDITS);
      await expect(gst.deliver(String(order._id), 1, { finalAttempt: false })).rejects.toMatchObject({ permanent: true });

      expect(await soupHas(order._id)).toBe(false);
      const missing = await accounts.session.get('/gst-invoices/pending');
      expect(missing.body.orders.map((o) => o.orderId)).not.toContain(String(order._id));
      expect(await unsentRow()).toMatchObject({
        sendCount: 1, sentCount: 0, sending: false, lastSendFailed: true, hasEmail: true,
        sendError: expect.stringMatching(/ZeptoMail\) has run out of sending credits/),
      });
    });

    it('"Send again" from the list sends exactly once; a retry or double click is not a second email', async () => {
      await upload(accounts.session, order._id);
      await accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: 0 });
      sendSpy.mockResolvedValueOnce(OUT_OF_CREDITS);
      await gst.deliver(String(order._id), 1).catch(() => {});

      const row = await unsentRow();
      const [a, b] = await Promise.all([
        accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: row.sendCount }),
        accounts.session.post(`/gst-invoices/orders/${order._id}/send`, { expectedSends: row.sendCount }),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(queued.filter((j) => j.opts.jobId === `gst-invoice|${order._id}|2`)).toHaveLength(1);

      sendSpy.mockClear();
      expect(await gst.deliver(String(order._id), 2)).toEqual({ status: 'sent' });
      expect(await gst.deliver(String(order._id), 2)).toEqual({ status: 'skipped' }); // BullMQ retry
      expect(await gst.deliver(String(order._id), 1)).toEqual({ status: 'superseded' }); // the old failed job
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect(await unsentRow()).toBeUndefined();
      expect(await soupHas(order._id)).toBe(false);
    });

    it('uploaded but never sent: listed as not emailed yet, with no error', async () => {
      await upload(accounts.session, order._id);
      expect(await unsentRow()).toMatchObject({ sendCount: 0, sentCount: 0, sending: false, lastSendFailed: false, sendError: null });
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
