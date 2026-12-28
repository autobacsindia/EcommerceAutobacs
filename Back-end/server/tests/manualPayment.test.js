/**
 * Accounts' "Add payment" on the Paid list (owner 2026-12-15): money that already left
 * the company outside the panel (bank / UPI / cash / cheque / card), recorded by hand.
 *
 * Invariants: accounts or admin only; server checks every figure; a double click is
 * one record; a UTR is never recorded twice nor taken from Razorpay; nothing in
 * Razorpay or on the linked order changes; it shows in the Paid list like any paid
 * record, tagged "manually added" with who and when; it is audit-logged and can be
 * corrected later with a reason (editPayment), never turned into a Razorpay payment.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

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
const { default: PaymentProofClaim } = await import('../models/PaymentProofClaim.js');
const { default: CourierPartner } = await import('../models/CourierPartner.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: paymentRequestRepository } = await import('../repositories/paymentRequestRepository.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
const JPEG2 = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 2)]);
const shot = (buffer = JPEG) => [{ field: 'proof', buffer, name: 'transfer.jpg', type: 'image/jpeg' }];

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
    json: (url, body) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    form: (url, fields = {}, files = [], method = 'post') => {
      let r = agent[method](`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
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
  const user = (await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) })).toObject();
  return { user, session: await signIn(email) };
};
const staff = (team) => ({ team, isHead: false, active: true });
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();

describe('Accounts adds a payment made outside the panel (owner 2026-12-15)', () => {
  beforeAll(async () => { await dbHandler.connect(); await Promise.all([PaymentRequest.init(), PaymentProofClaim.init(), Payment.init()]); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); process.env.PAY_PROOF_CHECK = 'off'; await dbHandler.clearDatabase(); });

  let admin, accounts, ops;
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    ops = await makeUser('Omar', 'staff', staff('operations'));
  });

  let k = 0;
  const fields = (over = {}) => {
    k += 1;
    return {
      team: 'operations', category: 'other', amount: 12500, method: 'bank', transactionAt: hoursAgo(3),
      reference: `UTR4455${String(k).padStart(5, '0')}`, description: 'Paid Bosch Distributors for bumper',
      payee: { name: 'Bosch Distributors' }, paidFrom: 'HDFC current', paidBy: 'Rahul', clientId: `manual-${k}-abcdef`, ...over,
    };
  };
  const add = (s, over = {}, files = shot()) => s.form('/payment-requests/manual', fields(over), files);

  test('happy path: born paid, tagged manually added, audit-logged, no Razorpay record', async () => {
    const res = await add(accounts.session);
    expect(res.status).toBe(201);
    const r = res.body.request;
    expect(r).toMatchObject({ status: 'paid', kind: 'expense', team: 'operations', amount: 12500, currency: 'INR' });
    expect(r.payment).toMatchObject({ method: 'bank', paidByName: 'Anu' });
    expect(r.manual).toMatchObject({ addedByName: 'Anu', paidFrom: 'HDFC current', paidBy: 'Rahul', relatedPayment: null });
    expect(r.manual.addedAt).toBeTruthy();
    expect(r.files.filter((f) => f.kind === 'proof')).toHaveLength(1);
    // Accounts may correct it later (reason + history), like any paid record.
    expect(r.can.editPayment).toBe(true);
    expect(await Payment.countDocuments()).toBe(0);
    const claim = await PaymentProofClaim.findOne({ key: `utr:${r.payment.reference}` }).lean();
    expect(claim?.label).toBe(r.number);
    const audit = await AuditLog.findOne({ resourceId: r.id }).lean();
    expect(audit).toBeTruthy();
  });

  test('admin may add one too; any other team is refused (403)', async () => {
    expect((await add(admin.session)).status).toBe(201);
    const res = await add(ops.session);
    expect(res.status).toBe(403);
    expect(await PaymentRequest.countDocuments({ requestedBy: ops.user._id })).toBe(0);
  });

  test('double submit (same clientId) makes one record', async () => {
    const f = fields();
    const [a, b] = await Promise.all([
      accounts.session.form('/payment-requests/manual', f, shot()),
      accounts.session.form('/payment-requests/manual', f, shot()),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 201]);
    expect(a.body.request.id).toBe(b.body.request.id);
    expect(await PaymentRequest.countDocuments({ 'manual.addedBy': accounts.user._id })).toBe(1);
  });

  test('a repeat that passes the "seen" check after the first save landed gets that record, not "UTR already used"', async () => {
    const f = fields();
    const first = await accounts.session.form('/payment-requests/manual', f, shot());
    expect(first.status).toBe(201);
    // The race, made certain: the repeat looked before the first save was visible.
    const look = jest.spyOn(paymentRequestRepository, 'findByClientId').mockResolvedValueOnce(null);
    try {
      const again = await accounts.session.form('/payment-requests/manual', f, shot());
      expect(look).toHaveBeenCalledTimes(2);
      expect(again.status).toBe(201);
      expect(again.body.request.id).toBe(first.body.request.id);
    } finally { look.mockRestore(); }
    expect(await PaymentRequest.countDocuments({ 'manual.addedBy': accounts.user._id })).toBe(1);

    // A different save with that UTR is still refused.
    const other = await add(accounts.session, { reference: f.reference }, shot(JPEG2));
    expect(other.status).toBe(409);
    expect(other.body.message).toMatch(/already used/);
  });

  test('the same UTR cannot be recorded twice — sequentially or at the same moment', async () => {
    const first = await add(accounts.session, { reference: 'HDFC00012345' });
    expect(first.status).toBe(201);
    const again = await add(accounts.session, { reference: 'hdfc 0001-2345' });
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/already used/);

    const [a, b] = await Promise.all([
      add(accounts.session, { reference: 'ICIC99887766' }),
      add(admin.session, { reference: 'ICIC99887766' }, shot(JPEG2)),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await PaymentRequest.countDocuments({ 'payment.reference': 'ICIC99887766' })).toBe(1);
  });

  test('a UTR already on a normally paid request is refused', async () => {
    await PaymentRequest.create({
      number: 'PR-9001', kind: 'expense', status: 'paid', team: 'operations', requestedBy: ops.user._id, requestedByName: 'Omar', amount: 500,
      category: 'other', payment: { method: 'upi', reference: 'UPIREF778899', paidAt: new Date() },
    });
    const res = await add(accounts.session, { reference: 'UPIREF778899', method: 'upi' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/PR-9001/);
  });

  test('Razorpay is never touched: its method, its IDs and a reference we hold from it are refused', async () => {
    expect((await add(accounts.session, { method: 'razorpay' })).status).toBe(400);
    const shaped = await add(accounts.session, { reference: 'pay_N3xYzAbCdEf123' });
    expect(shaped.status).toBe(409);
    expect(shaped.body.message).toMatch(/Razorpay/);
    await Payment.create({
      order: new mongoose.Types.ObjectId(), user: ops.user._id, amount: 999, paymentMethod: 'upi', paymentGateway: 'razorpay',
      transactionId: 'RZPTXN5566778', gatewayPaymentId: 'GATEWAY5566778',
    });
    for (const ref of ['RZPTXN5566778', 'GATEWAY5566778']) {
      const res = await add(accounts.session, { reference: ref });
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/Razorpay/);
    }
    expect(await PaymentRequest.countDocuments({ 'manual.addedAt': { $exists: true } })).toBe(0);
  });

  test.each([
    ['zero amount', { amount: 0 }, /at least ₹1/],
    ['negative amount', { amount: -50 }, /at least ₹1/],
    ['absurd amount', { amount: 999999999 }, /too large/],
    ['not a number', { amount: 'abc' }, /at least ₹1/],
    ['no date', { transactionAt: '' }, /date and time/],
    ['bad date', { transactionAt: 'yesterday-ish' }, /valid transaction date/],
    ['future date', { transactionAt: new Date(Date.now() + 864e5).toISOString() }, /future/],
    ['over a year ago', { transactionAt: new Date(Date.now() - 400 * 864e5).toISOString() }, /more than a year/],
    ['no method', { method: '' }, /how it was paid/],
    ['bank with no UTR', { reference: '' }, /UTR/],
    ['cheque with no number', { method: 'cheque', reference: '' }, /cheque number/],
    ['foreign currency', { currency: 'USD' }, /rupee/],
    ['no payee', { payee: {} }, /who was paid/],
    ['unknown related payment', { relatedPayment: 'PR-7777' }, /not found/],
  ])('refuses %s with a 400 and saves nothing', async (_name, over, msg) => {
    const res = await add(accounts.session, over);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(msg);
    expect(await PaymentRequest.countDocuments()).toBe(0);
    expect(await PaymentProofClaim.countDocuments()).toBe(0);
    expect(stored.size).toBe(0);
  });

  test('cash with no screenshot needs a note saying why; then it is saved without a reference', async () => {
    const bare = await add(accounts.session, { method: 'cash', reference: '', description: '' }, []);
    expect(bare.status).toBe(400);
    expect(bare.body.message).toMatch(/screenshot/);
    const ok = await add(accounts.session, { method: 'cash', reference: '', description: 'Paid in cash at the shop, no receipt' }, []);
    expect(ok.status).toBe(201);
    expect(ok.body.request.payment).toMatchObject({ method: 'cash', reference: '' });
  });

  test('a related payment is linked as information only — it is not changed', async () => {
    const other = await PaymentRequest.create({
      number: 'PR-0412', kind: 'expense', status: 'approved', team: 'operations', requestedBy: ops.user._id, requestedByName: 'Omar', amount: 12500, category: 'other',
    });
    const res = await add(accounts.session, { relatedPayment: 'pr-0412' });
    expect(res.status).toBe(201);
    expect(res.body.request.manual.relatedPayment).toEqual({ id: String(other._id), number: 'PR-0412' });
    expect((await PaymentRequest.findById(other._id).lean()).status).toBe('approved');
  });

  test('shows in the Paid list like any paid record, with the manual tag', async () => {
    const res = await add(accounts.session);
    const list = await accounts.session.get('/payment-requests?status=paid');
    expect(list.status).toBe(200);
    const row = list.body.requests.find((x) => x.id === res.body.request.id);
    expect(row).toBeTruthy();
    expect(row.statusLabel).toBe(res.body.request.statusLabel);
    expect(row.manual.addedByName).toBe('Anu');
    // Filterable by the new methods like the old ones.
    await add(accounts.session, { method: 'cheque', reference: '004512' });
    const cheques = await accounts.session.get('/payment-requests?status=paid&method=cheque');
    expect(cheques.body.requests).toHaveLength(1);
  });

  test('the Razorpay lookup reads by index, never a full scan of payments', async () => {
    const { gatewayPaymentIdFilter } = await import('../repositories/paymentRepository.js');
    const ref = 'HDFC00012345';
    const plan = await Payment.find({ $or: [gatewayPaymentIdFilter(ref), { transactionId: ref }] }).select('_id').explain('queryPlanner');
    const text = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(text).not.toMatch(/COLLSCAN/);
    expect(text).toMatch(/IXSCAN/);
  });

  test('a manual entry can be corrected with a reason, but never into a Razorpay payment', async () => {
    const r = (await add(accounts.session)).body.request;
    const toRzp = await accounts.session.form(`/payment-requests/${r.id}/payment`, { method: 'razorpay', reason: 'try' }, [], 'put');
    expect(toRzp.status).toBe(400);
    const rzpRef = await accounts.session.form(`/payment-requests/${r.id}/payment`, { reference: 'pay_N3xYzAbCdEf123', reason: 'typo' }, [], 'put');
    expect(rzpRef.status).toBe(409);
    const ok = await accounts.session.form(`/payment-requests/${r.id}/payment`, { reference: 'HDFC55554444', reason: 'UTR typo' }, [], 'put');
    expect(ok.status).toBe(200);
    expect(ok.body.request.payment.reference).toBe('HDFC55554444');
    expect(ok.body.request.manual.addedByName).toBe('Anu');
  });

  describe('paid to a saved courier partner (owner 2026-12-28)', () => {
    let dtdc;
    beforeEach(async () => {
      const made = await ops.session.json('/courier-partners', { name: 'DTDC Express', phone: '9876500011', payment: { method: 'upi', upiId: 'dtdc@okhdfc' } });
      expect(made.status).toBe(201);
      dtdc = made.body.partner;
    });
    const toCourier = (over = {}) => ({ courierPartnerId: dtdc.id, category: '', payee: {}, description: '', ...over });
    const totals = async () => (await accounts.session.get(`/courier-partners/${dtdc.id}`)).body.partner.totals;

    test('saved as a courier payment and counted once in what that partner was paid', async () => {
      const res = await add(accounts.session, toCourier({ amount: 850, payee: { name: 'Someone Else' }, category: 'other' }));
      expect(res.status).toBe(201);
      expect(res.body.request).toMatchObject({ status: 'paid', category: 'courier_partner', courierPartner: { id: dtdc.id }, amount: 850 });
      expect(res.body.request.payee.name).toBe('DTDC Express');
      const saved = await PaymentRequest.findById(res.body.request.id).lean();
      expect(saved.supplier).toBeFalsy();
      expect(saved.payee.upiId).toBeFalsy(); // nothing left to pay
      expect(await totals()).toMatchObject({ paid: 850, outstanding: 0, pendingCount: 0 });
      const list = await accounts.session.get(`/courier-partners/payments?tab=paid&partner=${dtdc.id}`);
      expect(list.body.requests.map((r) => r.id)).toEqual([res.body.request.id]);
    });

    test('a double click is one record, and one amount in the total', async () => {
      const f = fields(toCourier({ amount: 850 }));
      const [a, b] = await Promise.all([1, 2].map(() => accounts.session.form('/payment-requests/manual', f, shot())));
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.request.id).toBe(b.body.request.id);
      expect((await totals()).paid).toBe(850);
    });

    test('a UTR or screenshot the team already recorded for the courier is refused', async () => {
      process.env.PAY_PROOF_CHECK = 'on';
      const theirs = await ops.session.form('/courier-partners/expenses', {
        courierPartnerId: dtdc.id, amount: 850, paid: 'true', method: 'upi', reference: 'UPI5566778899', clientId: 'ops-courier-1',
      }, shot());
      expect(theirs.status).toBe(201);
      const sameRef = await add(accounts.session, toCourier({ amount: 850, reference: 'UPI5566778899' }), shot(JPEG2));
      expect(sameRef.status).toBe(409);
      expect(sameRef.body.message).toMatch(/already used/);
      const sameShot = await add(accounts.session, toCourier({ amount: 850 }), shot());
      expect(sameShot.status).toBe(409);
      expect(sameShot.body.message).toMatch(/screenshot is already used/);
      expect((await totals()).paid).toBe(0);
    });

    test('refused: another team, a supplier as well, an unknown or inactive partner, and anyone but accounts', async () => {
      const team = await add(accounts.session, toCourier({ team: 'marketing' }));
      expect(team.status).toBe(400);
      expect(team.body.message).toMatch(/procurement or operations/);
      const both = await add(accounts.session, toCourier({ supplierId: String(new mongoose.Types.ObjectId()) }));
      expect(both.status).toBe(400);
      expect(both.body.message).toMatch(/not a supplier/);
      expect((await add(accounts.session, toCourier({ courierPartnerId: String(new mongoose.Types.ObjectId()) }))).status).toBe(400);
      expect((await add(accounts.session, toCourier({ courierPartnerId: 'nope' }))).status).toBe(400);
      expect((await add(ops.session, toCourier())).status).toBe(403);
      await CourierPartner.updateOne({ _id: dtdc.id }, { active: false });
      expect((await add(accounts.session, toCourier())).status).toBe(409);
      // Typing the category without picking a partner is still not a courier payment.
      expect((await add(accounts.session, { category: 'courier_partner' })).status).toBe(400);
      expect(await PaymentRequest.countDocuments()).toBe(0);
    });
  });
});
