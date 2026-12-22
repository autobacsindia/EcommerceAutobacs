/**
 * Carkart orders (services/partnerQuotationService.js): cart → request → quote → order.
 *
 * Money and safety rules this file holds:
 *   - only the server prices; anything the app adds to the body is refused
 *   - double send = one quotation, double accept = one order, also at the same moment
 *   - nobody but the buyer (and sales) sees a quote or order; unshared edits stay hidden
 *   - accept re-checks price and stock; expired and changed quotes are refused
 *   - a request has no seller until one takes it; two sellers cannot both take it
 *   - orders belong to one customer record per partner, never to an account that
 *     only shares the partner's email or phone
 */
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { amountLeak } = await import('./helpers/amountLeak.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: Product } = await import('../models/Product.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: PartnerCart } = await import('../models/PartnerCart.js');
const { default: SalesQuotation } = await import('../models/SalesQuotation.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const quotes = await import('../services/salesQuotationService.js');
const partner = await import('../services/partnerQuotationService.js');
const approvals = await import('../services/quotationApprovalService.js');
const { feed } = await import('../services/supplierPortal/notifications.js');
const { buyerEmailFor, ensureBuyerUser } = await import('../services/supplierPortal/shop/buyerUser.js');

const S = '/api/v1/partner/shop';
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const as = (token) => {
  const call = (m, url, body) => {
    const r = request(app)[m](`${S}${url}`).set('Authorization', `Bearer ${token}`);
    return body === undefined ? r : r.send(body);
  };
  return { get: (u) => call('get', u), post: (u, b = {}) => call('post', u, b), put: (u, b) => call('put', u, b) };
};

let seq = 0;
const GSTIN = '27AAPFU0939F1ZV';
async function buyer(over = {}) {
  seq += 1;
  const email = `co${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Kerala Spares ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), roles: { warehouse: false, buyer: true }, gstin: GSTIN, ...over,
  });
  return { account, api: as(signSupplierToken(account)) };
}
const staff = (over = {}) => {
  seq += 1;
  return User.create({ name: `Seller ${seq}`, email: `sell${seq}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role: 'staff', staff: { team: 'sales', isHead: false, active: true, ...over } });
};
// 5% under the website price, so no approval is needed unless a test asks for it.
const product = (over = {}) => {
  seq += 1;
  return Product.create({
    name: `Brake pad ${seq}`, slug: `cko-${seq}`, sku: `CKO-${seq}`, description: 'x'.repeat(30), price: 1000, stock: 'in', isActive: true,
    tradePricing: { price: 950, breaks: [{ minQty: 10, price: 920 }] }, ...over,
  });
};
const ADDRESS = { houseNumber: 'Shop 4B', addressLine1: 'MG Road, Edappally', city: 'Kochi', state: 'Kerala', postalCode: '682024' };
const send = (b, over = {}) => b.api.post('/send', { clientKey: `key-${b.account._id}`, shippingAddress: ADDRESS, ...over });
const put = (b, p, quantity) => b.api.put('/cart/items', { productId: String(p._id), quantity });

