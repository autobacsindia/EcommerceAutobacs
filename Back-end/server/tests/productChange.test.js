/**
 * Changing an out-of-stock product after the customer agreed (services/productChangeService.js).
 * Owner's rules, 2026-12-28: marketing head only, the customer's yes recorded, server-side
 * amounts, dearer → customer pays before anything is bought, cheaper → Accounts sends money
 * back, old price with a written reason, supplier money recorded as credit first.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const jobs = [];
const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: (name, data) => { jobs.push({ name, data }); }, closeQueues: () => Promise.resolve(),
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
const { default: Product } = await import('../models/Product.js');
const { default: OrderExtraCharge } = await import('../models/OrderExtraCharge.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: SupplierLedgerEntry } = await import('../models/SupplierLedgerEntry.js');
const { default: emailHandler } = await import('../services/emailHandler.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const clearFlags = () => cacheService.delete(featureCacheKey('storefront'));
const { emailProductChange } = await import('../services/productChangeEmailService.js');
const { productChangeEmail } = await import('../utils/productChangeEmail.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: razorpayService } = await import('../services/razorpayService.js');
const { default: shipmentService } = await import('../services/shipmentService.js');
const { default: cancellationService } = await import('../services/cancellationService.js');
const extras = await import('../services/orderExtraChargeService.js');
const corrections = await import('../services/priceCorrectionService.js');
const changes = await import('../services/productChangeService.js');
const wf = await import('../services/teamWorkflowService.js');
const { workflowView } = await import('../utils/teamWorkflow.js');
const { lineCosts } = await import('../utils/supplierMargin.js');
const { supplierRefundReason } = await import('../services/supplierAdvanceGuard.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const oid = () => new mongoose.Types.ObjectId();
const key = () => oid().toString();
const id = (v) => String(v?._id ?? v);

let n = 0;
const makeUser = async (role, team, isHead = false) => {
  n += 1;
  return User.create({
    name: `Person ${n}`, email: `p${n}@autobacs.test`, role, ...(team ? { staff: { team, isHead, active: true } } : {}),
    phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
  });
};
async function signIn(user) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email: user.email, password: PW });
  expect(res.status).toBe(200);
  const csrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    form: (url, fields, files = []) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
      for (const b of files) r = r.attach('proof', b, 'yes.png');
      return r;
    },
  };
}
const makeProduct = (name, price, over = {}) => {
  n += 1;
  return Product.create({
    name, slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${n}`, description: name, price, stock: 'in', isActive: true,
    images: [{ url: `https://img.test/${n}.jpg` }], ...over,
  });
};

let mkt; let admin; let accounts; let proc; let customer; let railX; let mats;
beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([OrderExtraCharge.init(), Order.init()]);
});
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});
beforeEach(async () => {
  jobs.length = 0; stored.clear();
  [mkt, admin, accounts, proc, customer] = await Promise.all([
    makeUser('staff', 'marketing', true), makeUser('admin'), makeUser('staff', 'accounts'), makeUser('staff', 'procurement'), makeUser('customer'),
  ]);
  [railX, mats] = await Promise.all([makeProduct('Roof rail X', 5000), makeProduct('Floor mats', 2000)]);
});
afterEach(() => dbHandler.clearDatabase());

/** ₹5,000 rail (out of stock) + ₹2,000 mats, paid, with the teams. */
async function makeOrder(over = {}, line = {}) {
  const items = [
    { _id: oid(), product: railX._id, name: 'Roof rail X', price: 5000, quantity: 1, image: 'x.jpg', ...line },
    { _id: oid(), product: mats._id, name: 'Floor mats', price: 2000, quantity: 1 },
  ];
  const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const now = new Date();
  return Order.create({
    user: customer._id, source: 'web', items, subtotal, tax: 1067.8, totalAmount: subtotal,
    shippingAddress: { fullName: 'Ravi', phone: '9', addressLine1: '1', city: 'Kochi', state: 'KL', postalCode: '682001' },
    status: 'processing', paymentStatus: 'paid', paidAt: now,
    workflow: {
      enteredAt: now, open: true,
      lines: [{ itemId: items[0]._id, stock: 'out_of_stock', stockBy: proc._id, stockAt: now }, { itemId: items[1]._id, stock: 'pending' }],
      history: [{ at: now, action: 'entered' }, { at: now, action: 'stock_out_of_stock', itemId: items[0]._id }],
    },
    ...over,
  });
}
const lineOf = (o) => id(o.items[0]);
const input = (product, expectedDifference, over = {}) => ({
  product: id(product), quantity: 1, expectedDifference, agreedHow: 'call', agreedAt: new Date().toISOString(), agreedNote: 'Spoke at noon', clientKey: key(), ...over,
});
const doChange = (o, product, diff, over) => changes.change(mkt, id(o), lineOf(o), input(product, diff, over), [], req);
const reload = (o) => Order.findById(o._id).lean();
const stageOf = (o, i = 0) => workflowView(o).lines[i].stage;
const status = (p) => p.then(() => 200, (e) => e.statusCode);
const message = (p) => p.then(() => '', (e) => e.message);

