/**
 * The Procurement head sees every team's payments — and can do nothing new with them
 * (owner, 2026-12-24). Over HTTP: real auth, CSRF and Mongo; storage and queue doubled.
 *
 * What must hold:
 *   - with scope=all the head lists every team's payment; each opens with its files and PDF
 *   - without it their list is their own team's, as before; other people sending
 *     scope=all get exactly what they had
 *   - bank numbers on another team's expense are masked
 *   - payroll (salary, EPF) stays with accounts and the admin: not listed, counted, found or opened
 *   - every write on another team's payment is refused, and changes nothing
 *   - stop being the head (or be switched off) and it is gone on the next request
 *   - pages never repeat or skip; the "all" list walks an index
 */
import { withoutMinimumMargin } from './helpers/marginRule.js';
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
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');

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

const UPI = { name: 'Fuel Station', method: 'upi', upiId: 'fuelstation@okaxis' };
const BANK = { name: 'ARB Supplies', method: 'bank', accountName: 'ARB Supplies Pvt Ltd', accountNumber: '123456789012', ifsc: 'HDFC0001234', bankName: 'HDFC' };
const expense = (s, over = {}, files = [{ field: 'bill', buffer: JPEG, name: 'bill.jpg', type: 'image/jpeg' }]) =>
  s.form('/payment-requests/expenses', { category: 'other', amount: 1250.5, description: 'Diesel for delivery van', payee: UPI, ...over }, files);

const BILL = [{ field: 'bill', buffer: JPEG, name: 'bill.jpg', type: 'image/jpeg' }];
const PROOF = [{ field: 'proof', buffer: JPEG, name: 'proof.jpg', type: 'image/jpeg' }];
const numbers = (res) => res.body.requests.map((r) => r.number).sort();

