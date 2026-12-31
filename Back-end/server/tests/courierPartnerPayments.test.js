/**
 * Courier partners and paying them (routes/courierPartners.js, POST /payment-requests/pay-batch).
 * Owner, 2026-12-15: kept apart from suppliers, the same record → approve → pay steps.
 *
 * What must hold:
 *   - procurement, operations and the admin manage partners; accounts only views; others 403
 *   - a courier payment copies its partner's pay details; it is in rupees, needs details,
 *     and only procurement / operations (or the admin for them) record one
 *   - accounts approves; only the admin pays
 *   - the admin pays all of a partner's approved payments in ONE transfer: every one is
 *     marked paid with the same transaction, and the server's total must match
 *   - the same Pay click twice (double click, retry, two at once) records one payment
 *   - a payment paid / held / changed in between refuses the whole transfer
 *   - supplier and courier payments are never paid together, nor two partners at once
 *   - nothing ticked → 400
 */
import crypto from 'node:crypto';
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
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: paymentRequestRepository } = await import('../repositories/paymentRequestRepository.js');
const { default: Supplier } = await import('../models/Supplier.js');
const { default: ChatMessage } = await import('../models/ChatMessage.js');
const { default: ChatChannel } = await import('../models/ChatChannel.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');
const wf = await import('../services/teamWorkflowService.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 32)]);
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };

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
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    formPut: (url, fields = {}, files = []) => {
      let r = agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      for (const f of files) r = r.attach(f.field, f.buffer, { filename: f.name, contentType: f.type });
      return r;
    },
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
const staff = (team, isHead = false) => ({ team, isHead, active: true });

