/**
 * Customer money for the Procurement head (owner, 2026-12-24): every customer payment and
 * refund, to look at only. Over HTTP: real auth and Mongo; storage and queue doubled.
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
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
const storageMock = {
  resourceTypeFor: () => 'image', putPrivateAsset: async () => ({}), deletePrivateAsset: async () => true, readPrivateAsset: async () => JPEG,
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: BankTransfer } = await import('../models/BankTransfer.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const oid = () => new mongoose.Types.ObjectId();
const at = (d) => new Date(`2026-12-${d}T06:00:00Z`);

let n = 0;
async function make(name, role, staff) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
  return {
    user,
    get: (url) => agent.get(`${BASE}${url}`),
    send: (method, url, body = {}) => agent[method](`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}
const staff = (team, isHead = false) => ({ team, isHead, active: true });
/** Straight to the collection: the shape an order has after its flows ran, without running them. */
async function order(over = {}) {
  const doc = {
    _id: oid(), items: [{ _id: oid(), name: 'Alloy wheel', quantity: 1, price: 5000 }], totalAmount: 5000, status: 'processing', paymentStatus: 'paid',
    createdAt: at('01'), updatedAt: at('01'), paidAt: at('02'), listDate: at('02'),
    shippingAddress: { fullName: 'Ravi Nair', phone: '9000011111', address: '12 Secret Street', city: 'Kochi' }, guestEmail: 'ravi@secret.test', ...over,
  };
  await Order.collection.insertOne(doc);
  return doc;
}
const ids = (res) => res.body.rows.map((r) => r.id);