/** Accounts approve, the customer's Razorpay link is paid (as the verified webhook does). */
async function payExtra(orderId, paymentId = `pay_${key().slice(-10)}`) {
  const e = await OrderExtraCharge.findOne({ order: orderId, status: 'awaiting_accounts' });
  await extras.approveExtra(accounts, id(e), {}, req);
  await OrderExtraCharge.updateOne({ _id: e._id }, { $push: { links: { id: `plink_${id(e)}`, url: 'https://rzp.test/x', expiresAt: new Date(Date.now() + 1e7), status: 'pending' } } });
  const entity = { id: paymentId, amount: Math.round(e.amount * 100), currency: 'INR', method: 'upi', order_id: `order_${key().slice(-8)}` };
  return { extra: e, entity, pay: () => razorpayService.processExtraPayment(id(e), `plink_${id(e)}`, entity) };
}

describe('amounts', () => {
  it('dearer: same order number, snapshot kept, ₹2,000 extra, nothing bought until it is paid', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    const p = await changes.preview(mkt, id(order), lineOf(order), { product: id(y), quantity: 1 });
    expect(p).toMatchObject({ old: { amount: 5000 }, next: { amount: 7000 }, difference: 2000, settlement: 'extra', orderTotal: { now: 7000, after: 9000 } });
    expect((await reload(order)).productChanges || []).toHaveLength(0); // a preview writes nothing

    const { created } = await doChange(order, y, 2000);
    expect(created).toBe(true);
    let o = await reload(order);
    expect(o).toMatchObject({ _id: order._id, totalAmount: 7000, subtotal: 7000, tax: 1067.8 });
    expect(o.items[0]).toMatchObject({ _id: order.items[0]._id, name: 'Roof rail Y', price: 5000, quantity: 1 });
    expect(id(o.items[0].product)).toBe(id(y));
    expect(o.items[1].name).toBe('Floor mats');
    expect(o.productChanges[0]).toMatchObject({ from: { name: 'Roof rail X', price: 5000 }, to: { name: 'Roof rail Y' }, byName: mkt.name, agreement: { how: 'call', note: 'Spoke at noon' } });
    const e = await OrderExtraCharge.findOne({ order: order._id }).lean();
    expect(e).toMatchObject({ amount: 2000, status: 'awaiting_accounts' });

    // Held: procurement and the admin's own shipping are both refused.
    expect(stageOf(o)).toBe('customer_payment');
    expect(await status(wf.setStock(proc, id(o), lineOf(o), { stock: 'ordered', supplierName: 'ARB' }, req))).toBe(409);
    const ship = await shipmentService.createShipment(id(o), { lines: [{ itemId: lineOf(o), quantity: 1 }] }, { userId: admin._id });
    expect(ship.success).toBe(false);
    expect(ship.message).toMatch(/still has to pay/);
    // … while the other product carries on.
    expect((await wf.setStock(proc, id(o), id(o.items[1]), { stock: 'in_stock' }, req)).lines[1].stage).toBe('to_ship');

    // The same webhook twice: paid once, released once.
    const { pay } = await payExtra(order._id);
    expect(await pay()).toMatchObject({ paid: true });
    expect(await pay()).toMatchObject({ paid: false });
    o = await reload(order);
    expect(stageOf(o)).toBe('stock_check');
    expect(o.workflow.history.filter((h) => h.action === 'product_change_paid')).toHaveLength(1);
    expect(o.totalAmount).toBe(7000);
    const paid = await OrderExtraCharge.findOne({ order: order._id }).lean();
    expect(paid.received).toMatchObject({ purpose: 'product', gst: 305.08, taxable: 1694.92, orderTotal: 7000 });
    const seen = await wf.getOrder(accounts, id(order));
    expect(seen.money.lines[0].priceChange).toMatchObject({ added: 2000, total: 7000 });
    expect(seen.money.priceChange).toMatchObject({ total: 9000 });
    expect(jobs.filter((j) => j.data.event === 'product_change_paid')).toHaveLength(1);
  });

  it('cheaper: a price correction waits for Accounts, no money moves by itself', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 3500);
    await doChange(order, y, -1500);
    let o = await reload(order);
    expect(stageOf(o)).toBe('stock_check');
    expect(o.totalAmount).toBe(7000);
    expect(o.priceCorrections[0]).toMatchObject({ amountPaise: 150000, status: 'awaiting_approval', reason: 'product_changed', units: 1 });
    // The raiser cannot approve it; Accounts can.
    expect(await status(corrections.approve(mkt, id(o), id(o.priceCorrections[0]), {}, req))).toBe(403);
    await corrections.approve(accounts, id(o), id(o.priceCorrections[0]), {}, req);
    o = await reload(order);
    expect(o.priceCorrections[0].status).toBe('approved');
    // It is not a reason anyone can pick by hand.
    expect(await status(corrections.raise(accounts, id(o), { reason: 'product_changed', lineId: lineOf(o), amount: 10, note: 'by hand', clientKey: key() }, req))).toBe(400);
  });

  it('cheaper: the seller\'s Roav Points drop when the money goes back, once', async () => {
    const seller = await makeUser('staff', 'marketing');
    const order = await makeOrder({ salesUser: seller._id, listDate: new Date() });
    const db = mongoose.connection.db;
    await db.collection('payments').insertOne({ order: order._id, amount: 7000, paymentGateway: 'razorpay', gatewayPaymentId: `pay_${key()}`, status: 'completed', createdAt: new Date() });
    const { processOrderById } = await import('../services/incentives/ledgerService.js');
    await processOrderById(id(order));
    await doChange(order, await makeProduct('Roof rail Y', 3500), -1500);
    const reversed = () => db.collection('incentiveledgerentries').find({ order: order._id, type: 'reverse' }).toArray();
    const c = id((await reload(order)).priceCorrections[0]);
    await corrections.approve(accounts, id(order), c, {}, req);
    await processOrderById(id(order));
    expect(await reversed()).toHaveLength(0); // approved, not sent: nothing moves yet
    const payout = { method: 'bank_transfer', reference: 'UTR12345' };
    expect((await corrections.pay(accounts, id(order), c, payout, req)).changed).toBe(true);
    expect((await corrections.pay(accounts, id(order), c, payout, req)).changed).toBe(false);
    const rows = await reversed();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: 'product_changed', component: 'core', centi: -2492, earnerKey: `u:${id(seller)}` });
  });

  it('same price: no money record at all', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 5000);
    await doChange(order, y, 0);
    const o = await reload(order);
    expect(o.productChanges[0].settlement).toBe('none');
    expect(o.priceCorrections || []).toHaveLength(0);
    expect(await OrderExtraCharge.countDocuments()).toBe(0);
    expect(stageOf(o)).toBe('stock_check');
  });

  it('at the old price: needs a reason, which only money people see', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    expect(await status(doChange(order, y, 2000, { absorb: true, absorbReason: '' }))).toBe(400);
    await doChange(order, y, 2000, { absorb: true, absorbReason: 'Customer waited three weeks' });
    expect(await OrderExtraCharge.countDocuments()).toBe(0);
    expect(stageOf(await reload(order))).toBe('stock_check');
    for (const u of [accounts, admin]) {
      const [c] = (await changes.listForOrder(u, id(order))).changes;
      expect(c).toMatchObject({ absorbReason: 'Customer waited three weeks', money: { difference: 2000 } });
    }
    const [c] = (await changes.listForOrder(proc, id(order))).changes;
    expect(c).toMatchObject({ absorbReason: '', money: null, from: { name: 'Roof rail X' }, to: { name: 'Roof rail Y' } });
  });

  it('a changed quantity keeps what was charged on the line', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Side step Y', 2000);
    await doChange(order, y, 1000, { quantity: 3 });
    const o = await reload(order);
    expect(o.items[0]).toMatchObject({ quantity: 3, price: 1666.66 }); // never above ₹5,000
    expect(o.productChanges[0]).toMatchObject({ currentPaise: 500000, newPaise: 600000 });
  });

  it('coupon rupees and the delivery fee stay; money back never passes what was paid', async () => {
    const order = await makeOrder({ discount: 700, couponCode: 'QR10', shippingCost: 200, totalAmount: 6500 });
    const y = await makeProduct('Roof rail Y', 4000);
    const p = await changes.preview(mkt, id(order), lineOf(order), { product: id(y), quantity: 1 });
    expect(p).toMatchObject({ difference: -1000, orderTotal: { now: 6500, after: 5500 } });
    const almostFree = await makeProduct('Sticker', 100);
    expect(await message(changes.preview(mkt, id(order), lineOf(order), { product: id(almostFree), quantity: 1 }))).toMatch(/only ₹4,500 can be sent back/);
    await doChange(order, y, -1000);
    expect(await reload(order)).toMatchObject({ discount: 700, couponCode: 'QR10', shippingCost: 200, totalAmount: 6500 });
  });

  it('a changed product can be changed again, from its real amount', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    const z = await makeProduct('Roof rail Z', 6000);
    await doChange(order, y, 2000);
    expect(await message(doChange(order, z, 1000))).toMatch(/still has to pay/);
    await (await payExtra(order._id)).pay();
    expect(await message(doChange(order, z, -1000))).toMatch(/Only an out-of-stock product/);
    await wf.setStock(proc, id(order), lineOf(order), { stock: 'out_of_stock' }, req);
    await doChange(order, z, -1000); // from ₹7,000, not ₹5,000
    const o = await reload(order);
    expect(o.productChanges.map((c) => [c.from.name, c.to.name])).toEqual([['Roof rail X', 'Roof rail Y'], ['Roof rail Y', 'Roof rail Z']]);
    expect(o.priceCorrections[0].amountPaise).toBe(100000);
  });

  it('money already sent back is spread over the new quantity', async () => {
    const order = await makeOrder({ priceCorrections: [] }, { quantity: 2, price: 2500 });
    const y = await makeProduct('Bar Y', 4000);
    await doChange(order, y, -1000); // ×1
    let o = await reload(order);
    await corrections.approve(accounts, id(o), id(o.priceCorrections[0]), {}, req);
    await wf.setStock(proc, id(o), lineOf(o), { stock: 'out_of_stock' }, req);
    const z = await makeProduct('Bar Z', 2000);
    await doChange(order, z, 0, { quantity: 2 });
    o = await reload(order);
    expect(o.priceCorrections[0]).toMatchObject({ units: 2, amountPaise: 100000 });
  });

  it('variants: priced from the chosen one, and a missing choice is refused', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Bumper', 1, {
      productType: 'variable',
      variants: [{ label: 'Black', price: 5500, stock: 'in', attributes: {} }, { label: 'Red', price: 6500, stock: 'out', attributes: {} }],
    });
    const [black, red] = y.variants;
    expect(await message(doChange(order, y, 0))).toMatch(/select a variant/i);
    expect(await message(doChange(order, y, 0, { variantId: id(red) }))).toMatch(/out of stock/);
    await doChange(order, y, 500, { variantId: id(black) });
    expect((await reload(order)).items[0]).toMatchObject({ variantLabel: 'Black', name: 'Bumper' });
  });

  it('the new product may already be on the order', async () => {
    const order = await makeOrder();
    await doChange(order, mats, -3000);
    const o = await reload(order);
    expect(o.items.map((i) => i.name)).toEqual(['Floor mats', 'Floor mats']);
    expect(o.items.map((i) => id(i._id))).toEqual(order.items.map((i) => id(i._id)));
  });
});

