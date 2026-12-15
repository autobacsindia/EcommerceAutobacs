/**
 * The admin's payment-screenshot check (services/payProofCheckService.js), through
 * the real routes: /slip-reader/read → /payment-requests/:id/pay and /pay-batch.
 * The Claude API is a double (no key, no network, no cost); Mongo is real.
 *
 * What must hold (owner, 2026-12-15):
 *   - the screenshot's amount equals the SERVER's amount for exactly the selected
 *     request(s) → paid, with the amount / UTR read stored for audit
 *   - a different amount → 400 with the exact owner wording; nothing paid, no file kept,
 *     and a typed reason cannot override it
 *   - unreadable screenshot / no screenshot → allowed only with a typed reason (shown
 *     in history + chat); a screenshot attached but never read → refused
 *   - a read of one picture cannot vouch for another picture
 *   - the same screenshot or the same UTR cannot pay two things (even at the same moment)
 *   - a double submit pays once; an already-paid request cannot be paid again
 *   - a batch is checked against the total of exactly the ticked requests
 *   - only the admin pays
 */

import { withoutMinimumMargin } from './helpers/marginRule.js';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

// ── Claude API double ───────────────────────────────────────────────────────
class APIError extends Error { constructor(status, message = 'api error') { super(message); this.status = status; } }
class APIConnectionError extends APIError { constructor() { super(undefined, 'connection'); } }
class APIConnectionTimeoutError extends APIConnectionError {}
class AuthenticationError extends APIError { constructor() { super(401); } }
class PermissionDeniedError extends APIError { constructor() { super(403); } }
const api = { next: null };
const respond = async () => {
  const next = typeof api.next === 'function' ? api.next() : api.next;
  if (next instanceof Error) throw next;
  return next;
};
class FakeAnthropic {
  constructor() { this.messages = { create: respond }; this.beta = { messages: { create: respond } }; }
}
Object.assign(FakeAnthropic, { APIError, APIConnectionError, APIConnectionTimeoutError, AuthenticationError, PermissionDeniedError });
jest.unstable_mockModule('@anthropic-ai/sdk', () => ({ default: FakeAnthropic }));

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
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: PaymentProofClaim } = await import('../models/PaymentProofClaim.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');
const wf = await import('../services/teamWorkflowService.js');
const proofSvc = await import('../services/payProofCheckService.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const MISMATCH = 'Payment amount does not match. Please check the screenshot and payment details.';
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };

const reply = (fields) => ({
  model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
  content: [{ type: 'text', text: JSON.stringify(fields) }],
});
const slipSays = (amount, reference = '431122334455') => reply({
  readable: true, reference, referenceLabel: 'UTR', otherReferences: [], amount, currency: 'INR',
  date: '2026-12-15', time: '11:05', paymentStatus: 'success', payerName: 'Autobacs', payeeName: 'ARB Supplies',
  payeeAccount: '', appOrBank: 'HDFC',
});

// Distinct real JPEGs: each colour is a different screenshot (different hash).
let shade = 0;
const screenshot = async () => {
  shade += 1;
  const buffer = await sharp({ create: { width: 40, height: 80, channels: 3, background: { r: shade % 256, g: 90, b: (shade * 7) % 256 } } }).jpeg().toBuffer();
  return { field: 'proof', buffer, name: `shot${shade}.jpg`, type: 'image/jpeg' };
};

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
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, session: await signIn(email) };
};
const staff = (team) => ({ team, isHead: false, active: true });

async function paidOrder() {
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Lift kit', price: 50000, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 50000, totalAmount: 50000, status: 'awaiting_payment', paymentStatus: 'pending',
  });
  const res = await orderStatusService.updateOrderStatus(String(order._id), 'processing', { isAdmin: true, reason: 'payment_verified', paymentVerification: { source: 'razorpay', reference: 'pay_test' } });
  if (!res?.success) throw new Error(res?.message);
  return Order.findById(order._id).lean();
}

const ARB = { name: 'ARB Supplies', method: 'bank', accountName: 'ARB Supplies Pvt Ltd', accountNumber: '123456789012', ifsc: 'HDFC0001234', bankName: 'HDFC' };
const TYRE = { name: 'Tyre World', method: 'bank', accountName: 'Tyre World', accountNumber: '998877665544', ifsc: 'ICIC0004321', bankName: 'ICICI' };

