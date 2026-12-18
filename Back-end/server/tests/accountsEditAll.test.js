/**
 * Accounts reviews and corrects anyone's entry (owner decision 2026-12-15):
 * payment requests (also once approved), paid payment records, bank transfers
 * (also once confirmed), extra charges, supplier bills, supplier credit entries,
 * suppliers and courier partners. Every Accounts edit needs a reason, is kept as
 * old → new with who and when, and tells whoever entered it. Money is re-checked
 * on the server; a reused UTR is refused; gateway / already-sent money stays locked.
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
const { default: Order } = await import('../models/Order.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: BankTransfer } = await import('../models/BankTransfer.js');
const { default: OrderExtraCharge } = await import('../models/OrderExtraCharge.js');
const { default: SupplierLedgerEntry } = await import('../models/SupplierLedgerEntry.js');
const { default: ChatMessage } = await import('../models/ChatMessage.js');
const { default: PaymentProofClaim } = await import('../models/PaymentProofClaim.js');
const bt = await import('../services/bankTransferService.js');
const extras = await import('../services/orderExtraChargeService.js');
const bills = await import('../services/supplierBillService.js');
const ledger = await import('../services/supplierLedgerService.js');
const suppliers = await import('../services/supplierService.js');
const couriers = await import('../services/courierPartnerService.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const shot = () => ({ buffer: JPEG, originalname: 'transfer.jpg', mimetype: 'image/jpeg' });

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
const staff = (team, isHead = false) => ({ team, isHead, active: true });
const UPI = { name: 'Fuel Station', method: 'upi', upiId: 'fuelstation@okaxis' };
const BANK = { method: 'bank', accountName: 'ARB Supplies Pvt Ltd', accountNumber: '123456789012', ifsc: 'HDFC0001234', bankName: 'HDFC' };
const isoDay = (offset = 0) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
const mentioned = (userId) => ChatMessage.find({ mentions: userId }).lean();

describe('Accounts can review and correct anyone’s entries (owner 2026-12-15)', () => {
  beforeAll(async () => { await dbHandler.connect(); await Promise.all([PaymentRequest.init(), BankTransfer.init(), PaymentProofClaim.init()]); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); process.env.PAY_PROOF_CHECK = 'off'; await dbHandler.clearDatabase(); });

  let admin, accounts, ops, opsMate, procurement, sales, salesMate;
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    ops = await makeUser('Omar', 'staff', staff('operations'));
    opsMate = await makeUser('Mini', 'staff', staff('operations'));
    procurement = await makeUser('Priya', 'staff', staff('procurement'));
    sales = await makeUser('Sam', 'staff', staff('sales'));
    salesMate = await makeUser('Tara', 'staff', staff('sales'));
  });

  // ── Payment requests ──────────────────────────────────────────────────────
  const raised = async (over = {}) => {
    const res = await ops.session.form('/payment-requests/expenses',
      { category: 'other', amount: 1250.5, description: 'Diesel for delivery van', payee: UPI, ...over },
      [{ field: 'bill', buffer: JPEG, name: 'bill.jpg', type: 'image/jpeg' }]);
    expect(res.status).toBe(201);
    return res.body.request;
  };
  const edit = (s, id, body) => s.put(`/payment-requests/${id}`, { reason: 'Bill says ₹1,100', ...body });
  const pay = (id, reference = 'UTR998877665544') => admin.session.form(`/payment-requests/${id}/pay`, { method: 'upi', reference, proofReason: 'Paid from the office phone' });

  describe('payment requests — the permission matrix', () => {
    it('accounts edits anyone’s waiting request; a teammate still cannot', async () => {
      const r = await raised();
      expect((await accounts.session.get(`/payment-requests/${r.id}`)).body.request.can.edit).toBe(true);
      const res = await edit(accounts.session, r.id, { amount: 1100 });
      expect(res.status).toBe(200);
      expect(res.body.request).toMatchObject({ amount: 1100, status: 'submitted' });
      expect((await edit(opsMate.session, r.id, { amount: 1 })).status).toBe(403);
    });

    it('accounts edits an APPROVED request and it stays approved; the requester is still locked out', async () => {
      const r = await raised();
      await accounts.session.post(`/payment-requests/${r.id}/approve`);
      const res = await edit(accounts.session, r.id, { amount: 1100 });
      expect(res.status).toBe(200);
      expect(res.body.request).toMatchObject({ amount: 1100, status: 'approved' });
      const doc = await PaymentRequest.findById(r.id).lean();
      expect(doc.approvedBy).toBeTruthy();
      expect((await edit(ops.session, r.id, { amount: 1 })).status).toBe(403);
    });

    it('nobody edits a paid request’s amount through the request edit', async () => {
      const r = await raised();
      await accounts.session.post(`/payment-requests/${r.id}/approve`);
      expect((await pay(r.id)).status).toBe(200);
      for (const s of [accounts.session, admin.session]) expect((await edit(s, r.id, { amount: 1 })).status).toBe(403);
      expect((await PaymentRequest.findById(r.id).lean()).amount).toBe(1250.5);
    });

    it('an edit by accounts after the admin opened Pay is refused at pay time (pay version pinned)', async () => {
      const r = await raised();
      await accounts.session.post(`/payment-requests/${r.id}/approve`);
      const seen = (await admin.session.get(`/payment-requests/${r.id}`)).body.request;
      await edit(accounts.session, r.id, { amount: 1100 });
      const res = await admin.session.form(`/payment-requests/${r.id}/pay`, { method: 'upi', reference: 'UTR1', payVersion: seen.payVersion, proofReason: 'Paid from phone' });
      expect(res.status).toBe(409);
      expect((await PaymentRequest.findById(r.id).lean()).status).toBe('approved');
    });
  });

  describe('payment requests — audit, tampering, double submit', () => {
    it('keeps who, role, when, why and old → new; the requester is told in chat', async () => {
      const r = await raised();
      await edit(accounts.session, r.id, { amount: 1100, reason: 'Bill total is ₹1,100' });
      const doc = await PaymentRequest.findById(r.id).lean();
      expect(doc.edits).toHaveLength(1);
      expect(doc.edits[0]).toMatchObject({ byName: 'Anu', role: 'accounts', reason: 'Bill total is ₹1,100', fromStatus: 'submitted' });
      expect(doc.edits[0].at).toBeInstanceOf(Date);
      expect(doc.edits[0].changes).toEqual(expect.arrayContaining([{ field: 'Amount', from: '₹1,250.5', to: '₹1,100' }]));
      const told = await mentioned(ops.user._id);
      expect(told.some((m) => /Anu edited/.test(m.text || m.body || ''))).toBe(true);
    });

    it('a reason is required and a tampered amount is refused', async () => {
      const r = await raised();
      expect((await accounts.session.put(`/payment-requests/${r.id}`, { amount: 1100 })).status).toBe(400);
      for (const amount of [-5, 0, 'abc', 1e12]) expect((await edit(accounts.session, r.id, { amount })).status).toBe(400);
      expect((await PaymentRequest.findById(r.id).lean()).amount).toBe(1250.5);
    });

    it('a double-submitted edit by accounts is saved once', async () => {
      const r = await raised();
      const one = await edit(accounts.session, r.id, { amount: 1100, formKey: 'acc-1' });
      const two = await edit(accounts.session, r.id, { amount: 1100, formKey: 'acc-1' });
      expect([one.status, two.status]).toEqual([200, 200]);
      const doc = await PaymentRequest.findById(r.id).lean();
      expect(doc.edits).toHaveLength(1);
      expect(doc.rev).toBe(1);
    });
  });

  describe('paid payment record (UTR, time, screenshots)', () => {
    const paid = async (reference = 'UTR998877665544') => {
      const r = await raised();
      await accounts.session.post(`/payment-requests/${r.id}/approve`);
      expect((await pay(r.id, reference)).status).toBe(200);
      return r;
    };
    const fix = (s, id, body) => s.form(`/payment-requests/${id}/payment`, { method: 'upi', ...body }, [], 'put');

    it('accounts corrects the UTR with a reason; history, audit and the requester see it', async () => {
      const r = await paid();
      expect((await accounts.session.get(`/payment-requests/${r.id}`)).body.request.can.editPayment).toBe(true);
      expect((await fix(accounts.session, r.id, { reference: 'UTR111122223333' })).status).toBe(400); // no reason
      const res = await fix(accounts.session, r.id, { reference: 'UTR111122223333', reason: 'Typed the UTR wrong' });
      expect(res.status).toBe(200);
      const doc = await PaymentRequest.findById(r.id).lean();
      expect(doc.payment.reference).toBe('UTR111122223333');
      expect(doc.history.at(-1)).toMatchObject({ action: 'payment_edited', byName: 'Anu', note: expect.stringMatching(/UTR998877665544 → UTR111122223333.*Reason: Typed the UTR wrong/) });
      expect((await mentioned(ops.user._id)).some((m) => /corrected the payment record/.test(m.text || ''))).toBe(true);
    });

    // Fathima (Accounts head, 2026-12-17): "we couldn't edit the details we already added" — PR-0256,
    // a UPI expense the requester had already edited once before it was approved and paid.
    it('the accounts HEAD corrects a paid UPI payment the requester edited before approval: UTR, time and screenshot', async () => {
      const head = await makeUser('Fathima', 'staff', staff('accounts', true));
      const r = await raised();
      expect((await ops.session.put(`/payment-requests/${r.id}`, { description: 'Diesel for delivery van — Christmas sale', reason: 'Christmas sale added' })).status).toBe(200);
      expect((await head.session.post(`/payment-requests/${r.id}/approve`)).status).toBe(200);
      expect((await pay(r.id, '635098759489')).status).toBe(200);
      const seen = (await head.session.get(`/payment-requests/${r.id}`)).body.request;
      expect(seen.can.editPayment).toBe(true);
      expect(seen.can.edit).toBe(false); // the details stay locked once paid (rule unchanged)
      const at = new Date(Date.now() - 3 * 3600e3);
      at.setUTCSeconds(0, 0);
      const res = await head.session.form(`/payment-requests/${r.id}/payment`,
        { method: 'upi', reference: '635098759490', transactionAt: at.toISOString(), reason: 'UTR and time from the bank statement' },
        [{ field: 'proof', buffer: JPEG, name: 'statement.jpg', type: 'image/jpeg' }], 'put');
      expect(res.status).toBe(200);
      const doc = await PaymentRequest.findById(r.id).lean();
      expect(doc.amount).toBe(1250.5);
      expect(doc.payment).toMatchObject({ method: 'upi', reference: '635098759490' });
      expect(new Date(doc.payment.transactionAt).getTime()).toBe(at.getTime());
      expect(doc.files.filter((f) => f.kind === 'proof')).toHaveLength(1);
      expect(doc.edits).toHaveLength(1); // the requester's earlier edit is kept as it was
      expect(doc.history.at(-1)).toMatchObject({ action: 'payment_edited', byName: 'Fathima', note: expect.stringMatching(/reference 635098759489 → 635098759490.*transaction time.*1 screenshot added.*Reason: UTR and time from the bank statement/) });
      expect((await mentioned(ops.user._id)).some((m) => /corrected the payment record/.test(m.text || ''))).toBe(true);
      // The list (Paid tab) shows the corrected record too.
      const list = (await head.session.get('/payment-requests?status=paid')).body.requests;
      expect(list.find((x) => x.id === r.id).payment.reference).toBe('635098759490');
    });

    it('other teams cannot; the amount of a paid rupee payment stays locked', async () => {
      const r = await paid();
      expect((await fix(ops.session, r.id, { reference: 'X', reason: 'mine' })).status).toBe(403);
      const res = await fix(accounts.session, r.id, { rupees: 999, reason: 'try' });
      expect(res.status).toBe(400);
      expect((await PaymentRequest.findById(r.id).lean()).amount).toBe(1250.5);
    });

    it('a UTR already used on another payment is refused (screenshot / UTR check on)', async () => {
      const a = await paid('UTR500000000001');
      const b = await paid('UTR500000000002');
      process.env.PAY_PROOF_CHECK = 'on';
      const res = await fix(accounts.session, b.id, { reference: 'UTR500000000001', reason: 'Bank statement says so' });
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/already used on payment/);
      expect((await PaymentRequest.findById(b.id).lean()).payment.reference).toBe('UTR500000000002');
      expect(a.id).toBeTruthy();
    });

    it('a corrected UTR is claimed, and the typo is let go', async () => {
      const r = await paid('UTR700000000001');
      process.env.PAY_PROOF_CHECK = 'on';
      await PaymentProofClaim.create({ key: 'utr:UTR700000000001', paymentRequests: [r.id], label: 'x' });
      expect((await fix(accounts.session, r.id, { reference: 'UTR700000000009', reason: 'Typo' })).status).toBe(200);
      const keys = (await PaymentProofClaim.find().lean()).map((c) => c.key);
      expect(keys).toEqual(['utr:UTR700000000009']);
    });

    it('a double-submitted correction (same form key) is recorded once', async () => {
      const r = await paid();
      const body = { reference: 'UTR123412341234', reason: 'Typo', formKey: 'ep-1' };
      expect((await fix(accounts.session, r.id, body)).status).toBe(200);
      expect((await fix(accounts.session, r.id, { ...body, reference: 'UTR999999999999' })).status).toBe(200);
      const doc = await PaymentRequest.findById(r.id).lean();
      expect(doc.history.filter((h) => h.action === 'payment_edited')).toHaveLength(1);
      expect(doc.payment.reference).toBe('UTR123412341234');
    });
  });

  // ── Bank transfers ────────────────────────────────────────────────────────
  describe('bank transfers', () => {
    const salesOrder = (seller) => Order.create({
      user: new mongoose.Types.ObjectId(), source: 'offline', salesUser: seller._id,
      items: [{ product: new mongoose.Types.ObjectId(), name: 'Lift kit', price: 52000, quantity: 1 }],
      shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
      subtotal: 52000, totalAmount: 52000, status: 'awaiting_payment', paymentStatus: 'pending',
    });
    const recorded = async (reference = 'HDFCR52024102112345') => {
      const order = await salesOrder(sales.user);
      const t = await bt.recordBankTransfer(sales.user, order._id, { amount: 52000, reference, paidOn: isoDay(0), note: 'NEFT' }, [shot()], req);
      return { order, t };
    };

    it('accounts edits a waiting transfer with a reason; the recorder is told; another salesman cannot', async () => {
      const { t } = await recorded();
      expect((await bt.getBankTransfer(accounts.user, t.id)).can.edit).toBe(true);
      await expect(bt.editBankTransfer(accounts.user, t.id, { reference: 'HDFCR52024102199999' }, req)).rejects.toMatchObject({ statusCode: 400 });
      const fixed = await bt.editBankTransfer(accounts.user, t.id, { reference: 'HDFCR52024102199999', reason: 'Bank shows ...999' }, req);
      expect(fixed.reference).toBe('HDFCR52024102199999');
      const doc = await BankTransfer.findById(t.id).lean();
      expect(doc.history.at(-1)).toMatchObject({ action: 'edited', byName: 'Anu', note: expect.stringMatching(/HDFCR52024102112345 → HDFCR52024102199999.*Reason: Bank shows/) });
      expect((await mentioned(sales.user._id)).length).toBeGreaterThan(0);
      // Another salesman does not even see it (404), let alone edit it.
      await expect(bt.editBankTransfer(salesMate.user, t.id, { note: 'x', reason: 'x x' }, req)).rejects.toMatchObject({ statusCode: 404 });
    });

    it('a confirmed transfer: accounts corrects UTR and date and the order follows; the amount and paid status do not move', async () => {
      const { order, t } = await recorded();
      await bt.confirmBankTransfer(accounts.user, t.id, req);
      await expect(bt.editBankTransfer(sales.user, t.id, { note: 'late' }, req)).rejects.toMatchObject({ statusCode: 403 });
      const fixed = await bt.editBankTransfer(accounts.user, t.id, { reference: 'HDFCR52024102177777', paidOn: isoDay(-1), amount: 1, reason: 'Statement shows another UTR' }, req);
      expect(fixed).toMatchObject({ reference: 'HDFCR52024102177777', amount: 52000, status: 'confirmed' });
      const o = await Order.findById(order._id).lean();
      expect(o.offlinePayment).toMatchObject({ reference: 'HDFCR52024102177777', amount: 52000 });
      expect(o.paymentStatus).toBe('paid');
      expect(fixed.can.withdraw).toBe(false);
    });

    it('a UTR already on another order is refused', async () => {
      const a = await recorded('HDFCR52024102100001');
      const b = await recorded('HDFCR52024102100002');
      await expect(bt.editBankTransfer(accounts.user, b.t.id, { reference: a.t.reference, reason: 'check' }, req)).rejects.toMatchObject({ statusCode: 409 });
    });

    it('a double-submitted correction: the second, from the same stale copy, is refused', async () => {
      const { t } = await recorded();
      const body = { reference: 'HDFCR52024102155555', reason: 'Typo' };
      const results = await Promise.allSettled([bt.editBankTransfer(accounts.user, t.id, body, req), bt.editBankTransfer(accounts.user, t.id, body, req)]);
      expect(results.some((x) => x.status === 'fulfilled')).toBe(true);
      const doc = await BankTransfer.findById(t.id).lean();
      expect(doc.history.filter((h) => h.action === 'edited')).toHaveLength(1);
    });
  });

  // ── Extra charges ─────────────────────────────────────────────────────────
  describe('order extra charges', () => {
    const extraFor = async () => {
      const order = await Order.create({
        user: new mongoose.Types.ObjectId(), source: 'offline', salesUser: sales.user._id,
        items: [{ product: new mongoose.Types.ObjectId(), name: 'Lift kit', price: 52000, quantity: 1 }],
        shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
        subtotal: 52000, totalAmount: 52000, status: 'processing', paymentStatus: 'paid',
      });
      return extras.requestExtra(sales.user, order._id, { amount: 1500, reason: 'Extra fitting work', customerConfirmed: true, clientKey: `key-${Date.now()}` }, req);
    };

    it('accounts edits a waiting extra with a reason; a wrong amount is refused; the seller is told', async () => {
      const x = await extraFor();
      await expect(extras.editExtra(accounts.user, x.id, { amount: 1200 }, req)).rejects.toMatchObject({ statusCode: 400 });
      await expect(extras.editExtra(accounts.user, x.id, { amount: -1, editReason: 'typo' }, req)).rejects.toMatchObject({ statusCode: 400 });
      const fixed = await extras.editExtra(accounts.user, x.id, { amount: 1200, editReason: 'Customer agreed ₹1,200' }, req);
      expect(fixed.amount).toBe(1200);
      const doc = await OrderExtraCharge.findById(x.id).lean();
      expect(doc.history.at(-1)).toMatchObject({ action: 'edited', note: expect.stringMatching(/₹1,500 → ₹1,200.*Why: Customer agreed/) });
      expect((await mentioned(sales.user._id)).length).toBeGreaterThan(0);
      await expect(extras.editExtra(ops.user, x.id, { amount: 1, editReason: 'nope' }, req)).rejects.toMatchObject({ statusCode: 403 });
    });

    it('once accounts approved it (the customer’s link carries the amount), nobody edits it', async () => {
      const x = await extraFor();
      await OrderExtraCharge.updateOne({ _id: x.id }, { $set: { status: 'approved' } });
      await expect(extras.editExtra(accounts.user, x.id, { amount: 1, editReason: 'late' }, req)).rejects.toMatchObject({ statusCode: 409 });
    });
  });

  // ── Supplier records ──────────────────────────────────────────────────────
  describe('suppliers, supplier bills, supplier credit and courier partners', () => {
    const supplier = () => suppliers.create(procurement.user, { name: `ARB Supplies ${n}`, phone: '9876500000', payment: BANK }, req);

    it('accounts edits a supplier’s details with a reason; an empty account number keeps the saved one; procurement is told', async () => {
      const s = await supplier();
      const seen = await suppliers.get?.(accounts.user, s.id).catch(() => null);
      if (seen) expect(seen.payment.accountNumber).toBe(''); // still masked for accounts
      await expect(suppliers.update(accounts.user, s.id, { ...s, payment: { ...BANK, accountNumber: '' } }, req)).rejects.toMatchObject({ statusCode: 400 });
      const fixed = await suppliers.update(accounts.user, s.id, { ...s, phone: '9876511111', payment: { ...BANK, accountNumber: '' }, reason: 'New number from their letterhead' }, req);
      expect(fixed.phone).toBe('9876511111');
      expect(fixed.bankChangedAt).toBeNull(); // the account did not change
      expect(fixed.can.edit).toBe(true);
      expect(await ChatMessage.countDocuments({ text: /corrected supplier/ })).toBeGreaterThan(0);
      await expect(suppliers.update(ops.user, s.id, { ...s, reason: 'x x x' }, req)).rejects.toMatchObject({ statusCode: 403 });
    });

    it('accounts edits a courier partner with a reason', async () => {
      const c = await couriers.create(procurement.user, { name: `Blue Dart ${n}`, payment: { method: 'upi', upiId: 'bluedart@okaxis' } }, req);
      await expect(couriers.update(accounts.user, c.id, { ...c, phone: '9000000000' }, req)).rejects.toMatchObject({ statusCode: 400 });
      const fixed = await couriers.update(accounts.user, c.id, { ...c, phone: '9000000000', reason: 'Updated contact' }, req);
      expect(fixed.phone).toBe('9000000000');
    });

    it('accounts edits procurement’s supplier bill with a reason; a bad amount is refused', async () => {
      const s = await supplier();
      const b = await bills.create(procurement.user, { supplierId: s.id, billNumber: 'INV-77', amount: 5000 }, [], req);
      expect(b.can).toBeTruthy();
      await expect(bills.update(accounts.user, b.id, { amount: 4500, rev: b.rev }, [], req)).rejects.toMatchObject({ statusCode: 400 });
      await expect(bills.update(accounts.user, b.id, { amount: 'abc', rev: b.rev, reason: 'typo' }, [], req)).rejects.toMatchObject({ statusCode: 400 });
      const fixed = await bills.update(accounts.user, b.id, { amount: 4500, rev: b.rev, reason: 'Bill says ₹4,500' }, [], req);
      expect(fixed.amount).toBe(4500);
      const viewed = await bills.getOne(accounts.user, b.id);
      expect(viewed.history.at(-1)).toMatchObject({ byName: 'Anu', note: expect.stringMatching(/amount .*→ .*4,500.*Reason: Bill says/) });
      // The same stale form again (old rev): refused, not saved twice.
      await expect(bills.update(accounts.user, b.id, { amount: 4400, rev: b.rev, reason: 'again' }, [], req)).rejects.toMatchObject({ statusCode: 409 });
      await expect(bills.update(ops.user, b.id, { amount: 1, reason: 'x x x' }, [], req)).rejects.toMatchObject({ statusCode: 403 });
    });

    it('accounts edits procurement’s pending supplier credit entry; a reused UTR is refused; procurement is told', async () => {
      const s = await supplier();
      const e = await SupplierLedgerEntry.create({
        supplier: s.id, supplierName: s.name, kind: 'repaid', currency: 'INR', amountPaise: 100000, status: 'pending', key: `repaid:t${n}`,
        date: isoDay(0), reference: 'NEFT0001', createdBy: procurement.user._id, createdByName: 'Priya', history: [],
      });
      const r = await raised();
      await accounts.session.post(`/payment-requests/${r.id}/approve`);
      await pay(r.id, 'UTR424242424242');
      await expect(ledger.edit(accounts.user, String(e._id), { reference: 'UTR424242424242', reason: 'from statement', rev: 0, formKey: 'ledger-key-1' }, req))
        .rejects.toMatchObject({ statusCode: 409 });
      const done = await ledger.edit(accounts.user, String(e._id), { reference: 'NEFT0002', reason: 'from statement', rev: 0, formKey: 'ledger-key-2' }, req);
      expect(done.entry.reference).toBe('NEFT0002');
      expect((await mentioned(procurement.user._id)).some((m) => /changed a supplier credit entry/.test(m.text || ''))).toBe(true);
      // Double submit (same form key): the first answer, no second change.
      const again = await ledger.edit(accounts.user, String(e._id), { reference: 'NEFT0003', reason: 'from statement', rev: 0, formKey: 'ledger-key-2' }, req);
      expect(again.entry.reference).toBe('NEFT0002');
      await expect(ledger.edit(ops.user, String(e._id), { reference: 'X', reason: 'x', rev: 1, formKey: 'ledger-key-3' }, req)).rejects.toMatchObject({ statusCode: 403 });
    });
  });
});