describe('not paid yet', () => {
  const payLater = { paymentStatus: 'pending', paidAt: undefined, source: 'offline', payLater: { approvedAt: new Date(), reason: 'ok' } };

  it('ship-before-payment: the unpaid total itself moves', async () => {
    const order = await makeOrder(payLater);
    const y = await makeProduct('Roof rail Y', 7360);
    await doChange(order, y, 2360);
    const o = await reload(order);
    expect(o).toMatchObject({ totalAmount: 9360, subtotal: 9360, tax: 1427.8 });
    expect(o.items[0].price).toBe(7360);
    expect(await OrderExtraCharge.countDocuments()).toBe(0);
    expect(stageOf(o)).toBe('stock_check');
  });

  it('… but not once a payment link or bank transfer for the old total is out', async () => {
    const y = await makeProduct('Roof rail Y', 7000);
    const linked = await makeOrder({ ...payLater, payLater: { ...payLater.payLater, linkSentAt: new Date() } });
    expect(await message(doChange(linked, y, 2000))).toMatch(/payment link for the old amount/);
    const transfer = await makeOrder({ ...payLater, bankTransferPendingAt: new Date() });
    expect(await message(doChange(transfer, y, 2000))).toMatch(/bank transfer/i);
  });

  it('an ordinary unpaid or part-paid order is refused with the next step', async () => {
    const y = await makeProduct('Roof rail Y', 7000);
    const web = await makeOrder({ paymentStatus: 'pending', status: 'awaiting_payment' });
    expect(await message(doChange(web, y, 2000))).toMatch(/not paid yet/);
    const seller = await makeUser('staff', 'sales');
    const gtm = await makeOrder({ paymentStatus: 'pending', status: 'awaiting_payment', salesUser: seller._id, source: 'offline' });
    expect(await message(doChange(gtm, y, 2000))).toMatch(/quotation/);
  });
});