describe('Admin pays only when the screenshot amount matches', () => {
  withoutMinimumMargin();
  const ENV = { ...process.env };
  beforeAll(async () => { await dbHandler.connect(); await PaymentProofClaim.init(); });
  afterAll(async () => {
    process.env = ENV;
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); await PaymentProofClaim.init(); });

  let admin, accounts, procurement;
  beforeEach(async () => {
    process.env.PAY_PROOF_CHECK = 'on';
    process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
    delete process.env.SLIP_READER_ENABLED;
    api.next = slipSays(1000);
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    procurement = await makeUser('Priya', 'staff', staff('procurement'));
  });

  async function approved(amount, payee = ARB) {
    const order = await paidOrder();
    const item = String(order.items[0]._id);
    await wf.setStock(procurement.user, String(order._id), item, { stock: 'in_stock' }, req);
    const res = await procurement.session.form('/payment-requests/supplier', { orderId: String(order._id), itemIds: [item], amount, payee });
    expect(res.status).toBe(201);
    expect((await accounts.session.post(`/payment-requests/${res.body.request.id}/approve`)).status).toBe(200);
    return res.body.request;
  }
  /** What the admin's screen does on attaching: read the screenshot, get its signed token. */
  const read = async (shot, who = admin) => (await who.session.form('/slip-reader/read', {}, [{ ...shot, field: 'slip' }])).body;
  const pay = (id, fields, shots = []) => admin.session.form(`/payment-requests/${id}/pay`, { method: 'bank', ...fields }, shots);
  const payBatch = (ids, expectedTotal, fields, shots = []) => admin.session.form('/payment-requests/pay-batch', { ids, expectedTotal, method: 'bank', ...fields }, shots);

  describe('one payment', () => {
    it('screenshot shows ₹1,000 for a ₹1,000 request → paid, read amount and UTR kept for audit', async () => {
      const r = await approved(1000);
      const shot = await screenshot();
      const { token, status } = await read(shot);
      expect(status).toBe('read');
      const res = await pay(r.id, { slipRead: token, reference: '431122334455' }, [shot]);
      expect(res.status).toBe(200);
      const saved = await PaymentRequest.findById(r.id).lean();
      expect(saved.status).toBe('paid');
      expect(saved.payment.proofCheck).toMatchObject({ status: 'matched', expectedAmount: 1000, amountRead: 1000, referenceRead: '431122334455', reason: '' });
      expect(await PaymentProofClaim.countDocuments()).toBe(2); // the screenshot + the UTR
    });

    it('screenshot shows ₹100 for a ₹1,000 request → refused with the exact message; nothing paid or kept', async () => {
      const r = await approved(1000);
      api.next = slipSays(100);
      const shot = await screenshot();
      const { token } = await read(shot);
      const res = await pay(r.id, { slipRead: token }, [shot]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(MISMATCH);
      expect((await PaymentRequest.findById(r.id).lean()).status).toBe('approved');
      expect(stored.size).toBe(0);
      expect(await PaymentProofClaim.countDocuments()).toBe(0);
    });

    it('a typed reason cannot override a screenshot that was read with another amount', async () => {
      const r = await approved(1000);
      api.next = slipSays(999);
      const shot = await screenshot();
      const { token } = await read(shot);
      const res = await pay(r.id, { slipRead: token, proofReason: 'I am sure it is right' }, [shot]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(MISMATCH);
    });

    it('exact to the paisa: ₹1,000.50 owed, screenshot ₹1,000 → refused', async () => {
      const r = await approved(1000.5);
      const shot = await screenshot();
      const { token } = await read(shot);
      expect((await pay(r.id, { slipRead: token }, [shot])).body.message).toBe(MISMATCH);
    });

    it('a client-sent amount is ignored: the request is checked against what accounts approved', async () => {
      const r = await approved(1000);
      api.next = slipSays(500);
      const shot = await screenshot();
      const { token } = await read(shot);
      const res = await pay(r.id, { slipRead: token, amount: 500, expectedAmount: 500 }, [shot]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(MISMATCH);
    });

    it('unreadable (blurry) screenshot → needs a typed reason; with one it is paid and flagged for accounts', async () => {
      const r = await approved(1000);
      api.next = reply({ readable: false });
      const shot = await screenshot();
      const { token, status } = await read(shot);
      expect(status).toBe('unreadable');
      const without = await pay(r.id, { slipRead: token }, [shot]);
      expect(without.status).toBe(400);
      expect(without.body.message).toMatch(/could not be checked/);
      const withReason = await pay(r.id, { slipRead: token, proofReason: 'Blurry photo, checked HDFC statement' }, [shot]);
      expect(withReason.status).toBe(200);
      const saved = await PaymentRequest.findById(r.id).lean();
      expect(saved.payment.proofCheck).toMatchObject({ status: 'manual', reason: 'Blurry photo, checked HDFC statement', amountRead: null });
      expect(saved.history.at(-1).note).toMatch(/checked by hand.*Blurry photo/);
    });

    it('the reader being down counts as unreadable (reason needed), not as a block', async () => {
      const r = await approved(1000);
      api.next = () => new APIError(529);
      const shot = await screenshot();
      const { token, status } = await read(shot);
      expect(status).toBe('failed');
      expect((await pay(r.id, { slipRead: token, proofReason: 'Reader down, matched in bank app' }, [shot])).status).toBe(200);
    });

    it('cash with no screenshot → only with a reason', async () => {
      const r = await approved(1000);
      expect((await pay(r.id, { method: 'other' })).body.message).toMatch(/could not be checked/);
      expect((await pay(r.id, { method: 'other', proofReason: 'Paid cash at the counter' })).status).toBe(200);
    });

    it('a screenshot attached but never read cannot skip the check with a reason', async () => {
      const r = await approved(1000);
      const res = await pay(r.id, { proofReason: 'trust me please' }, [await screenshot()]);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/has not been checked yet/);
    });

    it('a read of one picture cannot vouch for a different picture', async () => {
      const r = await approved(1000);
      const good = await screenshot();
      const { token } = await read(good);
      const res = await pay(r.id, { slipRead: token }, [await screenshot()]);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/has not been checked yet/);
    });

    it('another person’s read is not the admin’s', async () => {
      const r = await approved(1000);
      const shot = await screenshot();
      const { token } = await read(shot, accounts);
      expect((await pay(r.id, { slipRead: token }, [shot])).body.message).toMatch(/has not been checked yet/);
    });

    it('with the reader switched off, the admin pays with a reason', async () => {
      process.env.SLIP_READER_ENABLED = 'false';
      const r = await approved(1000);
      expect((await pay(r.id, {}, [await screenshot()])).body.message).toMatch(/could not be checked/);
      expect((await pay(r.id, { proofReason: 'Reader off today' }, [await screenshot()])).status).toBe(200);
    });

    it('only the admin pays', async () => {
      const r = await approved(1000);
      const shot = await screenshot();
      const res = await accounts.session.form(`/payment-requests/${r.id}/pay`, { method: 'bank' }, [shot]);
      expect(res.status).toBe(403);
    });
  });

  describe('duplicates', () => {
    it('the same screenshot cannot pay a second request', async () => {
      const a = await approved(1000);
      const b = await approved(1000, TYRE);
      const shot = await screenshot();
      const { token } = await read(shot);
      expect((await pay(a.id, { slipRead: token }, [shot])).status).toBe(200);
      api.next = slipSays(1000, '');
      const again = await read(shot);
      const res = await pay(b.id, { slipRead: again.token }, [shot]);
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(new RegExp(`screenshot is already used on ${a.number}`));
      expect((await PaymentRequest.findById(b.id).lean()).status).toBe('approved');
    });

    it('the same UTR (read from a different screenshot) cannot pay a second request', async () => {
      const a = await approved(1000);
      const b = await approved(1000, TYRE);
      const s1 = await screenshot();
      expect((await pay(a.id, { slipRead: (await read(s1)).token, reference: '431122334455' }, [s1])).status).toBe(200);
      const s2 = await screenshot();
      const res = await pay(b.id, { slipRead: (await read(s2)).token }, [s2]);
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/431122334455.*already used/);
    });

    it('a typed UTR already used is refused too', async () => {
      const a = await approved(1000);
      const b = await approved(1000, TYRE);
      expect((await pay(a.id, { method: 'other', reference: 'NEFT00998877', proofReason: 'Paid by cheque' })).status).toBe(200);
      const res = await pay(b.id, { method: 'other', reference: 'neft-0099 8877', proofReason: 'Paid by cheque' });
      expect(res.status).toBe(409);
    });

    it('a double click pays once', async () => {
      const r = await approved(1000);
      const shot = await screenshot();
      const { token } = await read(shot);
      const both = await Promise.all([pay(r.id, { slipRead: token }, [shot]), pay(r.id, { slipRead: token }, [shot])]);
      expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
      const saved = await PaymentRequest.findById(r.id).lean();
      expect(saved.history.filter((h) => h.action === 'paid')).toHaveLength(1);
      expect(saved.files.filter((f) => f.kind === 'proof')).toHaveLength(1);
    });

    it('a paid request cannot be paid again', async () => {
      const r = await approved(1000);
      const s1 = await screenshot();
      expect((await pay(r.id, { slipRead: (await read(s1)).token }, [s1])).status).toBe(200);
      api.next = slipSays(1000, '998877665544');
      const s2 = await screenshot();
      expect((await pay(r.id, { slipRead: (await read(s2)).token }, [s2])).status).toBe(409);
    });

    it('two payments racing with one screenshot: the unique claim lets only one through', async () => {
      const key = ['img:abc123'];
      const a = new mongoose.Types.ObjectId();
      await proofSvc.claimPayProof(key, { paymentRequests: [a], label: 'PR-0001' });
      await expect(proofSvc.claimPayProof(key, { paymentRequests: [new mongoose.Types.ObjectId()], label: 'PR-0002' }))
        .rejects.toMatchObject({ statusCode: 409 });
      expect(await PaymentProofClaim.countDocuments()).toBe(1);
    });
  });

  describe('paying several together', () => {
    it('₹1,000 + ₹2,500 ticked, screenshot ₹3,500 → both paid', async () => {
      const a = await approved(1000);
      const b = await approved(2500);
      api.next = slipSays(3500);
      const shot = await screenshot();
      const res = await payBatch([a.id, b.id], 3500, { slipRead: (await read(shot)).token }, [shot]);
      expect(res.status).toBe(200);
      const rows = await PaymentRequest.find({ _id: { $in: [a.id, b.id] } }).lean();
      expect(rows.map((x) => x.status)).toEqual(['paid', 'paid']);
      expect(rows[0].payment.proofCheck).toMatchObject({ status: 'matched', expectedAmount: 3500, amountRead: 3500 });
      const claim = await PaymentProofClaim.findOne({ key: /^img:/ }).lean();
      expect(claim.paymentRequests).toHaveLength(2);
    });

    it('screenshot covers only one of the two → refused, neither paid', async () => {
      const a = await approved(1000);
      const b = await approved(2500);
      api.next = slipSays(2500);
      const shot = await screenshot();
      const res = await payBatch([a.id, b.id], 3500, { slipRead: (await read(shot)).token }, [shot]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(MISMATCH);
      expect(await PaymentRequest.countDocuments({ status: 'paid' })).toBe(0);
    });

    it('the browser cannot pick the total: a forged expectedTotal matching the screenshot is refused', async () => {
      const a = await approved(1000);
      const b = await approved(2500);
      api.next = slipSays(2500);
      const shot = await screenshot();
      const res = await payBatch([a.id, b.id], 2500, { slipRead: (await read(shot)).token }, [shot]);
      expect(res.status).toBe(409); // the server's total is ₹3,500
      expect(await PaymentRequest.countDocuments({ status: 'paid' })).toBe(0);
    });

    it('a request for a different supplier (wrong orders) cannot ride along', async () => {
      const a = await approved(1000);
      const other = await approved(2500, TYRE);
      api.next = slipSays(3500);
      const shot = await screenshot();
      const res = await payBatch([a.id, other.id], 3500, { slipRead: (await read(shot)).token }, [shot]);
      expect(res.status).toBe(400);
      expect(await PaymentRequest.countDocuments({ status: 'paid' })).toBe(0);
    });

    it('a screenshot already used on a single payment cannot pay a batch', async () => {
      const a = await approved(1000, TYRE);
      const b = await approved(1000);
      const c = await approved(2500);
      const shot = await screenshot();
      api.next = slipSays(1000, '');
      expect((await pay(a.id, { slipRead: (await read(shot)).token }, [shot])).status).toBe(200);
      api.next = slipSays(3500, '');
      const res = await payBatch([b.id, c.id], 3500, { slipRead: (await read(shot)).token }, [shot]);
      expect(res.status).toBe(409);
    });
  });

  it('switched off (PAY_PROOF_CHECK=off) it pays as before — the emergency switch', async () => {
    process.env.PAY_PROOF_CHECK = 'off';
    const r = await approved(1000);
    const res = await pay(r.id, { reference: 'UTR12345678' });
    expect(res.status).toBe(200);
    expect((await PaymentRequest.findById(r.id).lean()).payment.proofCheck).toBeNull();
  });
});
