/**
 * "Pay to" on an expense suggests the saved suppliers (owner, 2026-12-11: a procurement
 * member typed "i" on an order's Product purchase expense and got no suggestions — the
 * list was only wired on supplier payments).
 *
 * What must hold:
 *   - procurement (and any staff) load suggestions from the first letter
 *   - picking one links the expense to the supplier (`supplier`), and the server copies
 *     the supplier's name and pay details — the client's payee is ignored
 *   - a saved supplier with no pay details yet still links (accounts fills them in)
 *   - a typed name stores the name only, no link
 *   - an id that is not a saved supplier is refused (400) and saves nothing; inactive → 409
 *   - a reimbursement cannot be linked to a supplier
 *   - approved, a linked expense sits with its supplier's other bills and is paid in
 *     the same transfer; an unlinked one never joins a supplier group
 *   - the supplier's own app (Partner) lists it with their payments
 *   - approvals are unchanged: accounts approves, the admin pays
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

const UPI = { name: 'Fuel Station', method: 'upi', upiId: 'fuelstation@okaxis' };
const BANK = { name: 'ARB Supplies', method: 'bank', accountName: 'ARB Supplies Pvt Ltd', accountNumber: '123456789012', ifsc: 'HDFC0001234', bankName: 'HDFC' };
const expense = (s, over = {}, files = [{ field: 'bill', buffer: JPEG, name: 'bill.jpg', type: 'image/jpeg' }]) =>
  s.form('/payment-requests/expenses', { category: 'fuel', amount: 1250.5, description: 'Diesel for delivery van', payee: UPI, ...over }, files);

async function paidOrder(salesUser = null) {
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(), salesUser,
    items: [
      { product: new mongoose.Types.ObjectId(), name: 'Lift kit', price: 50000, quantity: 1 },
      { product: new mongoose.Types.ObjectId(), name: 'Floor mat', price: 2000, quantity: 1 },
    ],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 52000, totalAmount: 52000, status: 'awaiting_payment', paymentStatus: 'pending',
  });
  const res = await orderStatusService.updateOrderStatus(String(order._id), 'processing', { isAdmin: true, reason: 'payment_verified', paymentVerification: { source: 'razorpay', reference: 'pay_test' } });
  if (!res?.success) throw new Error(res?.message);
  return Order.findById(order._id).lean();
}

describe('Expense "Pay to" linked to a saved supplier', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); });

  let admin, accounts, procurement, sales;
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    procurement = await makeUser('Aromal', 'staff', staff('procurement'));
    sales = await makeUser('Sana', 'staff', staff('sales'));
  });

  const RK = {
    name: 'RK New Popular', contactPerson: 'Joseph', phone: '9800000001', address: 'Kochi',
    payment: { method: 'bank', accountName: 'RK New Popular', accountNumber: '123456789012', ifsc: 'HDFC0001234', bankName: 'HDFC' },
  };
  const addSupplier = async (over = {}) => {
    const res = await procurement.session.post('/suppliers', { ...RK, ...over });
    expect(res.status).toBe(201);
    return res.body.supplier;
  };
  // The order expense from the screenshot: Product purchase, ₹7,918, for one order.
  const orderExpense = (s, order, fields = {}) => expense(s, {
    category: 'product_purchase', amount: 7918, description: 'Headlight for the customer', orderId: String(order._id), payee: { name: 'i', method: '' }, ...fields,
  });
  const payBatch = (s, ids, expectedTotal) => s.form('/payment-requests/pay-batch',
    { ids, expectedTotal, method: 'bank', reference: 'UTR7918' },
    [{ field: 'proof', buffer: JPEG, name: 'transfer.jpg', type: 'image/jpeg' }]);

  it('procurement loads supplier suggestions from the first letter', async () => {
    await addSupplier();
    await addSupplier({ name: 'Imperial Auto', phone: '9800000002', payment: { method: 'upi', upiId: 'imperial@okaxis' } });
    for (const who of [procurement, sales]) {
      const res = await who.session.get('/suppliers?prefix=i&status=active');
      expect(res.status).toBe(200);
      expect(res.body.suppliers.map((s) => s.name)).toEqual(['Imperial Auto']);
    }
  });

  it('picking a supplier links the expense and copies its saved details (the typed payee is ignored)', async () => {
    const s = await addSupplier();
    const order = await paidOrder();
    const res = await orderExpense(procurement.session, order, { supplierId: s.id, payee: { name: 'Someone Else', method: 'upi', upiId: 'else@okaxis' } });
    expect(res.status).toBe(201);
    expect(res.body.request).toMatchObject({ kind: 'expense', status: 'submitted', amount: 7918, supplier: { id: s.id } });
    const raw = await PaymentRequest.findById(res.body.request.id).lean();
    expect(String(raw.supplier)).toBe(s.id);
    expect(String(raw.order)).toBe(String(order._id));
    expect(raw.payee).toMatchObject({ name: 'RK New Popular', method: 'bank', accountNumber: '123456789012', ifsc: 'HDFC0001234' });
  });

  it('a saved supplier with no pay details yet still links: name only, accounts fills in the rest', async () => {
    const s = await addSupplier({ name: 'Indus Motors', phone: '9800000003', payment: { method: 'none' } });
    const order = await paidOrder();
    const res = await orderExpense(procurement.session, order, { supplierId: s.id });
    expect(res.status).toBe(201);
    const raw = await PaymentRequest.findById(res.body.request.id).lean();
    expect(String(raw.supplier)).toBe(s.id);
    expect(raw.payee).toMatchObject({ name: 'Indus Motors', method: '' });
  });

  it('a typed name (a courier, a person) stores the name only, with no supplier link', async () => {
    await addSupplier();
    const order = await paidOrder();
    const res = await orderExpense(procurement.session, order, { payee: { name: 'Ishaan Courier', method: '' } });
    expect(res.status).toBe(201);
    expect(res.body.request.supplier).toBeNull();
    const raw = await PaymentRequest.findById(res.body.request.id).lean();
    expect(raw.supplier ?? null).toBeNull();
    expect(raw.payee.name).toBe('Ishaan Courier');
  });

  it('an id that is not a saved supplier is refused and saves nothing; an inactive one too', async () => {
    const order = await paidOrder();
    for (const bad of [String(new mongoose.Types.ObjectId()), 'not-an-id', '{"$ne":null}']) {
      const res = await orderExpense(procurement.session, order, { supplierId: bad });
      expect([bad, res.status]).toEqual([bad, 400]);
      expect(res.body.message).toMatch(/not in the saved list/);
    }
    const s = await addSupplier();
    expect((await procurement.session.post(`/suppliers/${s.id}/active`, { active: false })).status).toBe(200);
    expect((await orderExpense(procurement.session, order, { supplierId: s.id })).status).toBe(409);
    expect(await PaymentRequest.countDocuments()).toBe(0);
  });

  it('a reimbursement cannot be linked to a supplier', async () => {
    const s = await addSupplier();
    const res = await expense(sales.session, {
      category: 'reimbursement', amount: 500, description: 'Parking at the client',
      reimbursement: { type: 'other', on: new Date().toISOString().slice(0, 10) }, supplierId: s.id, payee: { name: 'Sana', method: '' },
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/cannot be linked to a supplier/);
    expect(await PaymentRequest.countDocuments()).toBe(0);
  });

  it('approved, a linked expense is paid with the supplier\'s other bills; an unlinked one is not grouped', async () => {
    const s = await addSupplier();
    const order = await paidOrder();
    const linked = (await orderExpense(procurement.session, order, { supplierId: s.id })).body.request;
    const stockBill = (await procurement.session.form('/payment-requests/supplier', { amount: 2000, description: '4 floor mats', supplierId: s.id },
      [{ field: 'bill', buffer: PDF, name: 'bill.pdf', type: 'application/pdf' }])).body.request;
    const typed = (await orderExpense(procurement.session, order, { payee: { name: 'RK New Popular', method: '' } })).body.request;
    // Approvals unchanged: accounts approves; procurement cannot.
    expect((await procurement.session.post(`/payment-requests/${linked.id}/approve`)).status).toBe(403);
    for (const r of [linked, stockBill, typed]) expect((await accounts.session.post(`/payment-requests/${r.id}/approve`)).status).toBe(200);

    const groups = (await admin.session.get('/payment-requests/to-pay/suppliers')).body.groups;
    expect(groups.map((g) => [g.name, g.count, g.total])).toEqual([['RK New Popular', 2, 9918]]);
    // The typed-only one cannot be slipped into a supplier transfer.
    expect((await payBatch(admin.session, [linked.id, typed.id], 9918 + 7918)).status).toBe(409);
    expect((await payBatch(admin.session, [linked.id, stockBill.id], 9918)).status).toBe(200);
    const rows = await PaymentRequest.find({ _id: { $in: [linked.id, stockBill.id] } }).lean();
    expect(rows.map((r) => r.status)).toEqual(['paid', 'paid']);
    expect((await PaymentRequest.findById(typed.id).lean()).status).toBe('approved');

    // The supplier's own app lists the linked expense with their payments.
    const page = await paymentRequestRepository.pageForSupplier(new mongoose.Types.ObjectId(s.id), ['approved', 'paid'], { limit: 10 });
    expect(page.map((r) => r.number).sort()).toEqual([linked.number, stockBill.number].sort());
    const since = await paymentRequestRepository.paidForSupplierSince(new mongoose.Types.ObjectId(s.id), new Date(Date.now() - 3600e3), 10);
    expect(since).toHaveLength(2);
  });
});