describe('Procurement head: every payment, view only', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); });

  let admin, accounts, ops, head, buyer, opsHead, theirs, own;
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    ops = await makeUser('Omar', 'staff', staff('operations'));
    opsHead = await makeUser('Olga', 'staff', staff('operations', true));
    head = await makeUser('Hema', 'staff', staff('procurement', true));
    buyer = await makeUser('Priya', 'staff', staff('procurement'));
    theirs = (await expense(ops.session, { payee: BANK }, BILL)).body.request;
    own = (await expense(buyer.session, { description: 'Courier charge' })).body.request;
  });

  it('lists every team with scope=all; the ordinary list stays their own team', async () => {
    const all = await head.session.get('/payment-requests?scope=all');
    expect(all.status).toBe(200);
    expect(numbers(all)).toEqual([theirs.number, own.number].sort());
    expect(all.body.summary.count).toBe(2);
    expect(numbers(await head.session.get('/payment-requests'))).toEqual([own.number]);
    expect(numbers(await head.session.get('/payment-requests?scope=all&team=operations'))).toEqual([theirs.number]);
    expect(numbers(await head.session.get('/payment-requests?scope=all&q=arb'))).toEqual([theirs.number]);
    const choices = await head.session.get('/payment-requests/filter-options?scope=all');
    expect(choices.body.people.map((p) => p.name)).toContain('Omar');
  });

  it('nobody else gains anything from scope=all', async () => {
    expect(numbers(await buyer.session.get('/payment-requests?scope=all'))).toEqual([own.number]);
    expect(numbers(await buyer.session.get('/payment-requests?scope=all&team=operations'))).toEqual([own.number]);
    expect(numbers(await opsHead.session.get('/payment-requests?scope=all'))).toEqual([theirs.number]);
    expect((await buyer.session.get('/payment-requests/filter-options?scope=all')).body.people).toEqual([]);
    for (const url of ['', `/files/${theirs.files[0].id}`, '/slip']) {
      expect((await buyer.session.get(`/payment-requests/${theirs.id}${url}`)).status).toBe(404);
      expect((await opsHead.session.get(`/payment-requests/${own.id}${url}`)).status).toBe(404);
    }
    // Accounts and the admin: as before, with or without it.
    expect(numbers(await accounts.session.get('/payment-requests'))).toHaveLength(2);
    expect(numbers(await admin.session.get('/payment-requests?scope=all'))).toHaveLength(2);
  });

  it('opens the detail, the files and the PDF, with the bank number masked and every action off', async () => {
    const res = await head.session.get(`/payment-requests/${theirs.id}`);
    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ viewOnly: true, payee: { name: 'ARB Supplies', accountNumber: 'XXXXXXXX9012' } });
    expect(JSON.stringify(res.body)).not.toContain(BANK.accountNumber);
    expect(Object.values(res.body.request.can).some(Boolean)).toBe(false);
    const file = await head.session.get(`/payment-requests/${theirs.id}/files/${theirs.files[0].id}`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.headers['cache-control']).toContain('no-store');
    expect((await head.session.get(`/payment-requests/${theirs.id}/slip`)).headers['content-type']).toBe('application/pdf');
    // Their own team's stays workable, as before.
    const mine = (await head.session.get(`/payment-requests/${own.id}`)).body.request;
    expect(mine).toMatchObject({ viewOnly: false, can: { cancel: true, approve: false, pay: false } });
  });

  it('never shows payroll: not listed, counted, searched, filtered or opened', async () => {
    const raised = [];
    for (const [category, team] of [['salary', 'hr'], ['epf', 'accounts']]) {
      raised.push(await PaymentRequest.create({
        number: `PR-9${raised.length}`, kind: 'expense', status: 'approved', team, category, amount: 41234, description: 'Salary 2026-11 — payslip PS-1',
        requestedBy: admin.user._id, requestedByName: 'Owner', payee: { name: 'Staff Person', method: 'upi', upiId: 'person@okaxis' },
        files: [{ kind: 'proof', publicId: 'x', provider: 'r2', bytes: 9, contentType: 'image/jpeg', uploadedBy: admin.user._id }], history: [],
      }));
    }
    for (const q of ['', '&q=salary', '&q=41234', '&q=staff', '&category=salary', '&category=epf', '&team=hr', '&status=approved', '&status=open']) {
      const { body } = await head.session.get(`/payment-requests?scope=all${q}`);
      expect(body.requests.filter((r) => ['salary', 'epf'].includes(r.category))).toEqual([]);
      expect(body.summary.count).toBe(body.requests.length);
    }
    const values = async (s) => (await s.get('/payment-requests/filter-options?scope=all')).body.categories.map((c) => c.value);
    expect(await values(head.session)).not.toEqual(expect.arrayContaining(['salary']));
    expect(await values(head.session)).not.toEqual(expect.arrayContaining(['epf']));
    expect(await values(accounts.session)).toEqual(expect.arrayContaining(['salary', 'epf']));
    for (const r of raised) {
      for (const url of ['', `/files/${r.files[0]._id}`, '/slip']) {
        expect((await head.session.get(`/payment-requests/${r._id}${url}`)).status).toBe(404);
      }
      expect((await accounts.session.get(`/payment-requests/${r._id}`)).status).toBe(200);
    }
    expect((await accounts.session.get('/payment-requests')).body.summary.count).toBe(4);
  });

  it('cannot change another team\'s payment in any way', async () => {
    const at = `/payment-requests/${theirs.id}`;
    const before = await PaymentRequest.findById(theirs.id).lean();
    const tries = [
      () => head.session.post(`${at}/approve`),
      () => head.session.post(`${at}/decline`, { note: 'no thanks' }),
      () => head.session.post(`${at}/hold`, { note: 'wait' }),
      () => head.session.post(`${at}/release`),
      () => head.session.post(`${at}/cancel`),
      () => head.session.post(`${at}/credit`, { useCredit: true }),
      () => head.session.post(`${at}/order`, { orderId: null }),
      () => head.session.post(`${at}/links`, { reference: 'INV-1' }),
      () => head.session.put(at, { reason: 'changed it', amount: 1 }),
      () => head.session.post(`${at}/courier-partner`, { courierPartnerId: String(new mongoose.Types.ObjectId()) }),
      () => head.session.put(`${at}/payment`, { method: 'bank', reason: 'changed it' }),
      () => head.session.form(`${at}/pay`, { method: 'bank', reference: 'UTR1234567' }, PROOF),
      () => head.session.form('/payment-requests/pay-batch', { ids: [theirs.id], expectedTotal: 1250.5, method: 'bank', reference: 'UTR1234567' }, PROOF),
      () => head.session.form('/payment-requests/manual', { team: 'operations', category: 'other', amount: 5, method: 'bank' }, PROOF),
    ];
    for (const attempt of tries) {
      const res = await attempt();
      expect([403, 404]).toContain(res.status);
    }
    expect(await PaymentRequest.findById(theirs.id).lean()).toEqual(before);
    // Nor their own team's money: approving and paying stay with accounts and the admin.
    expect((await head.session.post(`/payment-requests/${own.id}/approve`)).status).toBe(403);
    expect((await head.session.form(`/payment-requests/${own.id}/pay`, { method: 'bank', reference: 'UTR1234567' }, PROOF)).status).toBe(403);
  });

  it('ends at once when they stop being the head, or are switched off', async () => {
    const seen = () => head.session.get(`/payment-requests/${theirs.id}`);
    expect((await seen()).status).toBe(200);
    await User.updateOne({ _id: head.user._id }, { 'staff.isHead': false });
    expect((await seen()).status).toBe(404);
    expect((await head.session.get(`/payment-requests/${theirs.id}/files/${theirs.files[0].id}`)).status).toBe(404);
    expect(numbers(await head.session.get('/payment-requests?scope=all'))).toEqual([own.number]);
    await User.updateOne({ _id: head.user._id }, { 'staff.isHead': true, 'staff.active': false });
    expect((await seen()).status).toBeGreaterThanOrEqual(401);
  });

  it('shows who approved and who paid, and the history oldest first with old and new values', async () => {
    const at = `/payment-requests/${theirs.id}`;
    expect((await ops.session.put(at, { reason: 'Wrong total', amount: 1300 })).status).toBe(200);
    expect((await accounts.session.post(`${at}/approve`)).status).toBe(200);
    expect((await accounts.session.post(`${at}/hold`, { note: 'Bill unclear' })).status).toBe(200);
    expect((await accounts.session.post(`${at}/release`)).status).toBe(200);
    const paid = await admin.session.form(`${at}/pay`, { method: 'bank', reference: 'UTR9988776655', proofReason: 'Checked by hand' }, PROOF);
    expect(paid.status).toBe(200);

    const { request: r } = (await head.session.get(at)).body;
    expect(r.history.map((h) => [h.action, h.byName])).toEqual([
      ['submitted', 'Omar'], ['edited', 'Omar'], ['approved', 'Anu'], ['on_hold', 'Anu'], ['released', 'Anu'], ['paid', 'Owner'],
    ]);
    const times = r.history.map((h) => new Date(h.at).getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(r.edits[0].changes).toEqual([{ field: 'Amount', from: '₹1,250.5', to: '₹1,300' }]);
    expect(r.payment).toMatchObject({ reference: 'UTR9988776655', paidByName: 'Owner' });
    expect(r.payment.transactionAt).toBeTruthy();
    expect(r.files.map((f) => f.kind).sort()).toEqual(['bill', 'proof']);

    const row = (await head.session.get('/payment-requests?scope=all&status=paid')).body.requests[0];
    expect(row.approval).toMatchObject({ byName: 'Anu' });
    expect(row.payment.paidByName).toBe('Owner');
    // Declined payments have no approver; nobody else's rows carry the extra field.
    expect((await accounts.session.get('/payment-requests?status=paid')).body.requests[0]).not.toHaveProperty('approval');
  });

  it('a payment the admin paid straight away names the admin as approver', async () => {
    expect((await admin.session.form(`/payment-requests/${theirs.id}/pay`, { method: 'bank', reference: 'UTR5544332211', proofReason: 'Checked by hand' }, PROOF)).status).toBe(200);
    const row = (await head.session.get('/payment-requests?scope=all&status=paid')).body.requests[0];
    expect(row.approval.byName).toBe('Owner');
  });

  it('every kind of payment is in the one list, page after page, none twice, none missing', async () => {
    await PaymentRequest.deleteMany({});
    const kinds = [
      { kind: 'supplier', category: 'supplier', team: 'procurement' }, { kind: 'expense', category: 'courier', team: 'operations' },
      { kind: 'expense', category: 'custom', team: 'accounts' }, { kind: 'expense', category: 'subscription', team: 'marketing' },
      { kind: 'expense', category: 'reimbursement', team: 'sales' },
    ];
    const statuses = ['submitted', 'approved', 'on_hold', 'paid', 'declined', 'cancelled'];
    const same = new Date('2026-12-01T06:00:00Z'); // ties on purpose
    await PaymentRequest.collection.insertMany(Array.from({ length: 60 }, (_, i) => ({
      number: `PR-${1000 + i}`, status: statuses[i % 6], ...kinds[i % 5], requestedBy: ops.user._id, requestedByName: 'Omar', amount: 100 + i,
      payee: { name: 'X' }, files: [], history: [], payment: {}, createdAt: same, updatedAt: same,
    })));
    const got = [];
    let cursor = '';
    let pages = 0;
    do {
      const { body } = await head.session.get(`/payment-requests?scope=all${cursor ? `&cursor=${cursor}` : ''}`);
      expect(body.requests.length).toBeLessThanOrEqual(25);
      got.push(...body.requests);
      cursor = body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(new Set(got.map((r) => r.number)).size).toBe(60);
    expect(got).toHaveLength(60);
    expect(new Set(got.map((r) => r.category))).toEqual(new Set(kinds.map((k) => k.category)));
  });

  it('the "all" list walks existing indexes: no full read, no sort in memory', async () => {
    await PaymentRequest.syncIndexes();
    // Enough rows, spread over statuses and teams, for the planner to have a real choice.
    const t0 = Date.UTC(2026, 0, 1);
    const all = ['paid', 'paid', 'paid', 'paid', 'submitted', 'approved', 'on_hold', 'declined', 'cancelled'];
    await PaymentRequest.collection.insertMany(Array.from({ length: 3000 }, (_, i) => ({
      number: `PX-${i}`, kind: 'expense', status: all[i % all.length], team: ['marketing', 'operations', 'sales'][i % 3],
      requestedBy: new mongoose.Types.ObjectId(), requestedByName: 'x', amount: 100 + ((i * 7919) % 50000), category: 'fuel',
      payee: { name: 'x' }, files: [], history: [], payment: {}, createdAt: new Date(t0 + i * 60_000), updatedAt: new Date(),
    })));
    const { listQuery } = await import('../services/paymentRequestService.js');
    const plan = async (f, sort) => JSON.stringify((await PaymentRequest.find(listQuery(head.user, { scope: 'all', ...f })).sort(sort).limit(26).explain('queryPlanner')).queryPlanner.winningPlan);
    for (const [f, sort, index] of [
      [{}, { createdAt: -1, _id: -1 }, 'payment_request_status'],
      [{}, { amount: -1, _id: -1 }, 'payment_request_status_amount'],
      [{ team: 'operations' }, { createdAt: -1, _id: -1 }, 'payment_request_team'],
    ]) {
      const p = await plan(f, sort);
      expect(p).toContain(`"indexName":"${index}"`);
      expect(p).not.toContain('COLLSCAN');
      expect(p).not.toContain('"stage":"SORT"');
    }
  });
});