describe('Customer money: the Procurement head, view only', () => {
  let head, buyer, accounts, sales;
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });
  beforeEach(async () => {
    head = await make('Hema', 'staff', staff('procurement', true));
    buyer = await make('Priya', 'staff', staff('procurement'));
    accounts = await make('Anu', 'staff', staff('accounts'));
    sales = await make('Gita', 'staff', staff('sales', true));
  });

  const transfer = (o, over = {}) => BankTransfer.create({
    order: o._id, orderNumber: '#X', customer: { name: 'Ravi Nair', city: 'Kochi' }, amount: 5000, reference: 'UTR123456', referenceKey: 'UTR123456',
    paidOn: at('02'), recordedBy: sales.user._id, recordedByName: 'Gita', status: 'confirmed', reviewedByName: 'Anu', reviewedAt: at('03'),
    files: [{ publicId: 'bank-transfers/x', provider: 'r2', contentType: 'image/jpeg', bytes: 9 }],
    history: [{ at: at('02'), byName: 'Gita', action: 'recorded' }, { at: at('03'), byName: 'Anu', action: 'confirmed' }], ...over,
  });

  it('only the head may open it, and only while they are the head', async () => {
    const o = await order();
    const t = await transfer(o);
    const urls = ['/customer-money', '/customer-money?view=refunds', `/customer-money/${o._id}`, `/customer-money/transfers/${t._id}/files/${t.files[0]._id}`];
    for (const url of urls) {
      expect((await head.get(url)).status).toBe(200);
      for (const other of [buyer, accounts, sales]) expect((await other.get(url)).status).toBe(403);
      expect((await request(app).get(`${BASE}${url}`)).status).toBe(401);
    }
    await User.updateOne({ _id: head.user._id }, { 'staff.isHead': false });
    for (const url of urls) expect((await head.get(url)).status).toBe(403);
  });

  it('gives no way to act: the money actions on customer payments still refuse the head', async () => {
    const o = await order({ paymentStatus: 'pending', bankTransferPendingAt: at('02') });
    const t = await transfer(o, { status: 'pending' });
    const c = oid();
    const before = JSON.stringify([await Order.findById(o._id).lean(), await BankTransfer.findById(t._id).lean()]);
    for (const [method, url, body] of [
      ['post', `/staff/bank-transfers/${t._id}/confirm`], ['post', `/staff/bank-transfers/${t._id}/reject`, { note: 'not in the bank' }],
      ['put', `/staff/bank-transfers/${t._id}`, { reference: 'UTR999999' }], ['post', `/staff/bank-transfers/${t._id}/withdraw`],
      ['post', `/orders/${o._id}/refund`, { amount: 10 }], ['post', `/orders/${o._id}/refund-all`],
      ['post', `/staff/work/orders/${o._id}/refunds/${c}/send`],
      ['post', `/staff/work/orders/${o._id}/refunds/${c}/mark-refunded`, { offlineMethod: 'upi', reference: 'ABC123' }],
      ['post', `/customer-money/${o._id}`], ['put', `/customer-money/${o._id}`], ['delete', `/customer-money/${o._id}`],
    ]) {
      const res = await head.send(method, url, body);
      expect([400, 403, 404]).toContain(res.status);
    }
    expect(JSON.stringify([await Order.findById(o._id).lean(), await BankTransfer.findById(t._id).lean()])).toBe(before);
  });

  it('lists payments by status, and finds them by name, UTR, Razorpay id, order number and amount', async () => {
    const paid = await order();
    const online = await order({ shippingAddress: { fullName: 'Latha' }, totalAmount: 750, paymentVerification: { source: 'razorpay', reference: 'pay_ABC', verifiedAt: at('02') } });
    const unpaid = await order({ paymentStatus: 'pending', shippingAddress: { fullName: 'Waiting' } });
    const failed = await order({ paymentStatus: 'expired', shippingAddress: { fullName: 'Gone' } });
    const checking = await order({ paymentStatus: 'pending', bankTransferPendingAt: at('03'), shippingAddress: { fullName: 'Check' } });
    const refunded = await order({ paymentStatus: 'refunded', shippingAddress: { fullName: 'Back' } });
    await transfer(paid);
    await Payment.create({ order: online._id, user: oid(), amount: 750, paymentMethod: 'upi', paymentGateway: 'razorpay', gatewayPaymentId: 'pay_ABC', status: 'completed' });
    const got = async (q) => ids(await head.get(`/customer-money?${q}`)).sort();
    const want = (...os) => os.map((o) => String(o._id)).sort();
    expect(await got('')).toEqual(want(paid, online));
    expect(await got('status=waiting')).toEqual(want(unpaid, checking));
    expect(await got('status=checking')).toEqual(want(checking));
    expect(await got('status=failed')).toEqual(want(failed));
    expect(await got('status=refunded')).toEqual(want(refunded));
    expect(await got('status=all')).toHaveLength(6);
    expect(await got('q=ravi')).toEqual(want(paid));
    expect(await got('q=utr-123456')).toEqual(want(paid));
    expect(await got('q=pay_ABC')).toEqual(want(online));
    expect(await got(`q=%23${String(paid._id).slice(-8).toUpperCase()}`)).toEqual(want(paid));
    expect(await got('q=750')).toEqual(want(online));
    expect(await got('min=700&max=800')).toEqual(want(online));
    expect(await got('from=2026-12-05')).toEqual([]);
    expect(await got('q=.*')).toEqual([]); // typed text is never a pattern
    const row = (await head.get('/customer-money?q=pay_ABC')).body.rows[0];
    expect(row).toMatchObject({ customer: 'Latha', amount: 750, statusLabel: 'Paid', method: 'Online (Razorpay)', reference: 'pay_ABC' });
  });

  it('pages without repeating or missing a row, dates tied on purpose', async () => {
    for (let i = 0; i < 55; i += 1) await order({ totalAmount: 100 + i });
    for (let i = 0; i < 30; i += 1) await order({ paymentStatus: 'refunded', status: 'cancelled', refundDetails: { requestedAt: at('04'), status: 'completed', amount: 10 } });
    for (const [view, total] of [['received', 55], ['refunds', 30]]) {
      const got = [];
      let cursor = '';
      do {
        const { body } = await head.get(`/customer-money?view=${view}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        expect(body.rows.length).toBeLessThanOrEqual(25);
        got.push(...body.rows.map((r) => r.id));
        cursor = body.nextCursor;
      } while (cursor && got.length < 200);
      expect(got).toHaveLength(total);
      expect(new Set(got).size).toBe(total);
    }
    // A cursor that is not one of ours starts from the top; it never errors.
    expect((await head.get('/customer-money?view=refunds&cursor=rubbish')).body.rows).toHaveLength(25);
  });

  it('one order: each payment, each refund and the history oldest first — no contact details, no costs', async () => {
    const line = oid();
    const o = await order({
      items: [{ _id: line, name: 'Alloy wheel', quantity: 2, price: 2500 }],
      paymentAttempts: [{ razorpayPaymentId: 'pay_F', method: 'card', amount: 5000, errorDescription: 'Card declined by bank', at: at('01') }],
      cancellations: [{
        _id: oid(), sequence: 1, lines: [{ itemId: line, quantity: 1 }], reason: 'Out of stock', cancelledAt: at('05'), cancelledBy: accounts.user._id,
        refund: { status: 'completed', amountPaise: 250000, productValuePaise: 250000, offlineMethod: 'upi', offlineReference: 'UPIBACK1', paidAt: at('06'), completedAt: at('06') },
      }],
    });
    const t = await transfer(o);
    await ReturnRequest.collection.insertOne({
      order: o._id, status: 'refunded', createdAt: at('08'), timeline: [], payout: { accountNumber: 'ENCRYPTED-ACCOUNT', accountName: 'Ravi' },
      refund: { status: 'completed', finalAmount: 900, razorpayRefundId: 'rfnd_1', initiatedAt: at('09'), completedAt: at('09'), initiatedBy: accounts.user._id },
    });
    const res = await head.get(`/customer-money/${o._id}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const d = res.body.order;
    expect(d).toMatchObject({ customer: 'Ravi Nair', statusLabel: 'Paid', money: { orderTotal: 5000, received: 5000, refunded: 3400 } });
    expect(d.payments).toEqual([expect.objectContaining({ amount: 5000, reference: 'UTR123456', recordedBy: 'Gita', checkedBy: 'Anu', files: [{ id: String(t.files[0]._id), contentType: 'image/jpeg' }] })]);
    expect(d.attempts).toEqual([expect.objectContaining({ why: 'Card declined by bank' })]);
    expect(d.refunds).toEqual([
      expect.objectContaining({ label: 'Cancelled items (1)', amount: 2500, method: 'UPI', reference: 'UPIBACK1', statusLabel: 'Refunded', by: 'Anu' }),
      expect.objectContaining({ label: 'Returned items', amount: 900, method: 'Razorpay', reference: 'rfnd_1', by: 'Anu' }),
    ]);
    const times = d.timeline.map((e) => e.at);
    expect(times).toEqual([...times].sort());
    expect(d.timeline.map((e) => e.what)).toEqual(expect.arrayContaining(['Bank payment recorded (₹5,000)', 'Bank payment confirmed by Accounts (₹5,000)', 'Refund sent: ₹2,500']));
    for (const secret of ['9000011111', 'Secret Street', 'ravi@secret.test', 'ENCRYPTED-ACCOUNT', 'supplierPaid', 'leftAfterSupplier']) expect(res.text).not.toContain(secret);

    const list = (await head.get('/customer-money?view=refunds&status=completed')).body.rows;
    expect(list).toEqual([expect.objectContaining({ id: String(o._id), customer: 'Ravi Nair', amount: 2500, method: 'UPI', reference: 'UPIBACK1', items: ['Alloy wheel × 1'] })]);
    expect((await head.get('/customer-money?view=refunds&status=pending')).body.rows).toEqual([]);
    const f = await head.get(`/customer-money/transfers/${t._id}/files/${t.files[0]._id}`);
    expect(f.headers['content-type']).toBe('image/jpeg');
    for (const url of [`/customer-money/${oid()}`, '/customer-money/nonsense', `/customer-money/transfers/${t._id}/files/${oid()}`, `/customer-money/transfers/bad/files/bad`]) {
      expect((await head.get(url)).status).toBe(404);
    }
  });

  it('the paid list walks the order_list_date index: no full read, no sort in memory', async () => {
    await Order.collection.createIndex({ listDate: -1, _id: -1 }, { name: 'order_list_date' });
    await Order.collection.createIndex({ paymentStatus: 1 });
    await Order.collection.insertMany(Array.from({ length: 2000 }, (_, i) => ({
      totalAmount: i, paymentStatus: i % 3 ? 'paid' : 'expired', status: 'processing', listDate: new Date(Date.UTC(2026, 0, 1) + i * 60_000), items: [],
    })));
    const { RECEIVED_STATUSES } = await import('../services/customerMoneyService.js');
    const plan = JSON.stringify((await Order.find(RECEIVED_STATUSES.paid).sort({ listDate: -1, _id: -1 }).limit(26).explain('queryPlanner')).queryPlanner.winningPlan);
    expect(plan).toContain('order_list_date');
    expect(plan).not.toContain('COLLSCAN');
    expect(plan).not.toContain('"stage":"SORT"');
  });
});