describe('who and when', () => {
  it('only the marketing head, over HTTP; the browser cannot set an amount', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    const url = `/staff/work/orders/${id(order)}/lines/${lineOf(order)}/change-product`;
    const member = await makeUser('staff', 'marketing');
    for (const u of [admin, accounts, proc, member]) {
      const s = await signIn(u);
      expect((await s.post(`${url}/preview`, { product: id(y), quantity: 1 })).status).toBe(403);
      expect((await s.form(url, input(y, 2000))).status).toBe(403);
    }
    const seen = await changes.listForOrder(mkt, id(order));
    expect(seen.changeable).toEqual([{ lineId: lineOf(order), name: 'Roof rail X', quantity: 1 }]);
    expect((await changes.listForOrder(admin, id(order))).changeable).toEqual([]);
    expect(await status(changes.searchProducts(proc, 'roof'))).toBe(403);
    const s = await signIn(mkt);
    const pre = await s.post(`${url}/preview`, { product: id(y), quantity: 1, price: 1 });
    expect(pre.body.preview.difference).toBe(2000);
    expect((await s.form(url, input(y, 1, { price: 1 }))).status).toBe(409); // not the amount we worked out
    const ok = await s.form(url, input(y, 2000), [PNG]);
    expect(ok.status).toBe(201);
    const file = ok.body.change.agreement.proof[0];
    const path = `/staff/orders/${id(order)}/product-changes/${ok.body.change.id}/proof/${file.id}`;
    expect((await (await signIn(accounts)).get(path)).status).toBe(200);
    expect((await (await signIn(proc)).get(path)).status).toBe(404);
    // The customer sees the change without names, notes or files.
    const mine = await (await signIn(customer)).get(`/orders/${id(order)}`);
    expect(mine.status).toBe(200);
    expect(mine.body.order.productChanges).toEqual([expect.objectContaining({ from: 'Roof rail X', to: 'Roof rail Y' })]);
    expect(JSON.stringify(mine.body)).not.toMatch(/Spoke at noon/);
  });

  it('no change without the customer\'s yes', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    for (const over of [{ agreedHow: '' }, { agreedHow: 'guess' }, { agreedAt: '' }, { agreedAt: new Date(Date.now() + 864e5).toISOString() }]) {
      expect(await status(doChange(order, y, 2000, over))).toBe(400);
    }
    expect((await reload(order)).productChanges || []).toHaveLength(0);
  });

  it('refuses a product that is out of stock, unpublished, deleted, or the same one', async () => {
    const order = await makeOrder();
    const out = await makeProduct('Out', 100, { stock: 'out' });
    const draft = await makeProduct('Draft', 100, { isActive: false });
    expect(await message(doChange(order, out, 0))).toMatch(/out of stock/);
    expect(await message(doChange(order, draft, 0))).toMatch(/no longer on the website/);
    expect(await message(doChange(order, oid(), 0))).toMatch(/no longer on the website/);
    expect(await message(doChange(order, railX, 0))).toMatch(/already on the order/);
  });

  it('refuses a line that is in stock, shipped, cancelled or being refunded', async () => {
    const y = await makeProduct('Roof rail Y', 5000);
    const base = await makeOrder();
    expect(await message(changes.change(mkt, id(base), id(base.items[1]), input(y, 3000), [], req))).toMatch(/Only an out-of-stock product/);
    const shipped = await makeOrder();
    await Order.updateOne({ _id: shipped._id }, { $push: { shipments: { sequence: 1, status: 'packed', lines: [{ itemId: shipped.items[0]._id, quantity: 1 }] } } });
    expect(await message(doChange(shipped, y, 0))).toMatch(/packed or shipped/);
    const cancelled = await makeOrder({ status: 'cancelled' });
    expect(await message(doChange(cancelled, y, 0))).toMatch(/cancelled/);
    const refund = await makeOrder();
    await wf.recordDecision(mkt, id(refund), lineOf(refund), { decision: 'refund' }, req);
    expect(await message(doChange(refund, y, 0))).toMatch(/refund was asked/);
  });
});

