/**
 * Autobacs Partner — dashboard, product search / stock filters, and the new
 * Updates items (stock running low, price change checked).
 *
 * What must hold:
 *   - dashboard counts by status; stock units and value at the SUPPLIER'S cost
 *     (variants at their own cost); low / out counts; the lowest-stock list
 *   - open enquiries not yet answered by THIS supplier; not linked → 0 / null
 *   - search is escaped (a "." is a dot), covers title / SKU / brand / part no. /
 *     barcode / variant SKU, and never crosses suppliers; stock filters low / out / untracked
 *   - "running low" appears once per crossing, and goes away once restocked
 *   - "price change checked" shows only the supplier's own new cost — never our price
 *   - stock activity cannot crowd product reviews out of the feed
 *   - no forbidden key in any response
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
const mongoose = (await import('mongoose')).default;
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: Supplier } = await import('../models/Supplier.js');
const { default: SupplierListing } = await import('../models/SupplierListing.js');
const { default: SupplierEnquiry } = await import('../models/SupplierEnquiry.js');
const { default: SupplierPriceReview } = await import('../models/SupplierPriceReview.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { FORBIDDEN_SUPPLIER_KEYS } = await import('../utils/supplierPortalView.js');
const { alertFor } = await import('../services/supplierPortal/stock.js');

const P = '/api/v1/partner';
const FORBIDDEN = new Set([...FORBIDDEN_SUPPLIER_KEYS, 'decidedPrice', 'suggestedPrice', 'priceAtRaise']);
const responses = [];
function forbiddenPaths(value, path = '$') {
  if (Array.isArray(value)) return value.flatMap((v, i) => forbiddenPaths(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [...(FORBIDDEN.has(k) ? [`${path}.${k}`] : []), ...forbiddenPaths(v, `${path}.${k}`)]);
  }
  return [];
}
const track = async (pending) => { const res = await pending; responses.push({ url: res.req?.path, body: res.body }); return res; };
const as = (token) => ({
  get: (url) => track(request(app).get(`${P}${url}`).set('Authorization', `Bearer ${token}`)),
  post: (url, body = {}) => track(request(app).post(`${P}${url}`).set('Authorization', `Bearer ${token}`).send(body)),
  patch: (url, body = {}) => track(request(app).patch(`${P}${url}`).set('Authorization', `Bearer ${token}`).send(body)),
});

beforeAll(async () => { await dbHandler.connect(); await SupplierListing.syncIndexes(); });
afterEach(async () => {
  const leaks = responses.flatMap((r) => forbiddenPaths(r.body).map((p) => `${r.url} ${p}`));
  responses.length = 0;
  expect(leaks).toEqual([]);
  await dbHandler.clearDatabase();
});
afterAll(async () => { await dbHandler.closeDatabase(); });

let seq = 0;
async function supplier({ linked = true } = {}) {
  seq += 1;
  const s = linked ? await Supplier.create({ name: `Sharma ${seq}`, nameKey: `sharma ${seq}`, payment: { method: 'none' } }) : null;
  const email = `d${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), supplierId: s?._id ?? null,
  });
  return { supplier: s, account, api: as(signSupplierToken(account)) };
}
const add = async (api, body) => (await api.post('/listings', { costPaise: 10000, gstPct: 18, ...body })).body.listing;

describe('dashboard', () => {
  test('counts, units, value at their own cost (variants at theirs), low / out, lowest list', async () => {
    const { account, api } = await supplier();
    const a = await add(api, { title: 'Pads', openingQty: 10, lowStockAt: 3 }); // 10 × ₹100
    const b = await add(api, { title: 'Bulb', openingQty: 2, lowStockAt: 5 }); // low
    await add(api, { title: 'Mats', openingQty: 0 }); // out
    await add(api, { title: 'Not counted' }); // untracked
    const w = await add(api, { title: 'Wiper', variants: [{ name: '16', costPaise: 5000 }, { name: '22' }] });
    await api.post(`/listings/${w.id}/stock`, { type: 'in', qty: 4, variantId: w.variants[0].id }); // 4 × ₹50
    await api.post(`/listings/${w.id}/stock`, { type: 'in', qty: 1, variantId: w.variants[1].id }); // 1 × ₹100
    await SupplierListing.updateOne({ _id: a.id }, { status: 'live' });
    await SupplierListing.updateOne({ _id: b.id }, { status: 'changes_requested' });
    const gone = await add(api, { title: 'Gone', openingQty: 50 });
    await SupplierListing.updateOne({ _id: gone.id }, { status: 'withdrawn' });
    // Another supplier's stock never counts.
    const other = await supplier();
    await add(other.api, { title: 'Theirs', openingQty: 999 });

    const res = await api.get('/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.products).toEqual({ total: 5, live: 1, waiting: 0, needsFix: 1, drafts: 3 });
    expect(res.body.stock).toEqual({ tracked: 4, units: 17, valuePaise: 10 * 10000 + 2 * 10000 + 0 + 4 * 5000 + 1 * 10000, low: 1, out: 1 });
    expect(res.body.lowStock.map((r) => [r.title, r.qty, r.state])).toEqual([['Mats', 0, 'out'], ['Bulb', 2, 'low']]);
    expect(res.body.recentMoves.length).toBe(5);
    expect(res.body.owedPaise).toBe(0);
    expect(account).toBeTruthy();
  });

  test('enquiries waiting = open and not answered by me; not linked → 0 and no money', async () => {
    const me = await supplier();
    const other = await supplier();
    const staff = new mongoose.Types.ObjectId();
    const enq = (over) => SupplierEnquiry.create({ ref: `ENQ-${seq}-${Math.random()}`, items: [{ name: 'Pads', qty: 1 }], createdBy: staff, createdByName: 'S', ...over });
    await enq({ suppliers: [{ supplier: me.supplier._id, name: 'a' }] });
    await enq({ suppliers: [{ supplier: me.supplier._id, name: 'a', repliedAt: new Date() }] });
    await enq({ suppliers: [{ supplier: me.supplier._id, name: 'a' }], status: 'closed' });
    await enq({ suppliers: [{ supplier: other.supplier._id, name: 'b' }, { supplier: me.supplier._id, name: 'a' }], status: 'replied' });
    expect((await me.api.get('/dashboard')).body.enquiriesWaiting).toBe(2);
    const lone = await supplier({ linked: false });
    const r = await lone.api.get('/dashboard');
    expect(r.body).toMatchObject({ linked: false, enquiriesWaiting: 0, owedPaise: null });
  });
});

describe('product search and stock filters', () => {
  test('search covers title / SKU / brand / part no. / barcode / variant SKU; escaped; mine only', async () => {
    const { api } = await supplier();
    await add(api, { title: 'LED bulb H4', sku: 'OS-H4', brand: 'Osram' });
    await add(api, { title: 'Brake pads', partNumber: 'P30056', barcode: '8901234567890' });
    await add(api, { title: 'Wiper', variants: [{ name: '16', sku: 'BO-WB-16' }] });
    await add(api, { title: 'a.b part' });
    await add(api, { title: 'axb part' });
    const other = await supplier();
    await add(other.api, { title: 'LED bulb H7' });
    const titles = async (q) => (await api.get(`/listings?q=${encodeURIComponent(q)}`)).body.listings.map((l) => l.title).sort();
    expect(await titles('led')).toEqual(['LED bulb H4']);
    expect(await titles('os-h4')).toEqual(['LED bulb H4']);
    expect(await titles('osram')).toEqual(['LED bulb H4']);
    expect(await titles('p30056')).toEqual(['Brake pads']);
    expect(await titles('8901234567890')).toEqual(['Brake pads']);
    expect(await titles('WB-16')).toEqual(['Wiper']);
    expect(await titles('a.b')).toEqual(['a.b part']);
    expect(await titles('(')).toEqual([]);
    expect((await api.get(`/listings?q=${'x'.repeat(61)}`)).status).toBe(400);
  });

  test('stock filters: low / out / untracked; bad value 400; paging still works with a filter', async () => {
    const { api } = await supplier();
    await add(api, { title: 'Low', openingQty: 2, lowStockAt: 5 });
    await add(api, { title: 'Out', openingQty: 0 });
    await add(api, { title: 'Fine', openingQty: 50, lowStockAt: 5 });
    await add(api, { title: 'Untracked' });
    for (let i = 0; i < 3; i += 1) await add(api, { title: `Low ${i}`, openingQty: 1, lowStockAt: 2 });
    const list = async (stock) => (await api.get(`/listings?stock=${stock}`)).body.listings.map((l) => l.title).sort();
    expect(await list('out')).toEqual(['Out']);
    expect(await list('untracked')).toEqual(['Untracked']);
    expect(await list('low')).toEqual(['Low', 'Low 0', 'Low 1', 'Low 2']);
    expect((await api.get('/listings?stock=lots')).status).toBe(400);
    const p1 = await api.get('/listings?stock=low&limit=2');
    const p2 = await api.get(`/listings?stock=low&limit=2&cursor=${p1.body.nextCursor}`);
    expect([...p1.body.listings, ...p2.body.listings].map((l) => l.id).length).toBe(4);
    expect(new Set([...p1.body.listings, ...p2.body.listings].map((l) => l.id)).size).toBe(4);
  });
});

describe('Updates: stock and price checks', () => {
  test('alertFor: only when it gets worse', () => {
    expect(alertFor(10, 3, 5, true)).toBe('low');
    expect(alertFor(3, 2, 5, true)).toBeNull();
    expect(alertFor(3, 0, 5, true)).toBe('out');
    expect(alertFor(0, 3, 5, true)).toBeNull();
    expect(alertFor(0, 0, 0, false)).toBe('out');
    expect(alertFor(0, 5, 0, false)).toBeNull();
  });

  test('"running low" once per crossing; gone after restock', async () => {
    const { api } = await supplier();
    const l = await add(api, { title: 'Bulb', openingQty: 10, lowStockAt: 3 });
    await api.post(`/listings/${l.id}/stock`, { type: 'out', qty: 8 }); // → 2, low
    await api.post(`/listings/${l.id}/stock`, { type: 'out', qty: 1 }); // still low: no new alert
    let feed = (await api.get('/notifications')).body.notifications.filter((n) => n.kind === 'stock');
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ title: 'Running low', target: { type: 'listing', id: l.id } });
    expect(feed[0].body).toMatch(/1 left/);
    await api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 20 });
    feed = (await api.get('/notifications')).body.notifications.filter((n) => n.kind === 'stock');
    expect(feed).toHaveLength(0);
    await api.post(`/listings/${l.id}/stock`, { type: 'count', qty: 0 });
    feed = (await api.get('/notifications')).body.notifications.filter((n) => n.kind === 'stock');
    expect(feed.map((n) => n.title)).toEqual(['Out of stock']);
  });

  test('"price change checked" shows only their own new cost', async () => {
    const { account, api } = await supplier();
    const l = await SupplierListing.create({ supplierAccount: account._id, title: 'Pads', costPaise: 200000, gstPct: 18, status: 'live' });
    await SupplierPriceReview.create({
      listing: l._id, product: new mongoose.Types.ObjectId(), supplierAccount: account._id, status: 'applied',
      oldCostPaise: 180000, newCostPaise: 200000, gstPct: 18, priceAtRaise: 3035, suggestedPrice: 3372, marginBp: 3000,
      decidedPrice: 3399, decidedAt: new Date(),
    });
    const other = await supplier();
    await SupplierPriceReview.create({
      listing: l._id, product: new mongoose.Types.ObjectId(), supplierAccount: other.account._id, status: 'kept',
      oldCostPaise: 1, newCostPaise: 2, gstPct: 18, priceAtRaise: 1, suggestedPrice: 1, marginBp: 1, decidedAt: new Date(),
    });
    const feed = (await api.get('/notifications')).body.notifications.filter((n) => n.title === 'Price change checked');
    expect(feed).toHaveLength(1);
    expect(feed[0].body).toBe('Pads: your new cost ₹2,000 + GST is checked.');
    expect(JSON.stringify(feed)).not.toMatch(amountLeak([3399, 3372, 3035]));
  });

  test('busy stock cannot crowd a product review out of the feed', async () => {
    const { account, api } = await supplier();
    await SupplierListing.create({ supplierAccount: account._id, title: 'Reviewed', costPaise: 1000, gstPct: 18, status: 'live', reviewedAt: new Date(Date.now() - 5 * 86400000) });
    for (let i = 0; i < 55; i += 1) await SupplierListing.create({ supplierAccount: account._id, title: `Busy ${i}`, costPaise: 1000, gstPct: 18 });
    const feed = (await api.get('/notifications')).body.notifications;
    expect(feed.some((n) => n.title === 'Product is live')).toBe(true);
  });
});
