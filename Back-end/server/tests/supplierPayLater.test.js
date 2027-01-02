/**
 * "Supplier ships now, we pay later" over HTTP (services/supplierPayLaterService.js).
 *
 * What must hold:
 *   - only after accounts approved; only procurement or the admin; taken back until dispatch
 *   - the item can then be dispatched, and the payment stays owed and payable exactly once
 *   - paying later never moves a shipped item back; no second debt is ever made
 *   - ordinary unpaid items stay blocked exactly as before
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
const { default: orderStatusService } = await import('../services/orderStatusService.js');
const { default: orderRepository } = await import('../repositories/orderRepository.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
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
    patch: (url, body = {}) => agent.patch(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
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
  const email = `${name.toLowerCase().replace(/\s+/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, session: await signIn(email) };
};
const staff = (team, isHead = false) => ({ team, isHead, active: true });
const bank = (name) => ({ name, method: 'bank', accountName: `${name} Pvt Ltd`, accountNumber: '123456789012', ifsc: 'HDFC0001234', bankName: 'HDFC' });

async function paidOrder(extra = []) {
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Jerry Can 20L', variantLabel: 'jerry can with locking mount', price: 4500, quantity: 1 }, ...extra],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 4500, totalAmount: 4500, status: 'awaiting_payment', paymentStatus: 'pending',
  });
  const res = await orderStatusService.updateOrderStatus(String(order._id), 'processing', { isAdmin: true, reason: 'payment_verified', paymentVerification: { source: 'razorpay', reference: 'pay_test' } });
  if (!res?.success) throw new Error(res?.message);
  return Order.findById(order._id).lean();
}

describe('Supplier ships now, we pay later', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); });

  let admin, accounts, procurement, sales, operations, order, id, item;
  const use = (o) => { order = o; id = String(o._id); item = String(o.items[0]._id); };
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    procurement = await makeUser('Aromal S', 'staff', staff('procurement'));
    sales = await makeUser('Sam', 'staff', staff('sales', true));
    operations = await makeUser('Bin', 'staff', staff('operations'));
    use(await paidOrder());
  });

  const view = async (who = procurement) => (await who.session.get(`/staff/work/orders/${id}`)).body.order;
  const lineOf = async (i = 0) => (await view()).lines[i];
  const raise = (fields = {}) => procurement.session.form('/payment-requests/supplier', { orderId: id, itemIds: [item], amount: 1000, payee: bank('Swastik Fabs'), ...fields });
  const raised = async (fields) => { const res = await raise(fields); expect(res.status).toBe(201); return res.body.request; };
  const approve = async (r) => { expect((await accounts.session.post(`/payment-requests/${r.id}/approve`)).status).toBe(200); return r; };
  const approved = async (fields) => approve(await raised(fields));
  const later = (r, body = {}, who = procurement) => who.session.post(`/payment-requests/${r.id}/pay-later`, body);
  const undo = (r, who = procurement) => who.session.post(`/payment-requests/${r.id}/pay-later/undo`);
  const pay = (r) => admin.session.form(`/payment-requests/${r.id}/pay`, { method: 'bank', reference: 'UTR12345' });
  const ship = (itemIds = [item], fields = {}) => procurement.session.form(`/staff/work/orders/${id}/ship`, { itemIds, ...fields }, [{ field: 'photo', buffer: JPEG, name: 'p.jpg', type: 'image/jpeg' }]);
  const rowOf = async (r, who = procurement) => (await who.session.get(`/payment-requests/order/${id}`)).body.requests.find((x) => x.id === r.id);
  const one = async (r, who = accounts) => (await who.session.get(`/payment-requests/${r.id}`)).body.request;
  const dbLine = async (i = 0) => (await Order.findById(id).lean()).workflow.lines[i];
  const shippedUnpaid = async () => { const r = await approved(); expect((await later(r)).status).toBe(200); expect((await ship()).status).toBe(200); return r; };

  it('approved → ships now → dispatched → paid later: the stage never goes back and the debt is paid once', async () => {
    const r = await approved();
    expect((await ship()).status).toBe(409);
    expect(await rowOf(r)).toMatchObject({ canPayLater: true, canUndoPayLater: false, payLater: null });

    const day = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
    const res = await later(r, { note: 'Spoke to the owner', payBy: day });
    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ status: 'approved', amount: 1000, payLater: { byName: 'Aromal S', note: 'Spoke to the owner', payBy: day, shipped: false } });
    let line = await lineOf();
    expect(line).toMatchObject({ stage: 'with_supplier', stageLabel: 'Ordered From Supplier — not paid yet' });
    expect(line.actions).toContain('ship');
    for (const a of ['in_stock', 'ordered', 'out_of_stock']) expect(line.actions).not.toContain(a);

    expect((await ship()).status).toBe(200);
    expect((await lineOf()).stage).toBe('shipped');
    // Still owed, and accounts and the admin can see that.
    expect(await one(r)).toMatchObject({ status: 'approved', amount: 1000, payLater: { shipped: true } });
    const list = (await admin.session.get('/payment-requests?status=approved')).body.requests;
    expect(list.find((x) => x.id === r.id).payLater.shipped).toBe(true);
    expect((await undo(r)).status).toBe(409);

    const paid = await pay(r);
    expect(paid.status).toBe(200);
    expect((await pay(r)).status).toBe(409);
    line = await lineOf();
    expect(line.stage).toBe('shipped');
    const saved = await dbLine();
    expect(saved.supplierPaymentAt ?? null).toBeNull();
    expect(saved.supplierPayLaterAt ?? null).toBeNull();
    const codes = (await view()).history.map((h) => h.code);
    expect(codes).toContain('pay_later');
    expect(codes).toContain('supplier_paid');
    expect(codes).not.toContain('stock_ordered');
    expect(await PaymentRequest.countDocuments({})).toBe(1); // never a second debt
  });

  it('accounts must approve first; the order row says so', async () => {
    const r = await raised();
    expect(await rowOf(r)).toMatchObject({ canPayLater: false, payLaterNeedsApproval: true });
    const res = await later(r);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Accounts must approve/);
    expect((await lineOf()).stage).toBe('payment_pending');
  });

  it('only procurement and the admin decide it', async () => {
    const r = await approved();
    for (const who of [accounts, sales, operations]) expect([403, 404]).toContain((await later(r, {}, who)).status);
    expect((await rowOf(r, accounts)).canPayLater).toBe(false);
    expect((await lineOf()).stage).toBe('payment_pending');
    expect((await later(r, {}, admin)).status).toBe(200);
    for (const who of [accounts, sales, operations]) expect([403, 404]).toContain((await undo(r, who)).status);
  });

  it('a bad pay-by date is refused and nothing changes', async () => {
    const r = await approved();
    for (const payBy of ['2020-01-01', '2027-02-31', 'soon', '2099-01-01']) expect((await later(r, { payBy })).status).toBe(400);
    expect((await lineOf()).stage).toBe('payment_pending');
  });

  it('two presses at once: one lands, one history entry', async () => {
    const r = await approved();
    const codes = (await Promise.all([later(r), later(r, {}, admin)])).map((x) => x.status).sort();
    expect(codes).toEqual([200, 409]);
    const history = (await Order.findById(id).lean()).workflow.history.filter((h) => h.action === 'pay_later');
    expect(history).toHaveLength(1);
  });

  it('taken back before dispatch: it waits for the payment again, and paying works as usual', async () => {
    const r = await approved();
    await later(r);
    expect((await rowOf(r)).canUndoPayLater).toBe(true);
    expect((await undo(r)).status).toBe(200);
    expect((await lineOf()).stage).toBe('payment_pending');
    expect((await ship()).status).toBe(409);
    expect((await later(r)).status).toBe(200); // may be chosen again
    expect((await pay(r)).status).toBe(200);
    const line = await lineOf();
    expect(line).toMatchObject({ stage: 'with_supplier', stageLabel: 'Ordered From Supplier' });
    expect(line.actions).toContain('out_of_stock');
    expect((await ship()).status).toBe(200);
  });

  it('on hold still ships; the hold only stops the payment', async () => {
    const r = await approved();
    expect((await accounts.session.post(`/payment-requests/${r.id}/hold`, { note: 'Funds on Friday' })).status).toBe(200);
    expect((await later(r)).status).toBe(200);
    expect((await ship()).status).toBe(200);
    expect((await pay(r)).status).toBe(409);
    expect((await accounts.session.post(`/payment-requests/${r.id}/release`)).status).toBe(200);
    expect((await pay(r)).status).toBe(200);
    expect((await lineOf()).stage).toBe('shipped');
  });

  it('edited after the choice: accounts must approve again before it ships', async () => {
    const r = await approved();
    await later(r);
    await PaymentRequest.updateOne({ _id: r.id }, { $set: { status: 'submitted' } });
    const res = await ship();
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/approve it again/);
    await approve(r);
    expect((await ship()).status).toBe(200);
  });

  it('declined before dispatch: the item goes back and does not ship as owed', async () => {
    const r = await approved();
    await later(r);
    await accounts.session.post(`/payment-requests/${r.id}/hold`, { note: 'Check the price' });
    expect((await accounts.session.post(`/payment-requests/${r.id}/decline`, { note: 'Too expensive' })).status).toBe(200);
    expect((await one(r)).payLater).toBeNull();
    const saved = await dbLine();
    expect(saved.supplierPaymentAt ?? null).toBeNull();
    expect(saved.supplierPayLaterAt ?? null).toBeNull();
  });

  it('declined after dispatch needs "nothing is owed", and never moves the shipped item', async () => {
    const r = await shippedUnpaid();
    await accounts.session.post(`/payment-requests/${r.id}/hold`, { note: 'Checking' });
    const refused = await accounts.session.post(`/payment-requests/${r.id}/decline`, { note: 'Mistake' });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/still owed/);
    expect((await one(r)).status).toBe('on_hold');
    expect((await accounts.session.post(`/payment-requests/${r.id}/decline`, { note: 'Supplier waived it', notOwed: true })).status).toBe(200);
    expect((await lineOf()).stage).toBe('shipped');
    expect((await one(r)).history.at(-1).note).toMatch(/nothing is owed/);
  });

  it('the customer side ending after dispatch does not hide the debt: it can still be paid', async () => {
    const r = await shippedUnpaid();
    await Order.updateOne({ _id: id }, { $set: { status: 'cancelled' } });
    expect((await one(r)).orderCancelled).toBeFalsy();
    expect((await pay(r)).status).toBe(200);
  });

  it('one request for two items releases both; an item without the choice stays blocked', async () => {
    use(await paidOrder([
      { product: new mongoose.Types.ObjectId(), name: 'Roof Rack', price: 9000, quantity: 1 },
      { product: new mongoose.Types.ObjectId(), name: 'Winch', price: 20000, quantity: 1 },
    ]));
    const ids = order.items.map((i) => String(i._id));
    const both = await approved({ itemIds: ids.slice(0, 2) });
    await approved({ itemIds: [ids[2]], payee: bank('Other Co') });
    expect((await later(both)).status).toBe(200);
    expect((await view()).lines.map((l) => l.stage)).toEqual(['with_supplier', 'with_supplier', 'payment_pending']);
    expect((await ship(ids)).status).toBe(409);
    expect((await ship([ids[0]])).status).toBe(200);
    expect((await undo(both)).status).toBe(409); // one of them has left
    expect((await ship([ids[1]])).status).toBe(200);
    expect((await pay(both)).status).toBe(200);
    expect((await view()).lines.map((l) => l.stage)).toEqual(['shipped', 'shipped', 'payment_pending']);
  });

  it('split across suppliers: only the part whose supplier agreed may go', async () => {
    const add = (supplierName, what) => procurement.session.post(`/staff/work/orders/${id}/lines/${item}/parts`, { supplierName, what });
    await add('Can Co', 'Can');
    const [can, mount] = (await add('Mount Co', 'Mount')).body.order.lines[0].supplierParts;
    const a = await approved({ partId: can.id, payee: bank('Can Co') });
    const b = await approved({ partId: mount.id, payee: bank('Mount Co') });
    expect((await later(a)).status).toBe(200);
    let parts = (await lineOf()).supplierParts;
    expect(parts.map((p) => [p.state, p.payLater])).toEqual([['ordered', true], ['payment_pending', false]]);

    expect((await ship([item], { partId: mount.id })).status).toBe(409);
    expect((await ship([item], { partId: can.id })).status).toBe(200);
    expect((await undo(a)).status).toBe(409);
    expect((await pay(a)).status).toBe(200);
    expect((await pay(b)).status).toBe(200);
    parts = (await lineOf()).supplierParts;
    expect(parts.map((p) => [p.state, p.payLater])).toEqual([['ordered', false], ['ordered', false]]);
    expect((await ship([item], { partId: mount.id })).status).toBe(200);
    expect((await lineOf()).stage).toBe('shipped');
  });

  it('the supplier cannot be changed while that payment is approved and owed', async () => {
    const r = await approved();
    await later(r);
    const line = await lineOf();
    const partId = line.supplierParts[0]?.id || 'main';
    const res = await procurement.session.post(`/staff/work/orders/${id}/lines/${item}/parts/${partId}/change`, { supplierName: 'X Co', reasonCode: 'late' });
    expect(res.status).toBe(409);
    expect(await rowOf(r)).toMatchObject({ canUndoPayLater: true });
  });

  it('admin → To pay lists it with its pay-by date', async () => {
    const r = await approved();
    const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    await later(r, { payBy: day });
    const { toPayList } = await import('../services/adminToPayService.js');
    const out = await toPayList(admin.user, {});
    const row = (out.rows || out.items).find((x) => x.ref === r.number);
    expect(row.amount).toBe(1000);
    expect(row.amountNote).toMatch(/Supplier ships first, paid later — pay by/);
  });
});

withoutMinimumMargin();
