/**
 * The WhatsApp review request on a delivered order (services/reviewAskService.js
 * sendReviewWhatsApp / reviewWhatsAppStatus / reviewAskStats), against a real in-memory Mongo
 * and the real order-WhatsApp path (consent, STOP, claim-first key) with Meta faked.
 *
 * What must hold:
 *   - one message per order, ever: a second click (or two people at once) sends nothing
 *     more and reads "already sent on <date> by <name>"; who sent it is recorded
 *   - the message links to the order's product review page; the Google review link is
 *     added only while GOOGLE_REVIEW_URL is a real Google link AND its template is named
 *   - no consent / STOP / template not approved / practice mode / not delivered → nothing
 *     sent, and the claim is given back so a later click can try again
 *   - the sales team (and admin) only; everyone else 403
 *   - the 30-day report: asked / delivered
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

// No Redis in tests, so nothing is queued for real; the blip test injects its own enqueue.
const mockQueue = { add: jest.fn(() => Promise.resolve({})) };

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Product } = await import('../models/Product.js');
const { default: ReviewAsk } = await import('../models/ReviewAsk.js');
const { default: ReviewWhatsApp } = await import('../models/ReviewWhatsApp.js');
const { default: optOuts } = await import('../repositories/whatsappOptOutRepository.js');
const { sendOrderWhatsApp } = await import('../services/whatsapp/orderWhatsAppService.js');
const { getGoogleReviewUrl } = await import('../config/googleReview.js');
const svc = await import('../services/reviewAskService.js');

const BASE = '/api/v1/staff/sales-inbox/reviews';
const GOOGLE = 'https://g.page/r/CTestReviewId/review';
const ENV_KEYS = ['WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_TEST_RECIPIENTS', 'FRONTEND_URL', 'REVIEW_LINK_SECRET', 'GOOGLE_REVIEW_URL',
  'WHATSAPP_TEMPLATE_REVIEW_REQUEST', 'WHATSAPP_TEMPLATE_REVIEW_REQUEST_GOOGLE'];
const savedEnv = {};

jest.setTimeout(120000);
beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  await dbHandler.connect();
});
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let sent;
beforeEach(() => {
  process.env.WHATSAPP_MODE = 'live';
  process.env.WHATSAPP_PROVIDER = 'meta';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.FRONTEND_URL = 'https://shop.example';
  process.env.REVIEW_LINK_SECRET = 'test-review-secret';
  process.env.WHATSAPP_TEMPLATE_REVIEW_REQUEST = 'review_request_v1';
  delete process.env.WHATSAPP_TEMPLATE_REVIEW_REQUEST_GOOGLE;
  delete process.env.GOOGLE_REVIEW_URL;
  delete process.env.WHATSAPP_TEST_RECIPIENTS;
  mockQueue.add.mockClear();
  sent = [];
});

/** The real order-WhatsApp path with Meta faked. */
const deps = {
  sendOrderWhatsApp: (orderId, status) => sendOrderWhatsApp(orderId, status, {}, {
    send: async (msg) => { sent.push(msg); return { messageId: `wamid.${sent.length}` }; },
  }),
};