describe('Courier partner payments', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); });

  let admin, accounts, procurement, operations, sales;
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    procurement = await makeUser('Aromal', 'staff', staff('procurement'));
    operations = await makeUser('Omana', 'staff', staff('operations'));
    sales = await makeUser('Sana', 'staff', staff('sales'));
  });

  const DELHIVERY = {
    name: 'Delhivery', contactPerson: 'Rahul', phone: '9800000011',
    payment: { method: 'bank', accountName: 'Delhivery Ltd', accountNumber: '501000123456', ifsc: 'HDFC0000001', bankName: 'HDFC' },
  };
  const DTDC = { name: 'DTDC', phone: '9800000012', payment: { method: 'upi', upiId: 'dtdc@okhdfc' } };
  const addPartner = async (who = procurement, body = DELHIVERY) => {
    const res = await who.session.post('/courier-partners', body);
    expect(res.status).toBe(201);
    return res.body.partner;
  };
  const record = (who, partnerId, amount, fields = {}) => who.session.form(`/courier-partners/${partnerId}/payments`,
    { amount, description: 'Pickups, week 1', ...fields },
    [{ field: 'bill', buffer: PDF, name: 'invoice.pdf', type: 'application/pdf' }]);
  const recordOk = async (who, partnerId, amount, fields) => {
    const res = await record(who, partnerId, amount, fields);
    expect(res.status).toBe(201);
    return res.body.request;
  };
  const approve = async (id) => {
    const res = await accounts.session.post(`/payment-requests/${id}/approve`, {});
    expect(res.status).toBe(200);
    return res.body.request;
  };
  const pay = (ids, expectedTotal, extra = {}) => admin.session.form('/payment-requests/pay-batch',
    { ids, expectedTotal, method: 'bank', reference: 'UTR3000', ...extra },
    [{ field: 'proof', buffer: JPEG, name: 'transfer.jpg', type: 'image/jpeg' }]);

  /** Delhivery owes ₹850 + ₹1,200 + ₹950 = ₹3,000, all approved. */
  async function threeApproved() {
    const p = await addPartner();
    const rows = [];
    for (const amount of [850, 1200, 950]) rows.push(await approve((await recordOk(operations, p.id, amount)).id));
    return { p, rows, ids: rows.map((r) => r.id) };
  }

  describe('who may do what', () => {
    it('procurement, operations and the admin add and edit partners; accounts views; others are refused', async () => {
      const p = await addPartner(procurement);
      await addPartner(operations, DTDC);
      expect((await admin.session.post('/courier-partners', { ...DTDC, name: 'Blue Dart' })).status).toBe(201);
      expect((await accounts.session.post('/courier-partners', { ...DTDC, name: 'Xpress' })).status).toBe(403);
      expect((await sales.session.post('/courier-partners', { ...DTDC, name: 'Xpress' })).status).toBe(403);
      expect((await operations.session.put(`/courier-partners/${p.id}`, { ...DELHIVERY, contactPerson: 'Anil' })).status).toBe(200);
      // Accounts corrects a partner too (owner 2026-12-15), only with a reason; never adds one.
      expect((await accounts.session.put(`/courier-partners/${p.id}`, DELHIVERY)).status).toBe(400);
      expect((await sales.session.put(`/courier-partners/${p.id}`, { ...DELHIVERY, reason: 'x x x' })).status).toBe(403);
      const list = await accounts.session.get('/courier-partners');
      expect(list.status).toBe(200);
      expect(list.body.partners.map((x) => x.name).sort()).toEqual(['Blue Dart', 'DTDC', 'Delhivery']);
      // Accounts sees the last 4 only in the list; the editors see the number.
      const d = list.body.partners.find((x) => x.name === 'Delhivery');
      expect(d.payment.accountNumber).toBe('');
      expect(d.payment.accountMasked).toMatch(/3456$/);
      expect((await sales.session.get('/courier-partners')).status).toBe(403);
      expect((await sales.session.get('/courier-partners/payments')).status).toBe(403);
      expect((await sales.session.get('/courier-partners/to-pay')).status).toBe(403);
      expect((await procurement.session.get('/courier-partners/to-pay')).status).toBe(403);
    });

    it.each(['procurement', 'operations', 'accounts', 'admin'])('%s edits from the list with the account number left empty: the saved number is kept', async (who) => {
      const p = await addPartner();
      const { session } = { procurement, operations, accounts, admin }[who];
      const res = await session.put(`/courier-partners/${p.id}`, { ...DELHIVERY, contactPerson: 'Anil', payment: { ...DELHIVERY.payment, accountNumber: '' }, reason: 'New contact' });
      expect(res.status).toBe(200);
      expect(res.body.partner).toMatchObject({ contactPerson: 'Anil', bankChangedAt: null });
      const r = await recordOk(operations, p.id, 850);
      expect((await PaymentRequest.findById(r.id).lean()).payee.accountNumber).toBe('501000123456');
    });

    it('a duplicate name is refused (any case or spacing)', async () => {
      await addPartner();
      const res = await operations.session.post('/courier-partners', { ...DELHIVERY, name: '  delhivery ' });
      expect(res.status).toBe(409);
    });

    it('only procurement / operations record a payment; accounts approves; only the admin pays', async () => {
      const p = await addPartner();
      expect((await record(sales, p.id, 500)).status).toBe(403);
      expect((await record(accounts, p.id, 500)).status).toBe(403);
      const r = await recordOk(procurement, p.id, 500);
      expect((await procurement.session.post(`/payment-requests/${r.id}/approve`, {})).status).toBe(403);
      await approve(r.id);
      expect((await accounts.session.form('/payment-requests/pay-batch', { ids: [r.id], expectedTotal: 500, method: 'bank' })).status).toBe(403);
      expect((await pay([r.id], 500)).status).toBe(200);
    });
  });

  describe('recording a payment', () => {
    it('copies the partner\'s pay details (anything typed is ignored) and is a courier payment, not a supplier one', async () => {
      const p = await addPartner();
      const r = await recordOk(operations, p.id, 850, { payee: JSON.stringify({ name: 'Someone', method: 'upi', upiId: 'x@ok' }), supplierId: new mongoose.Types.ObjectId().toString() });
      expect(r).toMatchObject({ kind: 'expense', status: 'submitted', amount: 850, category: 'courier_partner', categoryLabel: 'Courier partner payment', courierPartner: { id: p.id }, supplier: null, team: 'operations' });
      const raw = await PaymentRequest.findById(r.id).lean();
      expect(raw.payee).toMatchObject({ name: 'Delhivery', method: 'bank', accountNumber: '501000123456', ifsc: 'HDFC0000001' });
      expect(raw.supplier).toBeNull();
      // Never in the supplier pay-together view.
      await approve(r.id);
      expect((await admin.session.get('/payment-requests/to-pay/suppliers')).body.groups).toEqual([]);
    });

    it('validates: amount, details, an unknown or inactive partner, a foreign currency', async () => {
      const p = await addPartner();
      expect((await record(operations, p.id, 0)).status).toBe(400);
      expect((await record(operations, p.id, -5)).status).toBe(400);
      expect((await record(operations, p.id, 'abc')).status).toBe(400);
      expect((await record(operations, p.id, 500, { description: '' })).status).toBe(400);
      expect((await record(operations, new mongoose.Types.ObjectId().toString(), 500)).status).toBe(400);
      expect((await record(operations, 'not-an-id', 500)).status).toBe(400);
      // The general expense form cannot send another currency on a courier payment either.
      const viaExpense = await operations.session.form('/payment-requests/expenses', {
        courierPartnerId: p.id, amount: 10, currency: 'USD', foreignAmount: 10, description: 'x pickups',
      });
      expect(viaExpense.status).toBe(400);
      expect((await operations.session.post(`/courier-partners/${p.id}/active`, { active: false })).status).toBe(200);
      expect((await record(operations, p.id, 500)).status).toBe(409);
    });

    it('a double-submitted record (same clientId) is saved once', async () => {
      const p = await addPartner();
      const a = await recordOk(operations, p.id, 700, { clientId: 'courier-form-1' });
      const b = await recordOk(operations, p.id, 700, { clientId: 'courier-form-1' });
      expect(b.id).toBe(a.id);
      expect(await PaymentRequest.countDocuments({ courierPartner: p.id })).toBe(1);
    });

    it('its courier partner cannot be changed by an edit', async () => {
      const p = await addPartner();
      const r = await recordOk(operations, p.id, 700);
      const res = await operations.session.formPut(`/payment-requests/${r.id}`, { reason: 'wrong one', category: 'fuel' });
      expect(res.status).toBe(409);
      const ok = await operations.session.formPut(`/payment-requests/${r.id}`, { reason: 'typo', amount: 750 });
      expect(ok.status).toBe(200);
      expect(ok.body.request.amount).toBe(750);
    });
  });

  describe('accounts: pending vs completed, and totals per partner', () => {
    it('lists courier payments by tab and shows each partner\'s outstanding total', async () => {
      const { p, ids } = await threeApproved();
      const waiting = await recordOk(procurement, p.id, 400); // not approved yet
      await pay([ids[0]], 850);
      const pending = await accounts.session.get('/courier-partners/payments?tab=pending');
      expect(pending.status).toBe(200);
      expect(pending.body.requests.map((r) => r.id).sort()).toEqual([ids[1], ids[2], waiting.id].sort());
      const paid = await accounts.session.get(`/courier-partners/payments?tab=paid&partner=${p.id}`);
      expect(paid.body.requests.map((r) => r.id)).toEqual([ids[0]]);
      const list = await accounts.session.get('/courier-partners');
      expect(list.body.partners[0].totals).toEqual({ waiting: 400, approved: 2150, onHold: 0, outstanding: 2550, paid: 850, pendingCount: 3, checking: 0 });
      // Operations sees its own team's courier payments, not procurement's.
      const ops = await operations.session.get('/courier-partners/payments?tab=all');
      expect(ops.body.requests.every((r) => r.team === 'operations')).toBe(true);
      expect(ops.body.requests.map((r) => r.id)).not.toContain(waiting.id);
    });

    it('pages with a cursor', async () => {
      const p = await addPartner();
      await PaymentRequest.insertMany(Array.from({ length: 30 }, (_, i) => ({
        number: `PR-T${i}`, kind: 'expense', category: 'courier_partner', status: 'submitted', team: 'operations',
        requestedBy: operations.user._id, requestedByName: 'Omana', amount: 100 + i, payee: { name: 'Delhivery' },
        courierPartner: p.id, createdAt: new Date(Date.now() - i * 60000),
      })));
      const first = await accounts.session.get('/courier-partners/payments');
      expect(first.body.requests).toHaveLength(25);
      expect(first.body.nextCursor).toBeTruthy();
      const second = await accounts.session.get(`/courier-partners/payments?cursor=${encodeURIComponent(first.body.nextCursor)}`);
      expect(second.body.requests).toHaveLength(5);
      const all = new Set([...first.body.requests, ...second.body.requests].map((r) => r.id));
      expect(all.size).toBe(30);
    });
  });

  describe('admin: pay a partner in one transfer', () => {
    it('shows the partner\'s total, then pays all three in one transaction with one history record each', async () => {
      const { p, ids } = await threeApproved();
      const groups = await admin.session.get('/courier-partners/to-pay');
      expect(groups.status).toBe(200);
      expect(groups.body.groups).toEqual([expect.objectContaining({ id: p.id, name: 'Delhivery', count: 3, total: 3000, oneTransfer: true })]);
      const one = await admin.session.get(`/courier-partners/to-pay/${p.id}`);
      expect(one.body.group.total).toBe(3000);
      expect(one.body.group.requests).toHaveLength(3);

      const res = await pay(ids, 3000, { batchKey: 'click-aaaa-0001' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ total: 3000, count: 3 });
      const rows = await PaymentRequest.find({ _id: { $in: ids } }).lean();
      expect(rows.every((r) => r.status === 'paid')).toBe(true);
      expect(new Set(rows.map((r) => r.payment.batch)).size).toBe(1);
      expect(rows.every((r) => r.payment.reference === 'UTR3000' && r.payment.batchKey === 'click-aaaa-0001')).toBe(true);
      for (const r of rows) expect(r.history.filter((h) => h.action === 'paid')).toHaveLength(1);
      expect((await admin.session.get('/courier-partners/to-pay')).body.groups).toEqual([]);
    });

    it('the same Pay click twice (double click / retry) records one payment and answers the same', async () => {
      const { ids } = await threeApproved();
      const first = await pay(ids, 3000, { batchKey: 'click-bbbb-0002' });
      const again = await pay(ids, 3000, { batchKey: 'click-bbbb-0002' });
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ batch: first.body.batch, total: 3000, count: 3, replayed: true });
      const rows = await PaymentRequest.find({ _id: { $in: ids } }).lean();
      for (const r of rows) expect(r.history.filter((h) => h.action === 'paid')).toHaveLength(1);
      // A different click on already-paid payments is refused, not paid again.
      expect((await pay(ids, 3000, { batchKey: 'click-cccc-0003' })).status).toBe(409);
    });

    it('two copies of the same click at once: one payment, both answered with it', async () => {
      const { ids } = await threeApproved();
      const [a, b] = await Promise.all([pay(ids, 3000, { batchKey: 'click-dddd-0004' }), pay(ids, 3000, { batchKey: 'click-dddd-0004' })]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.body.batch).toBe(b.body.batch);
      const rows = await PaymentRequest.find({ _id: { $in: ids } }).lean();
      expect(new Set(rows.map((r) => r.payment.batch)).size).toBe(1);
      for (const r of rows) expect(r.history.filter((h) => h.action === 'paid')).toHaveLength(1);
    });

    it('a payment paid in between refuses the whole transfer; nothing else is marked paid', async () => {
      const { ids } = await threeApproved();
      expect((await pay([ids[1]], 1200)).status).toBe(200); // paid on its own meanwhile
      const res = await pay(ids, 3000, { batchKey: 'click-eeee-0005' });
      expect(res.status).toBe(409);
      const rows = await PaymentRequest.find({ _id: { $in: [ids[0], ids[2]] } }).lean();
      expect(rows.every((r) => r.status === 'approved')).toBe(true);
    });

    it('a held payment, or a total that no longer matches, refuses the transfer', async () => {
      const { ids } = await threeApproved();
      expect((await accounts.session.post(`/payment-requests/${ids[2]}/hold`, { note: 'bill queried' })).status).toBe(200);
      expect((await pay(ids, 3000)).status).toBe(409);
      // The client says ₹3,000 but the two still approved add up to ₹2,050: refused.
      expect((await pay([ids[0], ids[1]], 3000)).status).toBe(409);
      expect((await pay([ids[0], ids[1]], 2050)).status).toBe(200);
    });

    it('an amount changed between reading and paying refuses the transfer (pinned)', async () => {
      const { ids } = await threeApproved();
      const repo = (await import('../repositories/paymentRequestRepository.js')).default;
      const original = repo.inTransaction;
      repo.inTransaction = async (fn) => {
        await PaymentRequest.updateOne({ _id: ids[1] }, { $set: { amount: 1300 } });
        return original(fn);
      };
      try {
        expect((await pay(ids, 3000)).status).toBe(409);
      } finally { repo.inTransaction = original; }
      const rows = await PaymentRequest.find({ _id: { $in: ids } }).lean();
      expect(rows.every((r) => r.status === 'approved')).toBe(true);
    });

    it('never pays two partners, or a courier and a supplier, in one transfer', async () => {
      const d = await addPartner();
      const t = await addPartner(operations, { ...DELHIVERY, name: 'Delhivery Kochi' }); // same bank account, other partner
      const a = await approve((await recordOk(operations, d.id, 500)).id);
      const b = await approve((await recordOk(operations, t.id, 600)).id);
      expect((await pay([a.id, b.id], 1100)).status).toBe(400);
      const sup = await procurement.session.post('/suppliers', {
        name: 'RK Popular', phone: '9800000099', payment: { method: 'bank', accountName: 'Delhivery Ltd', accountNumber: '501000123456', ifsc: 'HDFC0000001', bankName: 'HDFC' },
      });
      const e = await procurement.session.form('/payment-requests/expenses', { category: 'dispatch', amount: 300, description: 'Boxes', supplierId: sup.body.supplier.id });
      expect(e.status).toBe(201);
      await approve(e.body.request.id);
      expect((await pay([a.id, e.body.request.id], 800)).status).toBe(400);
    });

    it('nothing ticked, a bad id or a bad click key is refused', async () => {
      const { ids } = await threeApproved();
      expect((await pay([], 0)).status).toBe(400);
      expect((await pay(['nope'], 0)).status).toBe(404);
      expect((await pay(ids, 3000, { batchKey: 'bad key!' })).status).toBe(400);
      expect((await PaymentRequest.find({ _id: { $in: ids } }).lean()).every((r) => r.status === 'approved')).toBe(true);
    });
  });
  describe('paid by their saved QR (owner, 2026-12-15)', () => {
    const QR_A = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 7)]);
    const QR_B = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 9)]);
    const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
    const upQr = (who, id, buffer = QR_A, fields = {}) => who.session.form(`/courier-partners/${id}/qr`, fields,
      [{ field: 'qr', buffer, name: 'qr.jpg', type: 'image/jpeg' }]);
    const qrPartner = async (buffer = QR_A) => {
      const p = await addPartner(operations, { name: 'Local Transport', phone: '9800000013', payment: { method: 'qr' } });
      const res = await upQr(operations, p.id, buffer);
      expect(res.status).toBe(200);
      return res.body.partner;
    };

    it('saves the QR: QR becomes how we pay them; who may upload and see it; photos only', async () => {
      const p = await addPartner(operations, { name: 'Local Transport', payment: { method: 'qr' } });
      expect(p.payment).toMatchObject({ method: 'qr', hasQr: false });
      expect((await upQr(sales, p.id)).status).toBe(403);
      expect((await upQr(accounts, p.id)).status).toBe(400); // accounts gives a reason
      expect((await operations.session.form(`/courier-partners/${p.id}/qr`, {}, [{ field: 'qr', buffer: PDF, name: 'qr.pdf', type: 'application/pdf' }])).status).toBe(400);
      const ok = await upQr(procurement, p.id);
      expect(ok.status).toBe(200);
      expect(ok.body.partner.payment).toMatchObject({ method: 'qr', hasQr: true, upiId: '', accountMasked: '' });
      const img = await accounts.session.get(`/courier-partners/${p.id}/qr`).buffer(true);
      expect(img.status).toBe(200);
      expect(Buffer.compare(img.body, QR_A)).toBe(0);
      expect((await sales.session.get(`/courier-partners/${p.id}/qr`)).status).toBe(403);
      // A bank partner switched to QR: a change of where the money goes.
      const d = await addPartner();
      expect((await upQr(operations, d.id)).body.partner.bankChangedAt).toBeTruthy();
    });

    it('each payment keeps its own copy of the QR; replacing the partner\'s QR never changes a past payment', async () => {
      const p = await qrPartner();
      const r = await recordOk(operations, p.id, 400, { payee: JSON.stringify({ name: 'X', method: 'upi', upiId: 'x@ok' }) });
      const raw = await PaymentRequest.findById(r.id).lean();
      expect(raw.payee).toMatchObject({ name: 'Local Transport', method: 'upi', upiId: '', qrKey: sha(QR_A) });
      const qrFile = raw.files.find((f) => f.kind === 'qr');
      expect(qrFile).toBeTruthy();
      expect(Buffer.compare(stored.get(qrFile.publicId), QR_A)).toBe(0);
      const before = (await mongoose.connection.collection('courierpartners').findOne({})).qr.publicId;
      expect(qrFile.publicId).not.toBe(before);
      expect((await upQr(operations, p.id, QR_B)).status).toBe(200);
      expect(stored.has(before)).toBe(false); // the partner's old picture is gone…
      expect(Buffer.compare(stored.get(qrFile.publicId), QR_A)).toBe(0); // …the payment's copy is not
    });

    it('payments with the same saved QR are paid in one transfer; a different QR, or one swapped by hand, is not', async () => {
      const p = await qrPartner();
      const a = await approve((await recordOk(operations, p.id, 400)).id);
      const b = await approve((await recordOk(operations, p.id, 600)).id);
      const group = await admin.session.get(`/courier-partners/to-pay/${p.id}`);
      expect(group.status).toBe(200);
      expect((await pay([a.id, b.id], 1000, { method: 'upi' })).status).toBe(200);

      const c = await approve((await recordOk(operations, p.id, 300)).id);
      await upQr(operations, p.id, QR_B);
      const d = await approve((await recordOk(operations, p.id, 200)).id);
      expect((await pay([c.id, d.id], 500, { method: 'upi' })).status).toBe(400);

      // Accounts swaps the QR on one payment by hand: it is paid on its own from then on.
      const e = await approve((await recordOk(operations, p.id, 100)).id);
      const eQr = (await PaymentRequest.findById(e.id).lean()).files.find((f) => f.kind === 'qr');
      const swapped = await accounts.session.formPut(`/payment-requests/${e.id}`, { reason: 'new QR', removeFileIds: JSON.stringify([String(eQr._id)]) },
        [{ field: 'qr', buffer: QR_B, name: 'qr.jpg', type: 'image/jpeg' }]);
      expect(swapped.status).toBe(200);
      expect((await PaymentRequest.findById(e.id).lean()).payee.qrKey).toBe('');
      expect((await pay([d.id, e.id], 300, { method: 'upi' })).status).toBe(400);
      // An edit that leaves the pay details alone keeps the saved QR's key.
      await accounts.session.formPut(`/payment-requests/${d.id}`, { reason: 'typo', amount: 250, payee: JSON.stringify({ name: 'Local Transport', method: 'upi', upiId: '', phone: '9800000013' }) });
      expect((await PaymentRequest.findById(d.id).lean()).payee.qrKey).toBe(sha(QR_B));
    });

    it('a qrKey sent by a client is never stored', async () => {
      const res = await procurement.session.form('/payment-requests/expenses', {
        category: 'dispatch', amount: 300, description: 'Boxes', payee: JSON.stringify({ name: 'Shop', method: 'upi', upiId: '', qrKey: sha(QR_A) }),
      });
      expect(res.status).toBe(201);
      expect((await PaymentRequest.findById(res.body.request.id).lean()).payee.qrKey || '').toBe('');
    });

    // Owner, 2026-12-24: "Others" expenses to Raj DTDC could not be paid together.
    describe('moving an ordinary expense under its courier partner', () => {
      const HAND_QR = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 5)]);
      const expense = async (amount, fields = {}, who = operations) => {
        const res = await who.session.form('/payment-requests/expenses', {
          category: 'other', amount, description: 'Shipping charges', payee: JSON.stringify({ name: 'Raj - DTDC', method: 'upi' }), ...fields,
        }, [{ field: 'bill', buffer: PDF, name: 'bill.pdf', type: 'application/pdf' }, { field: 'qr', buffer: HAND_QR, name: 'raj.jpg', type: 'image/jpeg' }]);
        expect(res.status).toBe(201);
        return res.body.request;
      };
      const move = (who, id, courierPartnerId, extra = {}) => who.session.post(`/payment-requests/${id}/courier-partner`, { courierPartnerId, ...extra });

      it('two approved "Others" expenses, moved, are paid in one transfer; amounts and approval stay', async () => {
        const p = await qrPartner();
        const a = await approve((await expense(700)).id);
        const b = await approve((await expense(720)).id);
        // As they were: refused together.
        expect((await pay([a.id, b.id], 1420)).status).toBe(409);
        for (const r of [a, b]) {
          const res = await move(admin, r.id, p.id, { rev: r.rev });
          expect(res.status).toBe(200);
          expect(res.body.request).toMatchObject({ status: 'approved', amount: r.amount, courierPartner: { id: p.id } });
          expect(res.body.request.can.moveToCourier).toBe(false);
        }
        const raw = await PaymentRequest.findById(a.id).lean();
        expect(raw.payee).toMatchObject({ name: 'Local Transport', method: 'upi', qrKey: sha(QR_A) });
        expect(raw.approvedAt).toBeTruthy();
        // The hand-attached QR is gone; the bill stays; the new QR is the partner's own.
        expect(raw.files.map((f) => f.kind).sort()).toEqual(['bill', 'qr']);
        expect(Buffer.compare(stored.get(raw.files.find((f) => f.kind === 'qr').publicId), QR_A)).toBe(0);
        expect([...stored.values()].some((x) => Buffer.compare(x, HAND_QR) === 0)).toBe(false);
        expect(raw.edits).toHaveLength(1);
        const paid = await pay([a.id, b.id], 1420);
        expect(paid.status).toBe(200);
        expect(paid.body).toMatchObject({ total: 1420, count: 2 });
      });

      it('takes the saved details of a bank / UPI partner, whatever the browser sends', async () => {
        const p = await addPartner(operations, DTDC);
        const r = await expense(300);
        const res = await move(operations, r.id, p.id, { payee: { name: 'Thief', method: 'upi', upiId: 'thief@ok' }, amount: 9 });
        expect(res.status).toBe(200);
        const raw = await PaymentRequest.findById(r.id).lean();
        expect(raw).toMatchObject({ amount: 300, status: 'submitted', payee: { name: 'DTDC', upiId: 'dtdc@okhdfc' } });
        expect(raw.files.map((f) => f.kind)).toEqual(['bill']);
      });

      it('a double click moves it once; another partner afterwards is refused', async () => {
        const p = await qrPartner();
        const other = await addPartner(operations, DTDC);
        const r = await expense(500);
        const both = await Promise.all([move(admin, r.id, p.id), move(admin, r.id, p.id)]);
        expect(both.map((x) => x.status)).toEqual([200, 200]);
        const raw = await PaymentRequest.findById(r.id).lean();
        expect(raw.edits).toHaveLength(1);
        expect(raw.files.filter((f) => f.kind === 'qr')).toHaveLength(1);
        expect(stored.has(raw.files.find((f) => f.kind === 'qr').publicId)).toBe(true);
        expect((await move(admin, r.id, other.id)).status).toBe(409);
      });

      it('a Pay screen opened before the move is refused, and nothing is paid', async () => {
        const p = await qrPartner();
        const r = await approve((await expense(700)).id);
        const open = (await admin.session.get(`/payment-requests/${r.id}`)).body.request;
        expect((await move(accounts, r.id, p.id)).status).toBe(200);
        const res = await admin.session.form(`/payment-requests/${r.id}/pay`, { method: 'upi', reference: 'U1', payVersion: open.payVersion },
          [{ field: 'proof', buffer: JPEG, name: 'p.jpg', type: 'image/jpeg' }]);
        expect(res.status).toBe(409);
        expect((await PaymentRequest.findById(r.id).lean()).status).toBe('approved');
      });

      it('refuses who may not, a stale screen, and payments that are not a plain unpaid courier-team expense', async () => {
        const p = await qrPartner();
        const r = await expense(400);
        expect((await move(sales, r.id, p.id)).status).toBe(404); // another team's
        expect((await move(admin, r.id, p.id, { rev: 7 })).status).toBe(409);
        expect((await move(admin, r.id, 'nope')).status).toBe(400);
        // Whoever raised it, only until accounts decides.
        await approve(r.id);
        expect((await move(operations, r.id, p.id)).status).toBe(409);
        // A held one may move and stays held.
        expect((await accounts.session.post(`/payment-requests/${r.id}/hold`, { note: 'funds Friday' })).status).toBe(200);
        expect((await move(accounts, r.id, p.id)).body.request).toMatchObject({ status: 'on_hold', courierPartner: { id: p.id } });
        // Paid, declined, another team's, a foreign bill, a reimbursement.
        const base = await expense(100);
        const as = async (set) => { await PaymentRequest.updateOne({ _id: base.id }, { $set: set }); return (await move(admin, base.id, p.id)).status; };
        expect(await as({ status: 'paid' })).toBe(409);
        expect(await as({ status: 'declined' })).toBe(409);
        expect(await as({ status: 'submitted', team: 'marketing' })).toBe(400);
        expect(await as({ team: 'operations', currency: 'USD' })).toBe(400);
        expect(await as({ currency: 'INR', category: 'reimbursement' })).toBe(400);
        // An inactive partner, or one with no pay details saved.
        await PaymentRequest.updateOne({ _id: base.id }, { $set: { category: 'other' } });
        const bare = await addPartner(operations, { name: 'No Details', payment: { method: 'none' } });
        expect((await move(admin, base.id, bare.id)).status).toBe(409);
        await operations.session.post(`/courier-partners/${p.id}/active`, { active: false });
        expect((await move(admin, base.id, p.id)).status).toBe(409);
      });
    });

    it('a QR partner with no picture yet records payments like "add later" (accounts fills them in)', async () => {
      const p = await addPartner(operations, { name: 'Local Transport', payment: { method: 'qr' } });
      const r = await recordOk(operations, p.id, 400);
      const raw = await PaymentRequest.findById(r.id).lean();
      expect(raw.payee.method).toBe('');
      expect(raw.files.some((f) => f.kind === 'qr')).toBe(false);
    });
  });
});
