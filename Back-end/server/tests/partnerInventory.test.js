/**
 * Autobacs Partner — the supplier's own inventory (services/supplierPortal/stock.js,
 * inventoryFields.js, listings.js).
 *
 * What must hold:
 *   - the rich record (sku, barcode, HSN, MRP, warranty, size/weight, fitment,
 *     variants) is saved and shown; bad input → 400; unknown keys refused
 *   - SKU is unique per supplier (another supplier may reuse it)
 *   - stock: in / out / count change the count AND write one history row, together;
 *     out never goes below 0; the same key twice = one move; withdrawn = locked
 *   - variants: stock per variant, total on the product; a variant with stock
 *     cannot be removed; adding variants to a product with stock is refused;
 *     an edit never writes back a stale variant qty
 *   - NOTHING here touches the live Product (stock stays what it was)
 *   - lowStockAt does not bump rev (pending approval stays valid)
 *   - suspended can read history, cannot move stock; another supplier → 404
 *   - history is keyset-paged with no repeats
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
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: SupplierListing } = await import('../models/SupplierListing.js');
const { default: SupplierStockMove } = await import('../models/SupplierStockMove.js');
const { default: Product } = await import('../models/Product.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { FORBIDDEN_SUPPLIER_KEYS } = await import('../utils/supplierPortalView.js');

const P = '/api/v1/partner';
const FORBIDDEN = new Set(FORBIDDEN_SUPPLIER_KEYS);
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

beforeAll(async () => { await dbHandler.connect(); await SupplierListing.syncIndexes(); await SupplierStockMove.syncIndexes(); });
afterEach(async () => {
  const leaks = responses.flatMap((r) => forbiddenPaths(r.body).map((p) => `${r.url} ${p}`));
  responses.length = 0;
  expect(leaks).toEqual([]);
  await dbHandler.clearDatabase();
});
afterAll(async () => { await dbHandler.closeDatabase(); });

let seq = 0;
async function supplier(over = {}) {
  seq += 1;
  const email = `inv${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), ...over,
  });
  return { account, api: as(signSupplierToken(account)) };
}
const basic = { title: 'Brake pads, front', costPaise: 180000, gstPct: 28 };
const rich = {
  ...basic, sku: 'BP-CITY-F', barcode: '8901234567890', hsnCode: '8708', mrpPaise: 349900, warrantyMonths: 12, warrantyNote: 'Against defects',
  weightGrams: 1200, lengthMm: 200, widthMm: 120, heightMm: 60,
  fitment: [{ make: 'Honda', model: 'City', yearFrom: 2017, yearTo: 2022 }], lowStockAt: 3,
};
let k = 0;
const key = () => { k += 1; return `key-${Date.now()}-${k}`; };

describe('supplier inventory — product record', () => {
  test('rich fields are saved and shown; opening stock writes the first history row', async () => {
    const { api } = await supplier();
    const res = await api.post('/listings', { ...rich, openingQty: 10 });
    expect(res.status).toBe(201);
    const l = res.body.listing;
    expect(l).toMatchObject({
      sku: 'BP-CITY-F', barcode: '8901234567890', hsnCode: '8708', mrpPaise: 349900, warrantyMonths: 12, weightGrams: 1200,
      dimensionsMm: { length: 200, width: 120, height: 60 }, fitment: [{ make: 'Honda', model: 'City', yearFrom: 2017, yearTo: 2022 }],
      stock: { tracked: true, qty: 10, lowAt: 3, state: 'ok' }, variants: [],
    });
    const h = await api.get(`/listings/${l.id}/stock-moves`);
    expect(h.body.items).toEqual([expect.objectContaining({ reason: 'opening', delta: 10, qtyAfter: 10 })]);
  });

  test('without opening stock the count is untracked', async () => {
    const { api } = await supplier();
    const res = await api.post('/listings', basic);
    expect(res.body.listing.stock).toEqual({ tracked: false, qty: 0, lowAt: 0, state: 'untracked' });
  });

  test('bad input → 400; qty cannot be sent as a field', async () => {
    const { api } = await supplier();
    for (const bad of [
      { hsnCode: '87' }, { barcode: '!!' }, { sku: 'a b c @' }, { mrpPaise: 0 }, { warrantyMonths: 500 },
      { fitment: [{ make: 'H', model: 'x' }] }, { fitment: [{ make: 'Honda', yearFrom: 2020, yearTo: 2010 }] },
      { variants: [{ name: 'A' }, { name: 'a' }] }, { variants: [{ name: 'A', qty: 5 }] }, { qty: 5 }, { stockRev: 9 },
    ]) {
      const r = await api.post('/listings', { ...basic, ...bad });
      expect([JSON.stringify(bad), r.status]).toEqual([JSON.stringify(bad), 400]);
    }
    expect(await SupplierListing.countDocuments()).toBe(0);
  });

  test('SKU unique per supplier (any case); another supplier may reuse it; clearing frees it', async () => {
    const a = await supplier();
    const b = await supplier();
    const first = await a.api.post('/listings', { ...basic, sku: 'X-1' });
    expect(first.status).toBe(201);
    const dup = await a.api.post('/listings', { ...basic, sku: 'x-1' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('SKU_TAKEN');
    expect((await b.api.post('/listings', { ...basic, sku: 'X-1' })).status).toBe(201);
    const second = await a.api.post('/listings', { ...basic, sku: 'X-2' });
    expect((await a.api.patch(`/listings/${second.body.listing.id}`, { sku: 'X-1' })).status).toBe(409);
    expect((await a.api.patch(`/listings/${first.body.listing.id}`, { sku: '' })).status).toBe(200);
    expect((await a.api.patch(`/listings/${second.body.listing.id}`, { sku: 'X-1' })).status).toBe(200);
  });

  test('lowStockAt alone does not bump rev; a content field does', async () => {
    const { api } = await supplier();
    const l = (await api.post('/listings', basic)).body.listing;
    const low = await api.patch(`/listings/${l.id}`, { lowStockAt: 5 });
    expect(low.body.listing).toMatchObject({ rev: l.rev, stock: { lowAt: 5 } });
    const hsn = await api.patch(`/listings/${l.id}`, { hsnCode: '870830' });
    expect(hsn.body.listing.rev).toBe(l.rev + 1);
  });
});

describe('supplier inventory — stock moves', () => {
  test('in / out / count change the count and the history together; never below 0', async () => {
    const { api } = await supplier();
    const l = (await api.post('/listings', { ...basic, lowStockAt: 2 })).body.listing;
    const s = (body) => api.post(`/listings/${l.id}/stock`, body);
    expect((await s({ type: 'in', qty: 5, note: 'From Pune' })).body.listing.stock).toMatchObject({ qty: 5, state: 'ok', tracked: true });
    const sold = await s({ type: 'out', qty: 3 });
    expect(sold.body.listing.stock).toMatchObject({ qty: 2, state: 'low' });
    expect(sold.body.move).toMatchObject({ reason: 'sold', delta: -3, qtyAfter: 2 });
    const tooMany = await s({ type: 'out', qty: 3 });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body).toMatchObject({ code: 'NOT_ENOUGH_STOCK', have: 2 });
    const counted = await s({ type: 'count', qty: 0 });
    expect(counted.body.move).toMatchObject({ reason: 'count', delta: -2, qtyAfter: 0 });
    expect(counted.body.listing.stock.state).toBe('out');
    expect((await s({ type: 'in', qty: 0 })).status).toBe(400);
    expect((await s({ type: 'out', qty: 1, reason: 'received' })).status).toBe(400);
    const moves = await SupplierStockMove.find({ listing: l.id }).lean();
    expect(moves.reduce((n, m) => n + m.delta, 0)).toBe(0);
    expect(moves).toHaveLength(3);
  });

  test('same key twice (lost reply, double tap) → one move; parallel requests stay consistent', async () => {
    const { api } = await supplier();
    const l = (await api.post('/listings', basic)).body.listing;
    const body = { type: 'in', qty: 4, key: key() };
    const [a, b] = await Promise.all([api.post(`/listings/${l.id}/stock`, body), api.post(`/listings/${l.id}/stock`, body)]);
    expect([a.status, b.status].filter((x) => x === 200).length).toBeGreaterThanOrEqual(1);
    const again = await api.post(`/listings/${l.id}/stock`, body);
    expect(again.body).toMatchObject({ replayed: true, listing: { stock: { qty: 4 } } });
    expect(await SupplierStockMove.countDocuments({ listing: l.id })).toBe(1);

    await Promise.all(Array.from({ length: 5 }, () => api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 1 })));
    const row = await SupplierListing.findById(l.id).lean();
    const sum = (await SupplierStockMove.find({ listing: l.id }).lean()).reduce((n, m) => n + m.delta, 0);
    expect(row.qty).toBe(sum);
  });

  test('variants: stock per variant, total on the product; removal / conversion guarded; edits keep qty', async () => {
    const { api } = await supplier();
    const plain = (await api.post('/listings', { ...basic, openingQty: 2 })).body.listing;
    const conv = await api.patch(`/listings/${plain.id}`, { variants: [{ name: 'Black' }] });
    expect(conv.status).toBe(409);
    expect(conv.body.code).toBe('HAS_STOCK');

    const l = (await api.post('/listings', { ...basic, variants: [{ name: 'Black', sku: 'W-B' }, { name: 'Grey', costPaise: 190000 }] })).body.listing;
    const [black, grey] = l.variants;
    expect((await api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 3 })).status).toBe(400);
    await api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 3, variantId: black.id });
    const g = await api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 2, variantId: grey.id });
    expect(g.body.listing.stock.qty).toBe(5);
    expect(g.body.move.variantName).toBe('Grey');

    // Rename keeps qty; removing a variant with stock is refused.
    const renamed = await api.patch(`/listings/${l.id}`, { variants: [{ id: black.id, name: 'Jet black' }, { id: grey.id, name: 'Grey', costPaise: 190000 }] });
    expect(renamed.body.listing.variants.map((v) => [v.name, v.qty])).toEqual([['Jet black', 3], ['Grey', 2]]);
    const drop = await api.patch(`/listings/${l.id}`, { variants: [{ id: black.id, name: 'Jet black' }] });
    expect(drop.status).toBe(409);
    expect(drop.body.code).toBe('VARIANT_HAS_STOCK');
    await api.post(`/listings/${l.id}/stock`, { type: 'count', qty: 0, variantId: grey.id });
    expect((await api.patch(`/listings/${l.id}`, { variants: [{ id: black.id, name: 'Jet black' }] })).status).toBe(200);
    expect((await api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 1, variantId: grey.id })).status).toBe(404);
  });

  test('an edit read before a stock move never writes back the old variant qty', async () => {
    const { account, api } = await supplier();
    const l = (await api.post('/listings', { ...basic, variants: [{ name: 'A' }] })).body.listing;
    const { update } = await import('../services/supplierPortal/listings.js');
    const repo = (await import('../repositories/supplierListingRepository.js')).default;
    // Simulate: the edit read the listing, then a stock move landed, then the edit writes.
    const real = repo.findOwned;
    let once = true;
    repo.findOwned = async (...a) => {
      const row = await real(...a);
      if (once) { once = false; await api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 7, variantId: l.variants[0].id }); }
      return row;
    };
    try {
      await update(account._id, l.id, { variants: [{ id: l.variants[0].id, name: 'A2' }] });
    } finally {
      repo.findOwned = real;
    }
    const row = await SupplierListing.findById(l.id).lean();
    expect(row.variants[0]).toMatchObject({ name: 'A2', qty: 7 });
  });

  test('a live product: stock moves never touch the Product', async () => {
    const { account, api } = await supplier();
    const product = await Product.create({ name: 'Pads', slug: `pads-${seq}`, price: 3000, stock: 'in', description: 'Pads for City', sku: `P-${seq}` });
    const l = await SupplierListing.create({ supplierAccount: account._id, ...basic, status: 'live', productId: product._id, drivesStock: true, availability: 'in' });
    await api.post(`/listings/${l._id}/stock`, { type: 'in', qty: 1 });
    await api.post(`/listings/${l._id}/stock`, { type: 'out', qty: 1 });
    const after = await Product.findById(product._id).lean();
    expect(after.stock).toBe('in');
    expect(after.price).toBe(3000);
    expect((await SupplierListing.findById(l._id).lean()).availability).toBe('in');
  });

  test('withdrawn → locked; suspended reads history but cannot move; other supplier → 404', async () => {
    const me = await supplier();
    const other = await supplier();
    const l = (await me.api.post('/listings', { ...basic, openingQty: 1 })).body.listing;
    expect((await other.api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 1 })).status).toBe(404);
    expect((await other.api.get(`/listings/${l.id}/stock-moves`)).body.items).toEqual([]);
    await SupplierAccount.updateOne({ _id: me.account._id }, { status: 'suspended' });
    expect((await me.api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 1 })).status).toBe(403);
    expect((await me.api.get('/stock-moves')).status).toBe(200);
    await SupplierAccount.updateOne({ _id: me.account._id }, { status: 'approved' });
    await SupplierListing.updateOne({ _id: l.id }, { status: 'withdrawn' });
    const locked = await me.api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 1 });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('LISTING_LOCKED');
  });

  test('history is keyset-paged: no row repeated or skipped', async () => {
    const { api } = await supplier();
    const l = (await api.post('/listings', basic)).body.listing;
    for (let i = 0; i < 7; i += 1) {
      const r = await api.post(`/listings/${l.id}/stock`, { type: 'in', qty: 1 });
      expect([r.status, r.body.code]).toEqual([200, undefined]);
    }
    const seen = [];
    let cursor = '';
    for (let page = 0; page < 5; page += 1) {
      const r = await api.get(`/stock-moves?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...r.body.items.map((m) => m.id));
      if (!r.body.nextCursor) break;
      cursor = r.body.nextCursor;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect((await api.get('/stock-moves?cursor=nope')).status).toBe(400);
  });
});