describe('exactly one change', () => {
  it('double click, retry and two people at once', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    const z = await makeProduct('Roof rail Z', 8000);
    const same = input(y, 2000);
    const go = (i) => changes.change(mkt, id(order), lineOf(order), i, [], req);
    const results = await Promise.allSettled([go(same), go(same), go(input(z, 3000))]);
    const o = await reload(order);
    expect(o.productChanges).toHaveLength(1);
    expect(await OrderExtraCharge.countDocuments({ order: order._id })).toBe(1);
    const e = await OrderExtraCharge.findOne({ order: order._id }).lean();
    expect(e.amount * 100).toBe(o.productChanges[0].differencePaise);
    expect(id(e._id)).toBe(id(o.productChanges[0].extraCharge));
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    if (o.productChanges[0].to.name === 'Roof rail Y') {
      expect((await go(same)).created).toBe(false); // the retry gets the same change
    }
  });

  it('a price that moved since the preview refuses the change', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    await Product.updateOne({ _id: y._id }, { $set: { price: 7500 } });
    expect(await message(doChange(order, y, 2000))).toMatch(/amounts changed/);
    expect(await OrderExtraCharge.countDocuments()).toBe(0);
  });

  it('racing the customer\'s "wants refund": one of them wins', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    await Promise.allSettled([doChange(order, y, 2000), wf.recordDecision(mkt, id(order), lineOf(order), { decision: 'refund' }, req)]);
    const o = await reload(order);
    const changed = (o.productChanges || []).length === 1;
    expect(changed).toBe(!o.workflow.lines[0].refundRequestedAt);
    expect(await OrderExtraCharge.countDocuments()).toBe(changed ? 1 : 0);
  });
});