async function requested(qty = 2, over = {}) {
  const b = await buyer();
  const p = await product(over);
  await put(b, p, qty);
  const res = await send(b, { shippingAddress: { ...ADDRESS, fullName: 'Unni', phone: '9812345678' } });
  expect(res.status).toBe(201);
  return { ...b, product: p, quote: res.body.quote };
}
async function shared(qty = 2, over = {}) {
  const r = await requested(qty, over);
  const seller = await staff();
  await partner.claimQuotation(seller, r.quote.id, req);
  await partner.shareQuotation(seller, r.quote.id, req);
  return { ...r, seller };
}
const accept = (r, version = 1) => r.api.post(`/quotes/${r.quote.id}/accept`, { version });
const editInput = (p, over = {}) => ({
  customer: { name: 'Changed Name', phone: '9000000009' }, shippingAddress: ADDRESS,
  items: [{ product: String(p._id), quantity: 2, offerPrice: 940 }], ...over,
});

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('sending an order', () => {
  it('makes an unassigned B2B quotation priced from trade price and quantity prices, and no order', async () => {
    const b = await buyer();
    const [p1, p2] = [await product(), await product()];
    await put(b, p1, 10);
    await put(b, p2, 9);
    const res = await send(b, { note: 'Need before Friday' });
    expect(res.status).toBe(201);
    expect(res.body.quote).toMatchObject({ state: 'requested', isEstimate: true, canAccept: false, note: 'Need before Friday', totalPaise: 920000 + 855000 });
    expect(res.body.quote.lines.map((l) => [l.quantity, l.unitPricePaise])).toEqual([[10, 92000], [9, 95000]]);
    const q = await SalesQuotation.findById(res.body.quote.id).lean();
    expect(q).toMatchObject({ status: 'open', salesUser: null, totalAmount: 17750, buyer: { type: 'enterprise', gstin: GSTIN, legalName: b.account.companyName } });
    expect(q.buyer.billingAddress).toMatchObject({ addressLine1: 'Shop 4B, MG Road, Edappally', city: 'Kochi' });
    expect(await Order.countDocuments()).toBe(0);
    expect((await b.api.get('/cart')).body.cart.lineCount).toBe(0);
    expect((await b.api.get('/send-details')).body).toMatchObject({ company: { gstinOk: true }, lastShippingAddress: { houseNumber: 'Shop 4B' } });
  });

  it('refuses any price, total or item list from the app', async () => {
    const b = await buyer();
    await put(b, await product(), 2);
    for (const extra of [{ totalPaise: 1 }, { items: [{ price: 1 }] }, { discount: { percent: 90 } }, { buyer: { type: 'individual' } }, { salesUser: 'x' }]) {
      const res = await send(b, extra);
      expect([res.status, res.body.code]).toEqual([400, 'UNKNOWN_FIELDS']);
    }
    expect(await SalesQuotation.countDocuments()).toBe(0);
  });

  it('the same key is one quotation: retried, and sent twice at the same moment', async () => {
    const b = await buyer();
    await put(b, await product(), 2);
    const both = await Promise.all([send(b), send(b), send(b)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(both.map((r) => r.body.quote.id)).size).toBe(1);
    // A cart filled again since is not emptied by a late retry, nor ordered by it.
    await put(b, await product(), 5);
    const late = await send(b);
    expect([late.status, late.body.replayed]).toEqual([200, true]);
    expect((await b.api.get('/cart')).body.cart.lineCount).toBe(1);
    expect(await SalesQuotation.countDocuments()).toBe(1);
    // Another buyer may use the same key.
    const other = await buyer();
    await put(other, await product(), 1);
    expect((await other.api.post('/send', { clientKey: `key-${b.account._id}`, shippingAddress: ADDRESS })).status).toBe(201);
  });

  it('finishes emptying the cart when the first try stopped half way', async () => {
    const r = await requested();
    await PartnerCart.updateOne({ _id: r.account._id }, { $set: { rev: 1, items: [{ product: r.product._id, name: 'x', quantity: 2 }] } });
    expect((await send(r)).body.replayed).toBe(true);
    expect((await r.api.get('/cart')).body.cart.lineCount).toBe(0);
  });

  it('refuses an empty cart, unavailable lines, a missing GST number and a bad address', async () => {
    const b = await buyer();
    expect((await send(b)).body.code).toBe('CART_EMPTY');
    const p = await product();
    await put(b, p, 2);
    expect((await send(b, { shippingAddress: { ...ADDRESS, postalCode: '12' } })).body).toMatchObject({ code: 'INVALID_FIELD', field: 'shippingAddress.postalCode' });
    expect((await send(b, { shippingAddress: { ...ADDRESS, houseNumber: '' } })).body.field).toBe('shippingAddress.houseNumber');
    expect((await send(b, { shippingAddress: undefined })).status).toBe(400);
    expect((await send(b, { clientKey: 'x' })).status).toBe(400);
    await Product.updateOne({ _id: p._id }, { $set: { stock: 'out' } });
    const out = await send(b);
    expect([out.status, out.body.code, out.body.lines[0].state]).toEqual([409, 'CART_PROBLEMS', 'out_of_stock']);
    const noGst = await buyer({ gstin: '' });
    await put(noGst, await product(), 1);
    expect((await send(noGst)).body.code).toBe('GSTIN_REQUIRED');
    expect(await SalesQuotation.countDocuments()).toBe(0);
  });
});

describe('sales picks it up', () => {
  it('every seller sees it; one takes it; others and support do not get it', async () => {
    const r = await requested();
    const [a, b, support, head] = [await staff(), await staff(), await staff({ subRole: 'support' }), await staff({ isHead: true })];
    for (const who of [a, b, head]) expect((await quotes.listQuotations(who, { status: 'carkart' })).quotations.map((q) => q.id)).toEqual([r.quote.id]);
    expect((await quotes.listQuotations(a, { status: 'open' })).quotations).toHaveLength(0);
    expect((await quotes.getQuotation(a, r.quote.id)).partner).toMatchObject({ unclaimed: true, shared: false, companyName: r.account.companyName });
    // Nobody works on it before taking it, the head included.
    for (const who of [a, head]) {
      for (const act of [quotes.updateQuotation(who, r.quote.id, editInput(r.product), req), quotes.acceptQuotation(who, r.quote.id, req), partner.shareQuotation(who, r.quote.id, req), quotes.cancelQuotation(who, r.quote.id, req)]) {
        await expect(act).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/Take this request first/) });
      }
    }
    await expect(partner.claimQuotation(support, r.quote.id, req)).rejects.toMatchObject({ statusCode: 403 });
    const race = await Promise.allSettled([partner.claimQuotation(a, r.quote.id, req), partner.claimQuotation(b, r.quote.id, req)]);
    expect(race.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const winner = race[0].status === 'fulfilled' ? a : b;
    const loser = winner === a ? b : a;
    expect((await partner.claimQuotation(winner, r.quote.id, req)).salesPerson).toBe(winner.name);
    await expect(partner.claimQuotation(loser, r.quote.id, req)).rejects.toThrow(/already taken/);
    await expect(quotes.getQuotation(loser, r.quote.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await quotes.listQuotations(loser, { status: 'carkart' })).quotations).toHaveLength(0);
  });

  it('a normal quotation cannot be claimed or shared', async () => {
    const [a, b] = [await staff(), await staff()];
    const p = await product();
    const q = await quotes.createQuotation(a, { ...editInput(p), customer: { name: 'Walk in', phone: '9000000009' } }, req);
    await expect(partner.claimQuotation(b, q.id, req)).rejects.toMatchObject({ statusCode: 404 });
    await expect(partner.shareQuotation(a, q.id, req)).rejects.toMatchObject({ statusCode: 409 });
    await expect(quotes.updateQuotation(a, q.id, editInput(p, { items: [{ product: String(p._id), quantity: 101 }] }), req)).rejects.toThrow(/between 1 and 100/);
  });

  it('above 10% off still needs approval before the buyer sees it', async () => {
    const r = await requested(1, { tradePricing: { price: 700, breaks: [] } });
    const [seller, head] = [await staff(), await staff({ isHead: true })];
    await partner.claimQuotation(seller, r.quote.id, req);
    await expect(partner.shareQuotation(seller, r.quote.id, req)).rejects.toThrow(/approval/);
    await approvals.requestApproval(seller, r.quote.id, { reason: 'Trade price' }, req);
    await approvals.decideApproval(head, r.quote.id, { decision: 'approve' }, req);
    await partner.shareQuotation(seller, r.quote.id, req);
    expect((await accept(r)).status).toBe(201);
    expect((await Order.findOne().lean()).discountApproval.percent).toBe(30);
  });

  it('an edit keeps the company, allows bulk quantities and hides the new version until shared', async () => {
    const r = await shared();
    const items = [{ product: String(r.product._id), quantity: 500, offerPrice: 915 }];
    const edited = await quotes.updateQuotation(r.seller, r.quote.id, editInput(r.product, { items, buyer: { type: 'enterprise', legalName: 'Someone Else', gstin: '29AAGCB7383J1Z4' } }), req);
    expect(edited).toMatchObject({ version: 2, totalAmount: 457500, buyer: { legalName: r.account.companyName, gstin: GSTIN }, customer: { name: 'Ravi' }, partner: { shared: false } });
    // The delivery contact the buyer gave is kept (the panel form does not show it).
    expect((await SalesQuotation.findById(r.quote.id).lean()).shippingAddress).toMatchObject({ fullName: 'Unni', phone: '9812345678' });
    const seen = (await r.api.get(`/quotes/${r.quote.id}`)).body.quote;
    expect(seen).toMatchObject({ state: 'updating', version: 1, canAccept: false, totalPaise: 190000 });
    expect(JSON.stringify(seen)).not.toMatch(amountLeak([457500, 915]));
    for (const v of [1, 2]) expect((await accept(r, v)).body.code).toBe('QUOTE_CHANGED');
    await partner.shareQuotation(r.seller, r.quote.id, req);
    expect((await accept(r, 1)).body.code).toBe('QUOTE_CHANGED');
    expect((await accept(r, 2)).status).toBe(201);
    expect((await Order.findOne().lean()).totalAmount).toBe(457500);
  });

  it('tells the buyer once per shared version, and never a warehouse-only partner', async () => {
    const r = await requested();
    const quoteItems = async () => (await feed({ _id: r.account._id })).notifications.filter((n) => n.target.type === 'quote');
    expect(await quoteItems()).toEqual([]);
    const seller = await staff();
    await partner.claimQuotation(seller, r.quote.id, req);
    await partner.shareQuotation(seller, r.quote.id, req);
    const before = await SalesQuotation.findById(r.quote.id).lean();
    await partner.shareQuotation(seller, r.quote.id, req);
    expect((await SalesQuotation.findById(r.quote.id).lean()).partner.sharedAt).toEqual(before.partner.sharedAt);
    expect(await quoteItems()).toMatchObject([{ id: `quote:${r.quote.id}:1`, kind: 'enquiry', target: { type: 'quote', id: r.quote.id } }]);
    await SupplierAccount.updateOne({ _id: r.account._id }, { $set: { 'roles.buyer': false } });
    expect(await quoteItems()).toEqual([]);
  });
});