let n = 0;
async function staffUser({ team = 'sales', isHead = false, subRole = 'executive', name } = {}) {
  n += 1;
  return User.create({
    name: name || `Seller ${n}`, email: `rw${n}@autobacs.test`, phone: `93100000${String(n).padStart(2, '0')}`, passwordHash: 'x',
    role: 'staff', staff: { team, active: true, isHead, ...(subRole ? { subRole } : {}) },
  });
}
async function login(role, staff = null) {
  n += 1;
  const email = `rwl${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `Person ${n}`, email, phone: `93200000${String(n).padStart(2, '0')}`, passwordHash: await bcrypt.hash(password, 4), role,
    ...(staff ? { staff: { active: true, ...staff } } : {}),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { user, auth: { Authorization: `Bearer ${token}` } };
}

// Raw inserts: only the fields the send reads (an order's full schema is not under test).
async function deliveredOrder({ phone = '9876500001', status = 'delivered', optIn = true, deliveredAt = new Date(), slug = 'seat-cover' } = {}) {
  n += 1;
  const productId = new mongoose.Types.ObjectId();
  if (slug) await Product.collection.insertOne({ _id: productId, name: 'Seat cover', slug: `${slug}-${n}` });
  const _id = new mongoose.Types.ObjectId();
  await Order.collection.insertOne({
    _id, status, createdAt: new Date(deliveredAt.getTime() - 3 * 86_400_000), deliveredAt, whatsappOptIn: optIn,
    whatsappNotified: [], totalAmount: 1000,
    items: [{ product: productId, name: 'Seat cover', quantity: 1, price: 1000 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone },
  });
  return _id;
}

describe('sending the review request', () => {
  it('sends the approved template once, linking the review page; records who sent it', async () => {
    const seller = await staffUser({ name: 'Anu' });
    const orderId = await deliveredOrder();

    const first = await svc.sendReviewWhatsApp(seller, orderId, new Date(), deps);
    expect(first).toMatchObject({ outcome: 'sent', sent: { byName: 'Anu', status: 'sent' } });
    expect(sent).toHaveLength(1);
    expect(sent[0].template).toBe('review_request_v1');
    expect(sent[0].to).toBe('+919876500001');
    expect(sent[0].params).toHaveLength(3); // no Google link configured: the plain template
    expect(sent[0].params[0]).toBe('Ravi Kumar');
    expect(sent[0].params[1]).toMatch(/^AB-[0-9A-F]{8}$/);
    expect(sent[0].params[2]).toMatch(/^https:\/\/shop\.example\/review\/.+/);

    const row = await ReviewWhatsApp.findById(orderId).lean();
    expect(String(row.by)).toBe(String(seller._id));
    // It also counts as an ask on the Reviews tab.
    expect(await ReviewAsk.findById('9876500001').lean()).toMatchObject({ count: 1, lastVia: 'whatsapp', lastByName: 'Anu' });
  });

  it('a second click — same person or someone else — sends nothing and says when it went', async () => {
    const anu = await staffUser({ name: 'Anu' });
    const ben = await staffUser({ name: 'Ben' });
    const orderId = await deliveredOrder();
    await svc.sendReviewWhatsApp(anu, orderId, new Date(), deps);

    const again = await svc.sendReviewWhatsApp(ben, orderId, new Date(), deps);
    expect(again.outcome).toBe('already');
    expect(again.message).toMatch(/^Already sent on .+ by Anu\.$/);
    expect(again.sent).toMatchObject({ byName: 'Anu' });
    expect(sent).toHaveLength(1);

    const status = await svc.reviewWhatsAppStatus(ben, orderId);
    expect(status).toMatchObject({ sent: { byName: 'Anu', status: 'sent' }, blocked: null });
  });

  it('two clicks at the same moment send one message', async () => {
    const anu = await staffUser();
    const ben = await staffUser();
    const orderId = await deliveredOrder();
    const results = await Promise.all([
      svc.sendReviewWhatsApp(anu, orderId, new Date(), deps),
      svc.sendReviewWhatsApp(ben, orderId, new Date(), deps),
    ]);
    expect(results.map((r) => r.outcome).sort()).toEqual(['already', 'sent']);
    expect(sent).toHaveLength(1);
  });

  it('adds the Google link only when GOOGLE_REVIEW_URL and its template are both set', async () => {
    const seller = await staffUser();
    // Link set but no Google template yet → the plain template, no Google part.
    process.env.GOOGLE_REVIEW_URL = GOOGLE;
    const a = await deliveredOrder({ phone: '9876500001' });
    await svc.sendReviewWhatsApp(seller, a, new Date(), deps);
    expect(sent[0]).toMatchObject({ template: 'review_request_v1' });
    expect(sent[0].params).toHaveLength(3);

    process.env.WHATSAPP_TEMPLATE_REVIEW_REQUEST_GOOGLE = 'review_request_google_v1';
    const b = await deliveredOrder({ phone: '9876500002' });
    await svc.sendReviewWhatsApp(seller, b, new Date(), deps);
    expect(sent[1]).toMatchObject({ template: 'review_request_google_v1' });
    expect(sent[1].params).toHaveLength(4);
    expect(sent[1].params[3]).toBe(GOOGLE);

    // Google link missing (template still named) → left out.
    delete process.env.GOOGLE_REVIEW_URL;
    const c = await deliveredOrder({ phone: '9876500003' });
    await svc.sendReviewWhatsApp(seller, c, new Date(), deps);
    expect(sent[2]).toMatchObject({ template: 'review_request_v1' });
    expect(sent[2].params).toHaveLength(3);
  });

  it('a GOOGLE_REVIEW_URL that is not an https Google link is ignored, never sent', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    for (const bad of ['http://g.page/r/x/review', 'https://g.page.evil.example/r/x', 'not a url', 'https://example.com/review']) {
      process.env.GOOGLE_REVIEW_URL = bad;
      expect(getGoogleReviewUrl()).toBeNull();
    }
    process.env.GOOGLE_REVIEW_URL = GOOGLE;
    expect(getGoogleReviewUrl()).toBe(GOOGLE);
    warn.mockRestore();
  });

  it('nothing goes out, and the claim is given back, when it cannot be sent', async () => {
    const seller = await staffUser();
    const cases = [
      [{ optIn: false }, () => {}, /did not tick/],
      [{}, () => { delete process.env.WHATSAPP_TEMPLATE_REVIEW_REQUEST; }, /waiting for Meta approval/],
      [{}, () => { process.env.WHATSAPP_MODE = 'shadow'; }, /practice mode/],
      [{ slug: null }, () => {}, /review page/],
    ];
    for (const [over, setUp, words] of cases) {
      setUp();
      const orderId = await deliveredOrder({ phone: `98765${String(n += 1).padStart(5, '0')}`, ...over }); // eslint-disable-line no-await-in-loop
      const res = await svc.sendReviewWhatsApp(seller, orderId, new Date(), deps); // eslint-disable-line no-await-in-loop
      expect(res.outcome).toBe('not_sent');
      expect(res.message).toMatch(words);
      expect(await ReviewWhatsApp.findById(orderId).lean()).toBeNull(); // eslint-disable-line no-await-in-loop
      process.env.WHATSAPP_MODE = 'live';
      process.env.WHATSAPP_TEMPLATE_REVIEW_REQUEST = 'review_request_v1';
    }
    expect(sent).toHaveLength(0);

    // Template approved later: the same order can now be sent.
    const orderId = await deliveredOrder({ phone: '9876509999' });
    delete process.env.WHATSAPP_TEMPLATE_REVIEW_REQUEST;
    expect((await svc.sendReviewWhatsApp(seller, orderId, new Date(), deps)).outcome).toBe('not_sent');
    process.env.WHATSAPP_TEMPLATE_REVIEW_REQUEST = 'review_request_v1';
    expect((await svc.sendReviewWhatsApp(seller, orderId, new Date(), deps)).outcome).toBe('sent');
  });

  it('STOP is respected, and the status says why before anyone presses', async () => {
    const seller = await staffUser();
    const orderId = await deliveredOrder();
    await optOuts.optOut('+919876500001', { source: 'reply', provider: 'meta', keyword: 'STOP' });
    expect((await svc.reviewWhatsAppStatus(seller, orderId)).blocked).toMatch(/replied STOP/);
    expect((await svc.sendReviewWhatsApp(seller, orderId, new Date(), deps)).outcome).toBe('not_sent');
    expect(sent).toHaveLength(0);
  });

  it('only a delivered order', async () => {
    const seller = await staffUser();
    const orderId = await deliveredOrder({ status: 'shipped' });
    await expect(svc.sendReviewWhatsApp(seller, orderId, new Date(), deps)).rejects.toMatchObject({ statusCode: 409 });
    expect((await svc.reviewWhatsAppStatus(seller, orderId)).blocked).toMatch(/delivered/);
  });

  it('a WhatsApp blip goes to the queue and still counts as one send', async () => {
    const seller = await staffUser();
    const orderId = await deliveredOrder();
    const res = await svc.sendReviewWhatsApp(seller, orderId, new Date(), {
      sendOrderWhatsApp: async () => { throw Object.assign(new Error('timeout'), { transient: true }); },
      enqueueOrderWhatsApp: (id, status) => mockQueue.add('send-order-whatsapp', { orderId: String(id), status }),
    });
    expect(res).toMatchObject({ outcome: 'retrying', sent: { status: 'retrying' } });
    expect(mockQueue.add).toHaveBeenCalledWith('send-order-whatsapp', { orderId: String(orderId), status: 'review_request' });
    expect((await svc.sendReviewWhatsApp(seller, orderId, new Date(), deps)).outcome).toBe('already');
  });
});

describe('who may send (HTTP)', () => {
  it('the sales team and admin; accounts, customers and signed-out callers may not', async () => {
    delete process.env.WHATSAPP_TEMPLATE_REVIEW_REQUEST; // never reach a real provider from this test
    const orderId = await deliveredOrder();
    const exec = await login('staff', { team: 'sales', isHead: false, subRole: 'executive' });
    const res = await request(app).get(`${BASE}/${orderId}/whatsapp`).set(exec.auth).expect(200);
    expect(res.body).toMatchObject({ sent: null, blocked: expect.stringMatching(/Meta approval/) });
    const post = await request(app).post(`${BASE}/${orderId}/whatsapp`).set(exec.auth).send({}).expect(200);
    expect(post.body).toMatchObject({ outcome: 'not_sent' });
    await request(app).get(`${BASE}/${orderId}/whatsapp`).set((await login('admin')).auth).expect(200);

    const accounts = await login('staff', { team: 'accounts', isHead: false });
    await request(app).post(`${BASE}/${orderId}/whatsapp`).set(accounts.auth).send({}).expect(403);
    await request(app).get(`${BASE}/stats`).set(accounts.auth).expect(403);
    await request(app).post(`${BASE}/${orderId}/whatsapp`).set((await login('customer')).auth).send({}).expect(403);
    await request(app).get(`${BASE}/${orderId}/whatsapp`).expect(401);
    await request(app).get(`${BASE}/not-an-id/whatsapp`).set(exec.auth).expect(400);
    await request(app).get(`${BASE}/${new mongoose.Types.ObjectId()}/whatsapp`).set(exec.auth).expect(404);
  });
});

describe('the 30-day report', () => {
  it('asked / delivered: a review WhatsApp, or a call/WhatsApp ask after delivery', async () => {
    const seller = await staffUser();
    const now = new Date();
    const day = 86_400_000;
    const viaWhatsApp = await deliveredOrder({ phone: '9876500001', deliveredAt: new Date(now - 2 * day) });
    await deliveredOrder({ phone: '9876500002', deliveredAt: new Date(now - 5 * day) }); // called after delivery
    await deliveredOrder({ phone: '9876500003', deliveredAt: new Date(now - 5 * day) }); // asked BEFORE this delivery
    await deliveredOrder({ phone: '9876500004', deliveredAt: new Date(now - 10 * day) }); // never asked
    await deliveredOrder({ phone: '9876500005', deliveredAt: new Date(now - 40 * day) }); // outside 30 days
    await deliveredOrder({ phone: '9876500006', status: 'shipped' }); // not delivered

    await svc.sendReviewWhatsApp(seller, viaWhatsApp, now, deps);
    await ReviewAsk.collection.insertMany([
      { _id: '9876500002', count: 1, lastAt: new Date(now - 4 * day), lastBy: seller._id, lastVia: 'call' },
      { _id: '9876500003', count: 1, lastAt: new Date(now - 6 * day), lastBy: seller._id, lastVia: 'call' },
    ]);

    expect(await svc.reviewAskStats(seller, now)).toEqual({ days: 30, delivered: 4, asked: 2, capped: false, googleLinkSet: false });
    process.env.GOOGLE_REVIEW_URL = GOOGLE;
    expect((await svc.reviewAskStats(seller, now)).googleLinkSet).toBe(true);
  });

  it('the home page reads the Google link from the testimonials feed (null when unset)', async () => {
    const res = await request(app).get('/api/v1/reviews/testimonials').expect(200);
    expect(res.body.googleReviewUrl).toBeNull();
  });
});
