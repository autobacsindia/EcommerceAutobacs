/**
 * Supplier credit linked to an order and product(s) (owner, 2026-12-02: "an option for
 * entering the product id … so we could get the history of every credit and order
 * later"). Owner's example:
 *   procurement adds "Credit given to us ₹5,000" for G S Enterprises, about order
 *   #DD97FE16 and the Floor mat set → the order page and the product page both list it.
 * What must hold: the order / products are checked on the server (exist, ids only,
 * at most 10, a payment named too must be for the same order); names are kept as they
 * were; the order and product lists are cursor pages, bounded, and ride their indexes;
 * only procurement / accounts / admin see them.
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
const { default: Order } = await import('../models/Order.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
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


const { default: SupplierLedgerEntry } = await import('../models/SupplierLedgerEntry.js');
const { default: AuditLog } = await import('../models/AuditLog.js');

const GS = { name: 'G S Enterprises', phone: '9800000002', payment: { method: 'upi', upiId: 'gs@okaxis' } };
const OTHER = { name: 'ARB Supplies', phone: '9800000001', payment: { method: 'upi', upiId: 'arb@okaxis' } };
const fk = () => `fk-${new mongoose.Types.ObjectId()}`;
const ymd = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10);
const proof = { field: 'proof', buffer: JPEG, name: 'credit-note.jpg', type: 'image/jpeg' };
const { default: Product } = await import('../models/Product.js');
let slugSeq = 0;
const seedProduct = (name = 'Floor mat set', extra = {}) => Product.create({
  name, slug: `p-${++slugSeq}-${Date.now()}`, description: 'Test product', sku: `SKU-${slugSeq}`,
  price: 1000, stock: 'in', brand: 'B', isActive: true, ...extra,
});

describe('Supplier credit linked to an order and products', () => {
  beforeAll(async () => { await dbHandler.connect(); await SupplierLedgerEntry.init(); await PaymentRequest.init(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); });

  let accounts, procurement, ops;
  beforeEach(async () => {
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    procurement = await makeUser('Priya', 'staff', staff('procurement'));
    ops = await makeUser('Omar', 'staff', staff('operations'));
  });

  const saveSupplier = async (body = GS) => {
    const res = await procurement.session.post('/suppliers', body);
    expect(res.status).toBe(201);
    return res.body.supplier.id;
  };
  const add = (who, supplierId, fields = {}) => who.session.form(`/suppliers/${supplierId}/credit/entries`, {
    type: 'credit_given', amount: 5000, date: ymd(), reason: 'Credit note CN-112', formKey: fk(), ...fields,
  });

  it('the owner\'s example: a credit about an order and a product shows on both their pages', async () => {
    const gs = await saveSupplier();
    const order = await paidOrder();
    const mat = await seedProduct('Floor mat set');
    const kit = await seedProduct('Lift kit');
    const r = await add(procurement, gs, { orderId: String(order._id), productIds: [String(mat._id), String(kit._id), String(mat._id)] });
    expect(r.status).toBe(201);
    const { link } = r.body.entry;
    expect(link.paymentRequest).toBeNull();
    expect(link.order).toEqual({ id: String(order._id), number: `#${String(order._id).slice(-8).toUpperCase()}` });
    // Picked twice → once, in the order picked, with the name / SKU as they were.
    expect(link.products).toEqual([
      { id: String(mat._id), name: 'Floor mat set', sku: mat.sku },
      { id: String(kit._id), name: 'Lift kit', sku: kit.sku },
    ]);
    // Another credit about nothing: on neither page.
    expect((await add(procurement, gs)).status).toBe(201);

    const byOrder = await accounts.session.get(`/suppliers/credit/by-order/${order._id}`);
    expect(byOrder.status).toBe(200);
    expect(byOrder.body.entries.map((e) => e.id)).toEqual([r.body.entry.id]);
    expect(byOrder.body.nextAfter).toBeNull();
    const byProduct = await procurement.session.get(`/suppliers/credit/by-product/${kit._id}`);
    expect(byProduct.body.entries.map((e) => e.id)).toEqual([r.body.entry.id]);

    // Renamed later: the credit still reads the name it was raised with.
    await Product.updateOne({ _id: mat._id }, { $set: { name: 'Floor mat set v2' } });
    const again = await accounts.session.get(`/suppliers/credit/by-product/${mat._id}`);
    expect(again.body.entries[0].link.products[0].name).toBe('Floor mat set');
  });

  it('a payment number brings its order; naming a different order as well is refused', async () => {
    const gs = await saveSupplier();
    const order = await paidOrder();
    const other = await paidOrder();
    const pay = await procurement.session.form('/payment-requests/supplier', { orderId: String(order._id), itemIds: [String(order.items[0]._id)], amount: 2065, supplierId: gs });
    expect(pay.status).toBe(201);
    const number = pay.body.request.number;
    const same = await add(procurement, gs, { paymentNumber: number, orderId: String(order._id) });
    expect(same.status).toBe(201);
    expect(same.body.entry.link.order.id).toBe(String(order._id));
    const clash = await add(procurement, gs, { paymentNumber: number, orderId: String(other._id) });
    expect(clash.status).toBe(409);
    expect(clash.body.message).toMatch(/pick one or the other/);
    // Only by its payment: still listed on the order's page.
    const viaPay = await add(procurement, gs, { paymentNumber: number });
    const list = await accounts.session.get(`/suppliers/credit/by-order/${order._id}`);
    expect(list.body.entries.map((e) => e.id)).toEqual([viaPay.body.entry.id, same.body.entry.id]);
    expect((await accounts.session.get(`/suppliers/credit/by-order/${other._id}`)).body.entries).toEqual([]);
  });

  it('refuses a bad or unknown order, bad or unknown products, and more than 10 products — nothing saved', async () => {
    const gs = await saveSupplier();
    const mat = await seedProduct();
    const cases = [
      [{ orderId: 'DD97FE16' }, 400, /Pick the order/],
      [{ orderId: String(new mongoose.Types.ObjectId()) }, 404, /order was not found/],
      [{ productIds: ['nope'] }, 400, /Pick the products/],
      [{ productIds: '[broken' }, 400, /could not be read/],
      [{ productIds: [String(new mongoose.Types.ObjectId())] }, 404, /not found/],
      [{ productIds: [String(mat._id), String(new mongoose.Types.ObjectId())] }, 404, /not found/],
      [{ productIds: Array.from({ length: 11 }, () => String(new mongoose.Types.ObjectId())) }, 400, /at most 10/],
    ];
    for (const [fields, status, message] of cases) {
      const r = await add(procurement, gs, fields);
      expect([JSON.stringify(fields).slice(0, 60), r.status]).toEqual([JSON.stringify(fields).slice(0, 60), status]);
      expect(r.body.message).toMatch(message);
    }
    expect(await SupplierLedgerEntry.countDocuments()).toBe(0);
    // A comma list (a plain form field) is read too; a deleted product may still be named.
    const gone = await seedProduct('Old bumper', { deletedAt: new Date(), isActive: false });
    const ok = await add(procurement, gs, { productIds: `${mat._id},${gone._id}` });
    expect(ok.status).toBe(201);
    expect(ok.body.entry.link.products.map((p) => p.name)).toEqual(['Floor mat set', 'Old bumper']);
  });

  it('who may look: procurement, accounts and the admin; operations may not; bad ids are 404', async () => {
    const order = await paidOrder();
    const mat = await seedProduct();
    expect((await ops.session.get(`/suppliers/credit/by-order/${order._id}`)).status).toBe(403);
    expect((await ops.session.get(`/suppliers/credit/by-product/${mat._id}`)).status).toBe(403);
    expect((await ops.session.get('/suppliers/credit/products?q=mat')).status).toBe(403);
    // Accounts reads the history, but does not add credit (so no product search).
    expect((await accounts.session.get(`/suppliers/credit/by-order/${order._id}`)).status).toBe(200);
    expect((await accounts.session.get('/suppliers/credit/products?q=mat')).status).toBe(403);
    expect((await accounts.session.get('/suppliers/credit/by-order/not-an-id')).status).toBe(404);
    expect((await accounts.session.get('/suppliers/credit/by-product/not-an-id')).status).toBe(404);
    const search = await procurement.session.get('/suppliers/credit/products?q=m');
    expect(search.status).toBe(200);
    expect(search.body.products).toEqual([]); // under 2 letters: no search
  });

  it('the order list is a cursor page of 20, newest first, and covers rows tied to its payments too', async () => {
    const gs = { _id: new mongoose.Types.ObjectId(await saveSupplier()), name: GS.name };
    const orderId = new mongoose.Types.ObjectId();
    const t0 = Date.now() - 3600e3;
    const row = (i, extra) => ({
      supplier: gs._id, supplierName: gs.name, kind: 'credit_given', amountPaise: 100 + i, status: 'approved',
      key: `t:${i}`, createdAt: new Date(t0 + i * 1000), ...extra,
    });
    await SupplierLedgerEntry.insertMany([
      // 15 that name the order, 8 tied to one of its payments (refund claims), 5 about another order.
      ...Array.from({ length: 15 }, (_, i) => row(i, { link: { order: orderId, orderNumber: '#X' } })),
      ...Array.from({ length: 8 }, (_, i) => row(15 + i, { kind: 'refund_due', order: orderId, orderNumber: '#X' })),
      ...Array.from({ length: 5 }, (_, i) => row(23 + i, { link: { order: new mongoose.Types.ObjectId() } })),
    ]);
    const first = await accounts.session.get(`/suppliers/credit/by-order/${orderId}`);
    expect(first.body.entries).toHaveLength(20);
    expect(first.body.entries[0].amount).toBe(1.22); // the newest of the order's 23
    expect(first.body.nextAfter).toEqual(expect.any(String));
    const second = await accounts.session.get(`/suppliers/credit/by-order/${orderId}?after=${encodeURIComponent(first.body.nextAfter)}`);
    expect(second.body.entries).toHaveLength(3);
    expect(second.body.nextAfter).toBeNull();
    const all = [...first.body.entries, ...second.body.entries].map((e) => e.amount);
    expect(new Set(all).size).toBe(23);
    expect(all).toEqual([...all].sort((a, b) => b - a));
  });
});

// ── Optimization pass (measured): the order / product lists ride their indexes ──
describe('Supplier credit links — query plans', () => {
  beforeAll(async () => { await dbHandler.connect(); await SupplierLedgerEntry.init(); });
  afterAll(async () => { await dbHandler.closeDatabase(); });

  it('the order list uses both order indexes and the product list its own (no collection scan)', async () => {
    const { default: repo } = await import('../repositories/supplierLedgerRepository.js');
    const id = new mongoose.Types.ObjectId();
    const plan = async (q) => JSON.stringify(await SupplierLedgerEntry.find(q).sort({ createdAt: -1, _id: -1 }).limit(21).explain('queryPlanner'));
    const byOrder = await plan(repo.orderQuery(id));
    expect(byOrder).toMatch(/supplier_ledger_order/);
    expect(byOrder).toMatch(/supplier_ledger_link_order/);
    const byProduct = await plan(repo.productQuery(id));
    expect(byProduct).toMatch(/supplier_ledger_link_product/);
    for (const p of [byOrder, byProduct]) expect(p).not.toMatch(/COLLSCAN/);
  });
});

// Older payment cases are not about the 30% minimum (tests/supplierMargin.test.js is).
withoutMinimumMargin();