describe('accepting', () => {
  it('makes one B2B order at the quoted price for the linked customer', async () => {
    const r = await shared();
    const res = await accept(r);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ replayed: false, quote: { state: 'accepted', orderId: res.body.orderId } });
    const o = await Order.findById(res.body.orderId).lean();
    expect(o).toMatchObject({ status: 'awaiting_payment', paymentStatus: 'pending', totalAmount: 1900, buyer: { type: 'enterprise', gstin: GSTIN }, buyerTypeCheck: { status: 'pending', type: 'b2b' }, updatesEmail: r.account.email });
    expect(String(o.salesUser)).toBe(String(r.seller._id));
    expect(o.paymentLinkId).toBeNull();
    const user = await User.findById(o.user).lean();
    expect(user).toMatchObject({ role: 'customer', email: buyerEmailFor(r.account._id), partnerAccount: r.account._id });
    expect(String((await SupplierAccount.findById(r.account._id).lean()).buyerUserId)).toBe(String(user._id));
  });

  it('twice, and twice at the same moment, is one order and one customer record', async () => {
    const r = await shared();
    const both = await Promise.all([accept(r), accept(r), accept(r)]);
    expect(both.filter((x) => x.status === 201)).toHaveLength(1);
    for (const x of both.filter((y) => y.status !== 201)) expect(x.status === 200 || x.body.code === 'ACCEPT_IN_PROGRESS').toBe(true);
    const again = await accept(r);
    expect([again.status, again.body.replayed]).toEqual([200, true]);
    expect(await Order.countDocuments()).toBe(1);
    expect(await User.countDocuments({ partnerAccount: r.account._id })).toBe(1);
    const second = await Promise.all(Array.from({ length: 5 }, () => ensureBuyerUser(r.account._id)));
    expect(new Set(second.map((s) => s.userId)).size).toBe(1);
  });

  it('a seller accepting for the buyer uses the same customer record', async () => {
    const r = await shared();
    const { orderId } = await quotes.acceptQuotation(r.seller, r.quote.id, req);
    expect(String((await Order.findById(orderId).lean()).user)).toBe(String((await SupplierAccount.findById(r.account._id).lean()).buyerUserId));
    expect((await accept(r)).body).toMatchObject({ replayed: true, orderId });
    expect((await r.api.get(`/orders/${orderId}`)).status).toBe(200);
  });

  it('a trade price change does not change a shared quote; a website price below it stops it', async () => {
    const up = await shared();
    await Product.updateOne({ _id: up.product._id }, { $set: { 'tradePricing.price': 990, price: 1100 } });
    expect((await accept(up)).status).toBe(201);
    expect((await Order.findOne().lean()).totalAmount).toBe(1900);
    const down = await shared();
    await Product.updateOne({ _id: down.product._id }, { $set: { price: 900 } });
    const res = await accept(down);
    expect([res.status, res.body.code]).toEqual([409, 'QUOTE_NEEDS_UPDATE']);
    expect(await Order.countDocuments()).toBe(1);
    expect((await SalesQuotation.findById(down.quote.id).lean()).status).toBe('open');
  });

  it('refuses out of stock, expired, not shared, cancelled, and a missing version', async () => {
    const stock = await shared();
    await Product.updateOne({ _id: stock.product._id }, { $set: { stock: 'out' } });
    expect((await accept(stock)).body.code).toBe('QUOTE_NEEDS_UPDATE');
    const late = await shared();
    await SalesQuotation.updateOne({ _id: late.quote.id }, { $set: { validUntil: new Date(Date.now() - 1000) } });
    expect((await accept(late)).body.code).toBe('QUOTE_EXPIRED');
    expect((await late.api.get(`/quotes/${late.quote.id}`)).body.quote).toMatchObject({ state: 'expired', canAccept: false });
    const early = await requested();
    expect((await accept(early)).body.code).toBe('QUOTE_NOT_READY');
    const gone = await shared();
    await quotes.cancelQuotation(gone.seller, gone.quote.id, req);
    expect((await accept(gone)).body.code).toBe('QUOTE_CANCELLED');
    expect((await gone.api.post(`/quotes/${gone.quote.id}/accept`, {})).status).toBe(400);
    expect((await gone.api.post(`/quotes/${gone.quote.id}/accept`, { version: 1, totalPaise: 1 })).body.code).toBe('UNKNOWN_FIELDS');
    expect(await Order.countDocuments()).toBe(0);
  });

  it('never uses a website account that only has the same email or phone', async () => {
    const r = await shared();
    const person = await User.create({ name: 'Real Person', email: r.account.email, phone: r.account.phone, passwordHash: 'x' });
    const o = await Order.findById((await accept(r)).body.orderId).lean();
    expect(String(o.user)).not.toBe(String(person._id));
    expect((await User.findById(person._id).lean()).businessProfile).toBeUndefined();
  });

  it('refuses a record that took the internal email, and a link to someone else', async () => {
    const r = await shared();
    const squatter = await User.create({ name: 'X', email: buyerEmailFor(r.account._id), passwordHash: 'x' });
    expect((await accept(r)).body.code).toBe('BUYER_RECORD');
    await User.deleteOne({ _id: squatter._id });
    const person = await User.create({ name: 'Y', email: 'y@example.test', passwordHash: 'x' });
    await SupplierAccount.updateOne({ _id: r.account._id }, { $set: { buyerUserId: person._id } });
    expect((await accept(r)).body.code).toBe('BUYER_RECORD');
    expect(await Order.countDocuments()).toBe(0);
  });
});