describe('the customer does not pay the difference', () => {
  const setup = async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 7000);
    const { change } = await doChange(order, y, 2000, { quantity: 1 });
    return { order, change };
  };

  it('take it back: the old product returns, the record stays, the charge is dead', async () => {
    const { order, change } = await setup();
    expect(await status(changes.settle(admin, id(order), change.id, { action: 'undo', reason: 'Customer said no' }, req))).toBe(403);
    const r = await changes.settle(mkt, id(order), change.id, { action: 'undo', reason: 'Customer said no' }, req);
    expect(r.change.undone.reason).toBe('Customer said no');
    await changes.settle(mkt, id(order), change.id, { action: 'undo', reason: 'Customer said no' }, req); // second click
    const o = await reload(order);
    expect(o.items[0]).toMatchObject({ name: 'Roof rail X', price: 5000, quantity: 1 });
    expect(stageOf(o)).toBe('customer_decision');
    expect((await OrderExtraCharge.findOne({ order: order._id })).status).toBe('cancelled');
    expect(o.workflow.history.filter((h) => h.action === 'product_change_undone')).toHaveLength(1);
    // The same product can be chosen again later.
    await doChange(order, { _id: change.to.productId }, 2000);
  });

  it('the reason for the old price reaches only the money people, on every screen', async () => {
    const { order, change } = await setup();
    const why = 'Repeat buyer, our delay';
    await changes.settle(mkt, id(order), change.id, { action: 'absorb', reason: why }, req);
    const [member, sales, ops] = await Promise.all([makeUser('staff', 'marketing'), makeUser('staff', 'sales', true), makeUser('staff', 'operations')]);
    const urls = [`/orders/${id(order)}`, `/staff/work/orders/${id(order)}`, `/staff/orders/${id(order)}/extra-charges`, `/staff/orders/${id(order)}/product-changes`];
    for (const u of [member, sales, ops, proc]) {
      const s = await signIn(u);
      const texts = await Promise.all(urls.map(async (url) => (await s.get(url)).text));
      expect(texts.filter((t) => t.includes(why))).toEqual([]);
    }
    const a = await signIn(accounts);
    expect((await a.get(urls[3])).body.changes[0].absorbReason).toBe(why);
    // The history still says what happened and to which products.
    const o = await reload(order);
    expect(o.workflow.history.find((h) => h.action === 'product_change_absorbed').note).toBe('Roof rail X → Roof rail Y');
  });

  it('the order itself carries only the old name, new name and date, for staff too', async () => {
    const { order } = await setup();
    for (const u of [admin, mkt, await makeUser('staff', 'marketing')]) {
      const { body } = await (await signIn(u)).get(`/orders/${id(order)}`);
      expect(body.order.productChanges).toEqual([{ lineId: lineOf(order), from: 'Roof rail X', to: 'Roof rail Y', at: expect.any(String) }]);
    }
  });

  it('give it at the old price instead, also after Accounts rejected the charge', async () => {
    const { order, change } = await setup();
    const e = await OrderExtraCharge.findOne({ order: order._id });
    await extras.rejectExtra(accounts, id(e), { note: 'Not agreed' }, req);
    expect(stageOf(await reload(order))).toBe('customer_payment'); // still held
    await changes.settle(mkt, id(order), change.id, { action: 'absorb', reason: 'Long delay, our mistake' }, req);
    const o = await reload(order);
    expect(stageOf(o)).toBe('stock_check');
    expect(o.productChanges[0]).toMatchObject({ settlement: 'absorbed', absorbReason: 'Long delay, our mistake' });
  });

  it('paid after it was taken back: the money is owed back and the order does not move', async () => {
    const { order, change } = await setup();
    const { pay } = await payExtra(order._id);
    await OrderExtraCharge.updateOne({ order: order._id }, { $set: { 'links.0.status': 'cancelled' } });
    await changes.settle(mkt, id(order), change.id, { action: 'undo', reason: 'Customer said no' }, req);
    await pay();
    const e = await OrderExtraCharge.findOne({ order: order._id }).lean();
    expect(e.refund.status).toBe('due');
    expect(e.received).toBeUndefined();
    const o = await reload(order);
    expect(o.items[0].name).toBe('Roof rail X');
    expect(stageOf(o)).toBe('customer_decision');
  });

  it('the amount cannot be edited by hand, and cancelling the product closes the charge', async () => {
    const { order } = await setup();
    const e = await OrderExtraCharge.findOne({ order: order._id });
    expect(await status(extras.editExtra(accounts, id(e), { amount: 5, editReason: 'typo' }, req))).toBe(409);
    const r = await cancellationService.cancelLines(id(order), { lines: [{ itemId: lineOf(order), quantity: 1 }], reason: 'other' }, { userId: admin._id });
    expect(r.success).toBe(true);
    expect((await OrderExtraCharge.findOne({ order: order._id })).status).toBe('cancelled');
  });
});

