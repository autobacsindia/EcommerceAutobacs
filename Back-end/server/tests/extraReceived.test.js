/**
 * Money already received outside the website, over HTTP (real auth, CSRF, multipart):
 * who may add / see / void, required screenshot + reason, idempotent create, totals
 * recomputed by the server, void, summary pagination and totals, private proof file.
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
    return { publicId, provider: 'r2', bytes: buffer.length, url: '' };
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
const { default: OrderExtraCharge } = await import('../models/OrderExtraCharge.js');
const { default: BankTransfer } = await import('../models/BankTransfer.js');
const { default: orderExtraChargeRepository } = await import('../repositories/orderExtraChargeRepository.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const csrfFrom = (res) => (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
const today = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const key = () => new mongoose.Types.ObjectId().toString();

async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    upload: (url, fields, files = [['upi.png', PNG]]) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) if (v !== undefined) r = r.field(k, String(v));
      for (const [name, buffer] of files) r = r.attach('proof', buffer, name);
      return r;
    },
  };
}
let n = 0;
const make = async (role, staff) => {
  n += 1;
  const email = `r${n}@autobacs.test`;
  const user = await User.create({ name: `Person ${n}`, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, session: await signIn(email) };
};

describe('Money already received outside the website', () => {
  beforeAll(async () => { await dbHandler.connect(); await OrderExtraCharge.init(); await BankTransfer.init(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(() => dbHandler.clearDatabase());

  let admin; let mktHead; let mktMember; let accounts; let seller; let customer; let order;
  beforeEach(async () => {
    stored.clear();
    admin = await make('admin');
    mktHead = await make('staff', { team: 'marketing', isHead: true, active: true });
    mktMember = await make('staff', { team: 'marketing', isHead: false, active: true });
    accounts = await make('staff', { team: 'accounts', isHead: false, active: true });
    seller = await make('staff', { team: 'sales', isHead: false, active: true, gtmRole: 'lead' });
    customer = await make('customer');
    order = await Order.create({
      user: customer.user._id, source: 'web',
      items: [{ custom: true, name: 'Dashcam', price: 1999, quantity: 1 }], subtotal: 1999, totalAmount: 1999,
      shippingAddress: { fullName: 'Noufal', phone: '9', addressLine1: '1', city: 'Kochi', state: 'KL', postalCode: '682001' },
      status: 'processing', paymentStatus: 'paid', paidAt: new Date(),
    });
  });
  const fields = (over = {}) => ({ amount: 500, purpose: 'product', reason: 'Paid for the hardwire kit by UPI', receivedOn: today(), clientKey: key(), ...over });
  const daysAgo = (d) => new Date(Date.now() + 5.5 * 3600 * 1000 - d * 86400000).toISOString().slice(0, 10);
  const record = (who, over, files) => who.session.upload(`/staff/orders/${order._id}/extra-received`, fields(over), files);

  it('the Marketing head records it: paid at once, total = original + received, history + screenshot kept', async () => {
    const r = await record(mktHead, { reference: 'UTR 4455 6677 88' });
    expect(r.status).toBe(201);
    expect(r.body.extra).toMatchObject({
      status: 'paid', paidVia: 'received_outside', amount: 500, statusLabel: 'Received outside the website',
      requestedBy: mktHead.user.name, received: expect.objectContaining({ reference: 'UTR 4455 6677 88', orderTotal: 1999 }),
    });
    expect(r.body.extra.received.proof).toHaveLength(1);
    const view = await accounts.session.get(`/staff/orders/${order._id}/extra-charges`);
    expect(view.status).toBe(200);
    expect(view.body.totals).toMatchObject({ original: 1999, extrasPaid: 500, finalAmount: 2499 });
    expect(view.body.canRecordReceived).toBe(true); // Accounts may add too (owner, 2026-12-04)
    expect((await mktMember.session.get(`/staff/orders/${order._id}/extra-charges`)).body.canRecordReceived).toBe(false);
    // The order itself is never rewritten.
    const fresh = await Order.findById(order._id).lean();
    expect(fresh.totalAmount).toBe(1999);
    // Lifetime spend counts the money.
    expect((await User.findById(customer.user._id).lean()).totalSpentPaise).toBe(50000);
  });

  it('product money carries 18% GST inside it; the order GST = its own + the extra (₹1,999 + ₹500 → ₹381.20)', async () => {
    await Order.updateOne({ _id: order._id }, { $set: { tax: 304.93 } });
    const r = await record(mktHead, { amount: 500, purpose: 'product' });
    expect(r.body.extra.received).toMatchObject({ purpose: 'product', purposeLabel: 'Price change', gstRate: 0.18, taxable: 423.73, gst: 76.27 });
    const view = await admin.session.get(`/staff/orders/${order._id}/extra-charges`);
    expect(view.body.totals).toMatchObject({ finalAmount: 2499, gst: { original: 304.93, extras: 76.27, total: 381.2 } });
  });

  it('delivery / packing / other charges carry no GST, but still add to the total', async () => {
    for (const purpose of ['delivery', 'packing', 'other']) {
      const r = await record(mktHead, { amount: 100, purpose });
      expect(r.status).toBe(201);
      expect(r.body.extra.received).toMatchObject({ purpose, gstRate: 0, taxable: 100, gst: 0 });
    }
    const view = await admin.session.get(`/staff/orders/${order._id}/extra-charges`);
    expect(view.body.totals).toMatchObject({ extrasPaid: 300, finalAmount: 2299, gst: expect.objectContaining({ extras: 0 }) });
  });

  it('older orders: a delivered order and a payment date up to a year back are accepted', async () => {
    await Order.updateOne({ _id: order._id }, { $set: { status: 'delivered', createdAt: new Date(Date.now() - 300 * 86400000) } });
    const r = await record(mktHead, { receivedOn: daysAgo(300) });
    expect(r.status).toBe(201);
  });

  it('the admin can record it; the client cannot set status, paidAt or the order', async () => {
    const r = await admin.session.upload(`/staff/orders/${order._id}/extra-received`, { ...fields(), status: 'voided', paidAt: '2020-01-01', sequence: 9 });
    expect(r.status).toBe(201);
    expect(r.body.extra).toMatchObject({ status: 'paid', sequence: 1, orderId: String(order._id) });
  });

  it('Accounts can record it too (owner, 2026-12-04)', async () => {
    expect((await record(accounts)).status).toBe(201);
  });

  it('403 for a Marketing member, a seller and a customer', async () => {
    for (const who of [mktMember, seller, customer]) {
      expect((await record(who)).status).toBe(403);
    }
    expect(await OrderExtraCharge.countDocuments()).toBe(0);
    expect(stored.size).toBe(0);
  });

  it('400 without a screenshot, a reason, a valid amount or a date; nothing stored', async () => {
    expect((await record(mktHead, {}, [])).status).toBe(400);
    expect((await record(mktHead, { reason: '' })).status).toBe(400);
    expect((await record(mktHead, { amount: 0 })).status).toBe(400);
    expect((await record(mktHead, { amount: -5 })).status).toBe(400);
    expect((await record(mktHead, { amount: 60000000 })).status).toBe(400);
    expect((await record(mktHead, { receivedOn: '' })).status).toBe(400);
    expect((await record(mktHead, { receivedOn: '2999-01-01' })).status).toBe(400);
    expect((await record(mktHead, { receivedOn: daysAgo(400) })).status).toBe(400);
    expect((await record(mktHead, { purpose: '' })).status).toBe(400);
    expect((await record(mktHead, { purpose: 'discount' })).status).toBe(400);
    expect((await mktHead.session.upload(`/staff/orders/${order._id}/extra-received`, fields(), [['x.txt', Buffer.from('hello')]])).status).toBe(400);
    expect(await OrderExtraCharge.countDocuments()).toBe(0);
  });

  it('double click: the same clientKey twice → one entry, one charge to spend', async () => {
    const clientKey = key();
    const [a, b] = await Promise.all([record(mktHead, { clientKey }), record(mktHead, { clientKey })]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.extra.id).toBe(b.body.extra.id);
    expect(await OrderExtraCharge.countDocuments()).toBe(1);
    const again = await record(mktHead, { clientKey });
    expect(again.status).toBe(200);
    expect(await OrderExtraCharge.countDocuments()).toBe(1);
    expect((await User.findById(customer.user._id).lean()).totalSpentPaise).toBe(50000);
    expect(stored.size).toBe(1); // the losing upload was removed
  });

  it('409 on a cancelled or unpaid order', async () => {
    await Order.updateOne({ _id: order._id }, { $set: { status: 'cancelled' } });
    expect((await record(mktHead)).status).toBe(409);
    await Order.updateOne({ _id: order._id }, { $set: { status: 'awaiting_payment', paymentStatus: 'pending' } });
    expect((await record(mktHead)).status).toBe(409);
  });

  it('409 when the UTR is already recorded; free again once that entry is voided', async () => {
    const first = await record(mktHead, { reference: 'ABC123456' });
    expect(first.status).toBe(201);
    expect((await record(mktHead, { reference: 'abc-123-456' })).status).toBe(409);
    expect((await admin.session.post(`/staff/extra-charges/${first.body.extra.id}/void`, { reason: 'Wrong order' })).status).toBe(200);
    expect((await record(mktHead, { reference: 'ABC123456' })).status).toBe(201);
  });

  it('void: admin / Marketing head / Accounts, reason required, drops out of every total, twice is harmless, never deleted', async () => {
    for (const who of [mktHead, accounts]) {
      const x = await record(mktHead);
      expect((await mktMember.session.post(`/staff/extra-charges/${x.body.extra.id}/void`, { reason: 'Typed it wrong' })).status).toBe(403);
      expect((await who.session.post(`/staff/extra-charges/${x.body.extra.id}/void`, { reason: 'Typed it wrong' })).status).toBe(200);
    }
    await OrderExtraCharge.deleteMany({});
    await User.updateOne({ _id: customer.user._id }, { $set: { totalSpentPaise: 0 } });
    const r = await record(mktHead);
    const { id } = r.body.extra;
    expect((await admin.session.post(`/staff/extra-charges/${id}/void`, { reason: '' })).status).toBe(400);
    const v = await admin.session.post(`/staff/extra-charges/${id}/void`, { reason: 'Typed it wrong' });
    expect(v.status).toBe(200);
    expect(v.body.extra).toMatchObject({ status: 'voided', voided: expect.objectContaining({ reason: 'Typed it wrong', by: admin.user.name }) });
    expect((await admin.session.post(`/staff/extra-charges/${id}/void`, { reason: 'Typed it wrong' })).status).toBe(200);
    const view = await admin.session.get(`/staff/orders/${order._id}/extra-charges`);
    expect(view.body.totals).toMatchObject({ extrasPaid: 0, finalAmount: 1999 });
    expect(await OrderExtraCharge.countDocuments()).toBe(1);
    expect(await orderExtraChargeRepository.sumKept(new Date(0), null)).toBe(0);
    expect((await User.findById(customer.user._id).lean()).totalSpentPaise).toBe(0);
    const doc = await OrderExtraCharge.findById(id).lean();
    expect(doc.history.map((h) => h.action)).toEqual(['received', 'voided']);
  });

  it('cannot void a normal extra charge, or one already refunded', async () => {
    const r = await record(mktHead);
    await OrderExtraCharge.updateOne({ _id: r.body.extra.id }, { $set: { refund: { status: 'completed', method: 'offline' } } });
    expect((await admin.session.post(`/staff/extra-charges/${r.body.extra.id}/void`, { reason: 'Wrong one' })).status).toBe(409);
    const other = await OrderExtraCharge.create({
      order: order._id, sequence: 5, clientKey: key(), amount: 10, reason: 'Other extra', customerConfirmed: true,
      status: 'paid', paidVia: 'razorpay', requestedBy: admin.user._id,
    });
    expect((await admin.session.post(`/staff/extra-charges/${other._id}/void`, { reason: 'Wrong one' })).status).toBe(404);
  });

  it('the screenshot is streamed to those who may see it, never to a customer', async () => {
    const r = await record(mktHead);
    const fileId = r.body.extra.received.proof[0].id;
    const url = `/staff/extra-charges/${r.body.extra.id}/proof/${fileId}`;
    for (const who of [admin, accounts, mktMember]) {
      const f = await who.session.get(url);
      expect(f.status).toBe(200);
      expect(f.headers['content-type']).toMatch(/image\/png/);
      expect(f.headers['cache-control']).toMatch(/no-store/);
    }
    expect((await customer.session.get(url)).status).toBe(403);
    expect((await admin.session.get(`/staff/extra-charges/${r.body.extra.id}/proof/${key()}`)).status).toBe(404);
  });

  it('the customer sees a price change ON the product line and in the total, not as an extra charge', async () => {
    await Order.updateOne({ _id: order._id }, { $set: { tax: 304.93 } });
    await record(mktHead);
    const page = await customer.session.get(`/orders/${order._id}`);
    expect(page.body.order.extraCharges).toEqual([]);
    expect(page.body.order.extraChargeTotals).toMatchObject({ extrasPaid: 0, finalAmount: 2499 });
    const lineId = String(order.items[0]._id);
    expect(page.body.order.priceUpdate).toMatchObject({
      added: 500, gst: 76.27, tax: 381.2, totalAmount: 2499,
      lines: [expect.objectContaining({ lineId, original: 1999, added: 500, total: 2499, unitPrice: 2499 })],
    });
    expect(page.body.order.totalAmount).toBe(1999); // the snapshot is still the snapshot
  });

  describe('a paid extra charge turned into a price change (owner, 2026-12-05)', () => {
    // The customer had already paid ₹500, but staff used "Add extra charge".
    const paidExtra = (over = {}) => OrderExtraCharge.create({
      order: order._id, orderNumber: 'ORD-1', user: customer.user._id, sequence: 1, clientKey: key(), amount: 500, reason: 'additional amount',
      customerConfirmed: true, status: 'paid', paidVia: 'bank_transfer', paidAt: new Date(), requestedBy: admin.user._id, ...over,
    });
    const convert = (who, id, body = {}) => who.session.post(`/staff/extra-charges/${id}/price-change`, body);

    it('shows the product at its new price with GST, not as an extra; the payment, receipt and spend stay as they were', async () => {
      await Order.updateOne({ _id: order._id }, { $set: { tax: 304.93 } });
      const x = await paidExtra();
      const before = await admin.session.get(`/staff/orders/${order._id}/extra-charges`);
      expect(before.body.extras[0].can.makePriceChange).toBe(true);

      const r = await convert(accounts, x._id);
      expect(r.status).toBe(200);
      expect(r.body.extra).toMatchObject({
        paidVia: 'bank_transfer', statusLabel: 'Paid', amount: 500,
        received: expect.objectContaining({ purpose: 'product', purposeLabel: 'Price change', taxable: 423.73, gst: 76.27, item: { lineId: String(order.items[0]._id), name: 'Dashcam' } }),
      });
      expect(r.body.extra.can.makePriceChange).toBe(true); // may still move it to another line
      expect(r.body.extra.can.editReceived).toBe(false); // its amount was paid — it is not edited
      expect(r.body.extra.can.void).toBe(false);

      const view = await admin.session.get(`/staff/orders/${order._id}/extra-charges`);
      expect(view.body.totals).toMatchObject({ finalAmount: 2499, gst: { original: 304.93, extras: 76.27, total: 381.2 } });
      const { orderCollection } = await import('../utils/extraCharge.js');
      expect(orderCollection(await Order.findById(order._id).lean(), await OrderExtraCharge.find({ order: order._id }).lean()))
        .toMatchObject({ orderTotalNow: 2499, priceChange: 500, otherExtrasAdded: 0, balanceDue: 0 });
      expect(view.body.priceChanges).toEqual([expect.objectContaining({ total: 2499, unitPrice: 2499 })]);

      const page = await customer.session.get(`/orders/${order._id}`);
      expect(page.body.order.extraCharges).toEqual([]);
      expect(page.body.order.priceUpdate).toMatchObject({ added: 500, gst: 76.27, tax: 381.2, totalAmount: 2499 });

      const saved = await OrderExtraCharge.findById(x._id).lean();
      expect(saved.history.at(-1)).toMatchObject({ action: 'price_change', byName: accounts.user.name });
      expect((await Order.findById(order._id).lean()).totalAmount).toBe(1999);
      expect((await User.findById(customer.user._id).lean()).totalSpentPaise || 0).toBe(0); // not counted a second time
      expect((await admin.session.get(`/staff/extra-charges/${x._id}/receipt`)).status).toBe(200);
    });

    it('a second click changes nothing; admin and the Marketing head may do it; others get 403', async () => {
      const x = await paidExtra();
      expect((await convert(mktMember, x._id)).status).toBe(403);
      expect((await convert(seller, x._id)).status).toBe(403);
      expect((await convert(customer, x._id)).status).toBe(403);
      expect((await convert(mktHead, x._id)).status).toBe(200);
      expect((await convert(admin, x._id)).status).toBe(200);
      const saved = await OrderExtraCharge.findById(x._id).lean();
      expect(saved.history.filter((h) => h.action === 'price_change')).toHaveLength(1);
    });

    it('409 for an unpaid or refunded extra, and for money-received entries (they use Edit)', async () => {
      const unpaid = await paidExtra({ status: 'approved', paidVia: undefined, paidAt: null });
      expect((await convert(admin, unpaid._id)).status).toBe(409);
      const refunded = await paidExtra({ sequence: 2, refund: { status: 'completed', method: 'offline' } });
      expect((await convert(admin, refunded._id)).status).toBe(409);
      const r = await record(mktHead);
      expect((await convert(admin, r.body.extra.id)).status).toBe(409);
      expect(r.body.extra.can.makePriceChange).toBe(false);
    });

    it('several products: the line must be named; it can be moved to another line later', async () => {
      const two = await Order.create({
        user: customer.user._id, source: 'web',
        items: [{ custom: true, name: 'Winch', price: 40500, quantity: 1 }, { custom: true, name: 'Mount', price: 1000, quantity: 2 }],
        subtotal: 42500, totalAmount: 42500, tax: 6483.05,
        shippingAddress: { fullName: 'Devika', phone: '9', addressLine1: '1', city: 'Kochi', state: 'KL', postalCode: '682001' },
        status: 'processing', paymentStatus: 'paid', paidAt: new Date(),
      });
      const x = await paidExtra({ order: two._id });
      expect((await convert(admin, x._id)).status).toBe(400);
      expect((await convert(admin, x._id, { item: String(order.items[0]._id) })).status).toBe(400);
      const [winch, mount] = two.items.map((it) => String(it._id));
      expect((await convert(admin, x._id, { item: winch })).body.extra.received.item.name).toBe('Winch');
      const moved = await convert(accounts, x._id, { item: mount });
      expect(moved.status).toBe(200);
      expect(moved.body.extra.received.item).toEqual({ lineId: mount, name: 'Mount' });
      const view = await admin.session.get(`/staff/orders/${two._id}/extra-charges`);
      expect(view.body.priceChanges).toEqual([expect.objectContaining({ lineId: mount, original: 2000, total: 2500 })]);
      const saved = await OrderExtraCharge.findById(x._id).lean();
      expect(saved.history.filter((h) => h.action === 'price_change')).toHaveLength(2);
    });
  });

  it('a delivery charge stays an extra charge for the customer (no price change)', async () => {
    await record(mktHead, { purpose: 'delivery', amount: 150 });
    const page = await customer.session.get(`/orders/${order._id}`);
    expect(page.body.order.extraCharges).toEqual([expect.objectContaining({ amount: 150, statusLabel: 'Paid' })]);
    expect(page.body.order.priceUpdate).toBeNull();
  });

  describe('price change on one product line', () => {
    let two;
    beforeEach(async () => {
      two = await Order.create({
        user: customer.user._id, source: 'web',
        items: [{ custom: true, name: 'Winch', price: 40500, quantity: 1 }, { custom: true, name: 'Mount', price: 1000, quantity: 2 }],
        subtotal: 42500, totalAmount: 42500, tax: 6483.05,
        shippingAddress: { fullName: 'Devika', phone: '9', addressLine1: '1', city: 'Kochi', state: 'KL', postalCode: '682001' },
        status: 'delivered', paymentStatus: 'paid', paidAt: new Date(),
      });
    });
    const recordOn = (who, over) => who.session.upload(`/staff/orders/${two._id}/extra-received`, fields(over));

    it('several products: the line must be named, and must be on this order', async () => {
      expect((await recordOn(mktHead, { amount: 500 })).status).toBe(400);
      expect((await recordOn(mktHead, { amount: 500, item: String(order.items[0]._id) })).status).toBe(400);
      const winch = String(two.items[0]._id);
      const r = await recordOn(mktHead, { amount: 500, item: winch });
      expect(r.status).toBe(201);
      expect(r.body.extra.received.item).toEqual({ lineId: winch, name: 'Winch' });
      // A delivery charge needs no line.
      expect((await recordOn(mktHead, { amount: 100, purpose: 'delivery' })).status).toBe(201);
    });

    it('staff see the winch at ₹41,000, the mounts unchanged, totals and GST moved', async () => {
      const winch = String(two.items[0]._id);
      await recordOn(accounts, { amount: 500, item: winch });
      const page = await mktMember.session.get(`/orders/${two._id}`);
      expect(page.status).toBe(200);
      expect(page.body.order.priceUpdate.lines).toEqual([expect.objectContaining({ lineId: winch, total: 41000, unitPrice: 41000 })]);
      expect(page.body.order.priceUpdate).toMatchObject({ totalAmount: 43000, tax: 6559.32 });
      const extras = await admin.session.get(`/staff/orders/${two._id}/extra-charges`);
      expect(extras.body.items).toHaveLength(2);
      expect(extras.body.priceChanges).toEqual([expect.objectContaining({ lineId: winch, total: 41000 })]);
    });

    it('the order summary download shows the new line price and total', async () => {
      const winch = String(two.items[0]._id);
      await recordOn(mktHead, { amount: 500, item: winch });
      const { generateInvoicePdf } = await import('../services/invoiceService.js');
      const { orderAtCurrentPrice } = await import('../utils/extraCharge.js');
      const copy = orderAtCurrentPrice(await Order.findById(two._id), await OrderExtraCharge.find({ order: two._id }).lean());
      expect(copy.items[0]).toMatchObject({ price: 41000, lineTotal: 41000 });
      expect(copy.items[1].lineTotal).toBeUndefined();
      expect(copy).toMatchObject({ subtotal: 43000, totalAmount: 43000 });
      expect((await Order.findById(two._id).lean()).totalAmount).toBe(42500);
      expect(Buffer.isBuffer(await generateInvoicePdf(copy))).toBe(true);
    });
  });

  describe('edit', () => {
    const edit = (who, id, body, files = []) => who.session.upload(`/staff/extra-charges/${id}/received`, body, files);

    it('admin / Marketing head / Accounts edit; history keeps old → new; spend moves by the difference', async () => {
      const r = await record(mktHead, { amount: 500 });
      const { id } = r.body.extra;
      expect(r.body.extra.can.editReceived).toBe(true);
      expect((await edit(mktMember, id, { rev: 0, amount: 600 })).status).toBe(403);
      expect((await edit(seller, id, { rev: 0, amount: 600 })).status).toBe(403);
      const a = await edit(accounts, id, { rev: 0, amount: 600, reason: 'Price went up by ₹600 not ₹500' });
      expect(a.status).toBe(200);
      expect(a.body.extra).toMatchObject({ amount: 600, rev: 1, edited: expect.objectContaining({ by: accounts.user.name }) });
      expect(a.body.extra.received).toMatchObject({ gst: 91.53, taxable: 508.47 });
      const b = await edit(admin, id, { rev: 1, purpose: 'delivery' });
      expect(b.body.extra.received).toMatchObject({ purpose: 'delivery', gst: 0, item: null });
      const doc = await OrderExtraCharge.findById(id).lean();
      expect(doc.history.map((h) => h.action)).toEqual(['received', 'edited', 'edited']);
      expect(doc.history[1].note).toMatch(/₹500 → ₹600/);
      expect((await User.findById(customer.user._id).lean()).totalSpentPaise).toBe(60000);
      const view = await admin.session.get(`/staff/orders/${order._id}/extra-charges`);
      expect(view.body.totals).toMatchObject({ extrasPaid: 600, finalAmount: 2599 });
    });

    it('two people editing at once: the second is told to reload, nothing is overwritten', async () => {
      const { id } = (await record(mktHead)).body.extra;
      const [x, y] = await Promise.all([edit(admin, id, { rev: 0, amount: 700 }), edit(accounts, id, { rev: 0, amount: 800 })]);
      expect([x.status, y.status].sort()).toEqual([200, 409]);
      const doc = await OrderExtraCharge.findById(id).lean();
      expect(doc.rev).toBe(1);
      expect([700, 800]).toContain(doc.amount);
    });

    it('400 / 409: bad amount, voided, refunded, a UTR used elsewhere; screenshots can be added up to 3', async () => {
      const first = (await record(mktHead, { reference: 'UTR111222333' })).body.extra;
      const { id } = (await record(mktHead)).body.extra;
      expect((await edit(admin, id, { rev: 0, amount: 0 })).status).toBe(400);
      expect((await edit(admin, id, { amount: 10 })).status).toBe(400); // no rev
      expect((await edit(admin, id, { rev: 0, reference: 'utr-111-222-333' })).status).toBe(409);
      const more = await edit(admin, id, { rev: 0 }, [['two.png', PNG], ['three.png', PNG]]);
      expect(more.status).toBe(200);
      expect(more.body.extra.received.proof).toHaveLength(3);
      expect((await edit(admin, id, { rev: 1 }, [['four.png', PNG]])).status).toBe(400);
      await admin.session.post(`/staff/extra-charges/${first.id}/void`, { reason: 'Duplicate entry' });
      expect((await edit(admin, first.id, { rev: 0, amount: 10 })).status).toBe(409);
      await OrderExtraCharge.updateOne({ _id: id }, { $set: { refund: { status: 'due' } } });
      expect((await edit(admin, id, { rev: 1, amount: 10 })).status).toBe(409);
    });

    it('nothing changed → nothing saved', async () => {
      const { id } = (await record(mktHead)).body.extra;
      const r = await edit(admin, id, { rev: 0, amount: 500 });
      expect(r.status).toBe(200);
      expect(r.body.extra.rev).toBe(0);
    });
  });

  describe('summary', () => {
    it('who may read it', async () => {
      for (const who of [admin, accounts, mktHead, mktMember]) expect((await who.session.get('/staff/extra-received')).status).toBe(200);
      expect((await seller.session.get('/staff/extra-received')).status).toBe(403);
      expect((await customer.session.get('/staff/extra-received')).status).toBe(403);
    });

    it('rows carry original / extra / new total; totals skip voided entries', async () => {
      const a = await record(mktHead, { amount: 500 });
      await record(mktHead, { amount: 250.5 });
      const c = await record(mktHead, { amount: 100 });
      await admin.session.post(`/staff/extra-charges/${c.body.extra.id}/void`, { reason: 'Duplicate entry' });
      const r = await accounts.session.get('/staff/extra-received');
      expect(r.status).toBe(200);
      expect(r.body.entries).toHaveLength(3);
      const row = r.body.entries.find((e) => e.id === a.body.extra.id);
      expect(row).toMatchObject({ originalTotal: 1999, amount: 500, newTotal: 2749.5, counted: true, orderNumber: expect.any(String), reason: expect.any(String) });
      expect(r.body.entries.find((e) => e.id === c.body.extra.id)).toMatchObject({ counted: false, status: 'voided' });
      expect(r.body.totals).toEqual({ entries: 2, orders: 1, originalTotal: 1999, extraReceived: 750.5, extraGst: 114.48, newTotal: 2749.5 });
    });

    it('cursor pages: no duplicates, no gaps, totals on the first page only', async () => {
      const docs = [];
      const base = Date.now() - 60 * 60 * 1000;
      for (let i = 0; i < 27; i += 1) {
        docs.push({
          order: order._id, orderNumber: 'AB-1', sequence: i + 1, clientKey: `k-${i}-abcdefgh`, amount: 10, reason: 'Paid by UPI',
          customerConfirmed: true, status: 'paid', paidVia: 'received_outside', paidAt: new Date(), requestedBy: admin.user._id,
          received: { on: new Date(), orderTotal: 1999, proof: [] },
          // Two share a timestamp: the _id tiebreak must keep both.
          createdAt: new Date(base + Math.min(i, 25) * 1000),
        });
      }
      await OrderExtraCharge.collection.insertMany(docs);
      const p1 = await admin.session.get('/staff/extra-received');
      expect(p1.body.entries).toHaveLength(25);
      expect(p1.body.totals).toMatchObject({ entries: 27, extraReceived: 270, extraGst: 0 });
      expect(p1.body.nextCursor).toBeTruthy();
      const p2 = await admin.session.get(`/staff/extra-received?cursor=${encodeURIComponent(p1.body.nextCursor)}`);
      expect(p2.body.entries).toHaveLength(2);
      expect(p2.body.nextCursor).toBeNull();
      expect(p2.body.totals).toBeNull();
      const ids = [...p1.body.entries, ...p2.body.entries].map((e) => e.id);
      expect(new Set(ids).size).toBe(27);
    });

    it('date filter and bad dates', async () => {
      await record(mktHead);
      expect((await admin.session.get(`/staff/extra-received?from=${today()}&to=${today()}`)).body.entries).toHaveLength(1);
      expect((await admin.session.get('/staff/extra-received?from=2020-01-01&to=2020-01-02')).body.entries).toHaveLength(0);
      expect((await admin.session.get('/staff/extra-received?from=nope')).status).toBe(400);
      expect((await admin.session.get('/staff/extra-received?from=2026-02-02&to=2026-01-01')).status).toBe(400);
    });
  });
});