describe('the buyer\'s quotes and orders', () => {
  it('another buyer gets 404, a warehouse-only partner 403, a suspended buyer can only read', async () => {
    const r = await shared();
    const { orderId } = (await accept(r)).body;
    const other = await buyer();
    const warehouse = await buyer({ roles: { warehouse: true, buyer: false } });
    const calls = (api) => [api.get(`/quotes/${r.quote.id}`), api.post(`/quotes/${r.quote.id}/accept`, { version: 1 }), api.get(`/orders/${orderId}`), api.post(`/orders/${orderId}/again`), api.get(`/orders/${orderId}/invoice`), api.get(`/orders/${orderId}/invoice/file`)];
    for (const res of await Promise.all(calls(other.api))) expect(res.status).toBe(404);
    for (const res of await Promise.all([...calls(warehouse.api), warehouse.api.get('/quotes'), warehouse.api.get('/orders'), warehouse.api.post('/send'), warehouse.api.get('/send-details')])) expect([res.status, res.body.code]).toEqual([403, 'SUPPLIER_ROLE']);
    expect((await other.api.get('/quotes')).body).toMatchObject({ quotes: [], nextCursor: null });
    expect((await other.api.get('/orders')).body).toMatchObject({ orders: [], nextCursor: null });
    await SupplierAccount.updateOne({ _id: r.account._id }, { $set: { status: 'suspended' } });
    expect((await r.api.get(`/orders/${orderId}`)).status).toBe(200);
    expect((await r.api.get('/quotes')).status).toBe(200);
    expect((await accept(r)).body.code).toBe('SUPPLIER_STATUS');
    expect((await r.api.post(`/orders/${orderId}/again`)).body.code).toBe('SUPPLIER_STATUS');
  });

  it('shows how to pay, parcels and the invoice, and nothing internal', async () => {
    const r = await shared();
    const { orderId } = (await accept(r)).body;
    let { order } = (await r.api.get(`/orders/${orderId}`)).body;
    expect(order).toMatchObject({ status: 'awaiting_payment', totalPaise: 190000, invoice: null, parcels: [], payment: { paidPaise: 0, duePaise: 190000, links: [], payTo: null, bankSlipBeingChecked: false, payLater: null } });
    expect((await r.api.get(`/orders/${orderId}/invoice`)).body.code).toBe('NO_INVOICE');
    const itemId = (await Order.findById(orderId).lean()).items[0]._id;
    const later = new Date(Date.now() + 3600e3);
    await Order.collection.updateOne({ _id: (await Order.findById(orderId))._id }, {
      $set: {
        paymentParts: [{ amount: 900, linkId: 'a', linkUrl: 'https://rzp.io/a', expiresAt: later, status: 'paid' }, { amount: 1000, linkId: 'b', linkUrl: 'https://rzp.io/b', expiresAt: later, status: 'pending' }],
        gstInvoice: { number: 'RV-1', date: '2026-12-22', uploadedAt: new Date(), uploadedByName: 'Secret Accountant', file: { publicId: 'k', provider: 'cloudinary' } },
        shipments: [{ sequence: 1, status: 'shipped', trackingNumber: 'AWB1', carrier: { name: 'DTDC', trackingUrl: 'https://t/1' }, lines: [{ itemId, quantity: 2 }], shippedAt: new Date(), proofPhoto: { publicId: 'private-photo' }, trackingSteps: [{ status: 'in_transit', at: new Date(), byName: 'Secret Packer' }] }],
        'workflow.lines': [{ supplierName: 'Secret Supplier' }],
      },
    });
    const res = await r.api.get(`/orders/${orderId}`);
    ({ order } = res.body);
    expect(order.payment).toMatchObject({ paidPaise: 90000, duePaise: 100000, links: [{ amountPaise: 100000, url: 'https://rzp.io/b' }] });
    expect(order.parcels[0]).toMatchObject({ courier: 'DTDC', trackingNumber: 'AWB1', lines: [{ name: r.product.name, quantity: 2 }] });
    expect(order.invoice).toEqual({ number: 'RV-1', date: '2026-12-22' });
    expect(res.text).not.toMatch(/Secret|private-photo|Seller|autobacs\.invalid/);
    expect((await r.api.get(`/orders/${orderId}/invoice`)).body.code).toBe('USE_FILE');
    await Order.collection.updateOne({ _id: (await Order.findById(orderId))._id }, { $set: { status: 'cancelled' } });
    expect((await r.api.get(`/orders/${orderId}`)).body.order.payment).toMatchObject({ duePaise: 0, links: [] });
  });

  it('"order again" uses today\'s prices, leaves out what cannot be bought, and is safe to repeat', async () => {
    const b = await buyer();
    const [p1, p2] = [await product(), await product()];
    await put(b, p1, 2);
    await put(b, p2, 3);
    const quote = (await send(b)).body.quote;
    const seller = await staff();
    await partner.claimQuotation(seller, quote.id, req);
    await partner.shareQuotation(seller, quote.id, req);
    const { orderId } = (await b.api.post(`/quotes/${quote.id}/accept`, { version: 1 })).body;
    await Product.updateOne({ _id: p1._id }, { $set: { 'tradePricing.price': 940 } });
    await Product.updateOne({ _id: p2._id }, { $set: { stock: 'out' } });
    for (let i = 0; i < 2; i += 1) {
      const { body } = await b.api.post(`/orders/${orderId}/again`);
      expect(body.skipped).toEqual([{ name: p2.name, reason: 'out_of_stock' }]);
      expect(body.cart).toMatchObject({ lineCount: 1, subtotalPaise: 188000, canSend: true });
    }
  });

  it('pages quotes and orders with a cursor', async () => {
    const r = await shared();
    const { orderId } = (await accept(r)).body;
    const q = await SalesQuotation.findById(r.quote.id).lean();
    const o = await Order.findById(orderId).lean();
    const more = Array.from({ length: 24 }, (_, i) => i);
    await SalesQuotation.insertMany(more.map((i) => ({ ...q, _id: undefined, order: null, number: `QT-X${i}`, partner: { ...q.partner, clientKey: `copy-${i}` } })));
    await Order.collection.insertMany(more.map((i) => { const { _id, ...rest } = o; return { ...rest, createdAt: new Date(Date.now() - i * 1000) }; }));
    for (const what of ['quotes', 'orders']) {
      const one = (await r.api.get(`/${what}`)).body;
      const two = (await r.api.get(`/${what}?cursor=${encodeURIComponent(one.nextCursor)}`)).body;
      expect([one[what].length, two[what].length, two.nextCursor]).toEqual([20, 5, null]);
      expect(new Set([...one[what], ...two[what]].map((x) => x.id)).size).toBe(25);
    }
  });
});