describe('the supplier side', () => {
  const payment = (order, over = {}) => PaymentRequest.create({
    number: `PR-${key().slice(-6)}`, kind: 'supplier', status: 'paid', team: 'procurement', requestedBy: proc._id, requestedByName: 'P',
    amount: 4000, category: 'supplier', description: 'Rail', payee: { name: 'ARB', method: 'upi', upiId: 'arb@okaxis' },
    order: order._id, orderNumber: 'X', itemIds: [order.items[0]._id], itemNames: ['Roof rail X'], supplier: oid(), ...over,
  });

  it('an open supplier payment blocks it; a paid one must be recorded as credit first', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 5000);
    const pr = await payment(order, { status: 'submitted' });
    expect(await message(doChange(order, y, 0))).toMatch(/still open/);
    await PaymentRequest.updateOne({ _id: pr._id }, { $set: { status: 'paid' } });
    expect(await message(doChange(order, y, 0))).toMatch(/supplier credit/);
    // Procurement can record it while the item is out of stock.
    const before = await Order.findById(order._id).lean();
    expect(supplierRefundReason(before, pr)).toBe('out_of_stock');
    await SupplierLedgerEntry.create({
      supplier: pr.supplier, supplierName: 'ARB', kind: 'refund_due', currency: 'INR', amountPaise: 400000, status: 'pending',
      key: `due:${id(pr)}`, order: order._id, paymentRequest: pr._id, paymentRequestNumber: pr.number, createdBy: proc._id, createdByName: 'P',
    });
    await doChange(order, y, 0);
    const o = await reload(order);
    expect(o.productChanges[0].supplierRequests.map(id)).toEqual([id(pr)]);
    expect(supplierRefundReason(o, pr)).toBe('product_changed');
    // The old payment is not the new product's cost.
    expect(lineCosts(o, [pr.toObject()]).size).toBe(0);
    expect(lineCosts(before, [pr.toObject()]).get(lineOf(order)).costPaise).toBe(400000);
  });

  it('a made-to-order advance blocks it', async () => {
    const order = await makeOrder();
    const y = await makeProduct('Roof rail Y', 5000);
    await payment(order, { deal: oid(), part: 'advance' });
    expect(await message(doChange(order, y, 0))).toMatch(/made to order/);
  });
});

describe('telling the teams', () => {
  it('procurement is told to wait or to start, Accounts what to do, and an uploaded invoice must be replaced', async () => {
    const order = await makeOrder({ gstInvoice: { uploadedAt: new Date(Date.now() - 1000), number: 'INV-1' } });
    const y = await makeProduct('Roof rail Y', 7000);
    await doChange(order, y, 2000);
    const events = jobs.filter((j) => j.name === 'post-team-chat-update').map((j) => j.data);
    expect(events.map((e) => e.event)).toEqual(['product_change_unpaid', 'product_change_accounts']);
    expect(events[1].note).toMatch(/approve the extra ₹2,000.*corrected one/);
    expect((await changes.listForOrder(accounts, id(order))).invoiceNeedsReplacing).toBe(true);
  });
});

describe('the customer email (on; the features screen can switch it off)', () => {
  const setup = async () => {
    const order = await makeOrder();
    const { change } = await doChange(order, await makeProduct('Roof rail Y', 7000), 2000);
    return { order, change };
  };
  let send;
  beforeEach(() => { send = jest.spyOn(emailHandler, 'sendProductChanged').mockResolvedValue({ success: true }); });
  afterEach(async () => { send.mockRestore(); await clearFlags(); });
  const turnOff = async () => {
    await FeatureFlag.create({ app: 'storefront', key: 'product-change-email', enabled: false });
    await clearFlags();
  };

  it('off: sends nothing and marks nothing', async () => {
    const { order, change } = await setup();
    await turnOff();
    expect(await emailProductChange(id(order), change.id)).toEqual({ status: 'off' });
    expect(send).not.toHaveBeenCalled();
    expect((await reload(order)).productChanges[0].emailClaimedAt).toBeUndefined();
  });

  it('on: once per change, even when two workers race; a failure can be retried', async () => {
    const { order, change } = await setup();
    send.mockResolvedValueOnce({ success: false, error: 'busy' });
    await expect(emailProductChange(id(order), change.id)).rejects.toThrow(/busy/);
    const r = await Promise.all([emailProductChange(id(order), change.id), emailProductChange(id(order), change.id)]);
    expect(r.map((x) => x.status).sort()).toEqual(['already-sent', 'sent']);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('on: a change taken back is not announced', async () => {
    const { order, change } = await setup();
    await changes.settle(mkt, id(order), change.id, { action: 'undo', reason: 'Customer said no' }, req);
    expect(await emailProductChange(id(order), change.id)).toEqual({ status: 'not-current' });
  });

  it('says old, new and the difference, and escapes names', () => {
    const c = { from: { name: 'X <b>', quantity: 1 }, to: { name: 'Y', variantLabel: 'Black', quantity: 2 } };
    const of = (settlement, differencePaise) => productChangeEmail({ order: { _id: oid(), shippingAddress: {} }, change: { ...c, settlement, differencePaise } });
    expect(of('extra', 200000).text).toMatch(/Old: X <b>\nNew: Y \(Black\) × 2\n\nYour order number stays the same\.\nPrice difference: ₹2,000 to pay/);
    expect(of('extra', 200000).html).toContain('X &lt;b&gt;');
    expect(of('correction', -150000).text).toMatch(/₹1,500 to be sent back to you/);
    expect(of('absorbed', 200000).text).toMatch(/difference: none/);
    expect(of('repriced', 200000).text).toMatch(/difference: ₹2,000 to pay/);
    expect(of('repriced', -150000).text).toMatch(/difference: ₹1,500 less to pay/);
  });
});
