/**
 * Carkart shop for bulk buyers (routes/partnerShop.js): catalogue and cart.
 *
 *   - buyer role only: a warehouse-only partner, a customer token, a pending or a
 *     suspended account get no trade price at all; never cached
 *   - a product without a trade price says "ask for price" and shows no figure,
 *     and the website price is never sent
 *   - never above today's website price; quantity prices; models priced one by one
 *   - cursor pages do not repeat or skip, and a cursor from another search is refused
 *   - the cart stores no price, ignores nothing silently (a sent price is refused),
 *     belongs to one buyer, and survives two phones changing it at once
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
const { default: PartnerCart } = await import('../models/PartnerCart.js');
const { default: Vehicle } = await import('../models/Vehicle.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { buyerTradePrice, unitPriceFor } = await import('../utils/tradePrice.js');

const S = '/api/v1/partner/shop';
const as = (token) => {
  const call = (m, url, body) => {
    const r = request(app)[m](`${S}${url}`).set('Authorization', `Bearer ${token}`);
    return body === undefined ? r : r.send(body);
  };
  return { get: (u) => call('get', u), put: (u, b) => call('put', u, b), del: (u) => call('delete', u) };
};

let seq = 0;
async function account(over = {}) {
  seq += 1;
  const email = `shop${seq}@example.test`;
  const doc = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Buyer ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), roles: { warehouse: false, buyer: true }, ...over,
  });
  return { account: doc, api: as(signSupplierToken(doc)) };
}
// 8817 appears in no price a buyer may see: it is the website price.
const WEBSITE_PRICE = amountLeak([8817], ['Hidden', 'tradePric']);
const ANY_PRICE = amountLeak([600, 550, 500, 8817], ['pricePaise', 'tradePric']);
const product = (over = {}) => {
  seq += 1;
  return Product.create({
    name: `Seat cover ${String(seq).padStart(3, '0')}`, slug: `shop-${seq}`, sku: `SH-${seq}`, description: 'x'.repeat(30), price: 8817, stock: 'in', isActive: true,
    tradePricing: { price: 600, breaks: [{ minQty: 10, price: 550.5 }, { minQty: 50, price: 500 }] }, ...over,
  });
};
async function withModels() {
  const p = await product({
    productType: 'variable', tradePricing: undefined,
    variants: [{ label: 'Red', price: 8817, stock: 'in' }, { label: 'Blue', price: 8817, stock: 'in' }, { label: 'Green', price: 8817, stock: 'backorder' }],
  });
  const [red, , green] = p.variants;
  await Product.updateOne({ _id: p._id }, { $set: { tradePricing: { variants: [{ variantId: red._id, price: 700, breaks: [] }, { variantId: green._id, price: 710, breaks: [] }] } } });
  return p;
}

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); jest.restoreAllMocks(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('who may open the shop', () => {
  it('refuses everyone but an approved buyer, on every route', async () => {
    const p = await product();
    const warehouse = await account({ roles: { warehouse: true, buyer: false } });
    const legacy = await account();
    await SupplierAccount.collection.updateOne({ _id: legacy.account._id }, { $unset: { roles: 1 } });
    const waiting = await account({ status: 'in_review' });
    const paused = await account({ status: 'suspended' });
    const newPassword = await account({ mustChangePassword: true });
    const calls = (a) => [a.get('/products'), a.get(`/products/${p._id}`), a.get('/cart'), a.put('/cart/items', { productId: String(p._id), quantity: 1 }), a.del('/cart')];
    for (const [who, code] of [[warehouse, 'SUPPLIER_ROLE'], [legacy, 'SUPPLIER_ROLE'], [waiting, 'SUPPLIER_STATUS'], [paused, 'SUPPLIER_STATUS'], [newPassword, 'PASSWORD_CHANGE_REQUIRED']]) {
      for (const res of await Promise.all(calls(who.api))) {
        expect([res.status, res.body.code]).toEqual([403, code]);
        expect(res.text).not.toMatch(ANY_PRICE);
      }
    }
    expect((await request(app).get(`${S}/products`)).status).toBe(401);
    expect((await as('not-a-token').get('/products')).status).toBe(401);
  });

  it('an account with both roles can buy, and nothing is cacheable', async () => {
    await product();
    const both = await account({ roles: { warehouse: true, buyer: true } });
    const res = await both.api.get('/products');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });
});

describe('catalogue', () => {
  it('shows trade price, quantity prices and coarse stock, never the website price', async () => {
    const { api } = await account();
    const priced = await product();
    const ask = await product({ tradePricing: undefined });
    const out = await product({ stock: 'out' });
    const backorder = await product({ stock: 'backorder' });
    await product({ isActive: false, name: 'Hidden' });
    const res = await api.get('/products?sort=name');
    expect(res.status).toBe(200);
    expect(res.text).not.toMatch(WEBSITE_PRICE);
    const by = (p) => res.body.products.find((x) => x.id === String(p._id));
    expect(by(priced)).toEqual({
      id: String(priced._id), name: priced.name, brand: '', sku: priced.sku, image: null, availability: 'in',
      askForPrice: false, pricePaise: 60000, fromPricePaise: 60000, models: [],
      breaks: [{ minQty: 10, pricePaise: 55050 }, { minQty: 50, pricePaise: 50000 }],
    });
    expect(by(ask)).toMatchObject({ askForPrice: true, pricePaise: null, fromPricePaise: null, breaks: [] });
    expect(by(out).availability).toBe('out');
    expect(by(backorder).availability).toBe('out');
    expect(res.body).toMatchObject({ total: 4, nextCursor: null, closeMatches: false });
  });

  it('prices each model on its own; a model without one is "ask for price"', async () => {
    const { api } = await account();
    const p = await withModels();
    const vehicle = await Vehicle.create({ make: 'Toyota', model: 'Fortuner', year: 2020, slug: 'toyota-fortuner-shop' });
    await Product.updateOne({ _id: p._id }, { $set: { compatibleVehicles: [vehicle._id], specifications: [{ key: 'Colour', value: 'Any' }] } });
    const res = await api.get(`/products/${p._id}`);
    expect(res.status).toBe(200);
    expect(res.text).not.toMatch(WEBSITE_PRICE);
    expect(res.body.product).toMatchObject({ pricePaise: null, fromPricePaise: 70000, askForPrice: false, availability: 'in', specifications: [{ name: 'Colour', value: 'Any' }] });
    expect(res.body.product.fits).toEqual([{ id: String(vehicle._id), make: 'Toyota', model: 'Fortuner', years: '' }]);
    expect(res.body.product.models.map((m) => [m.name, m.pricePaise, m.askForPrice, m.availability])).toEqual([
      ['Red', 70000, false, 'in'], ['Blue', null, true, 'in'], ['Green', 71000, false, 'out'],
    ]);
    const hidden = await product({ isActive: false });
    for (const id of [String(hidden._id), 'x', '64b000000000000000000000']) expect((await api.get(`/products/${id}`)).status).toBe(404);
  });

  it('a website sale below the trade price wins, and an ended sale does not', () => {
    const entry = { price: 600, breaks: [{ minQty: 10, price: 550 }, { minQty: 50, price: 400 }] };
    expect(buyerTradePrice(entry, 500)).toEqual({ pricePaise: 50000, breaks: [{ minQty: 50, pricePaise: 40000 }] });
    expect(buyerTradePrice(entry, 900).pricePaise).toBe(60000);
    expect(buyerTradePrice(null, 900)).toBeNull();
    const t = buyerTradePrice(entry, 900);
    expect([1, 9, 10, 49, 50, 999].map((q) => unitPriceFor(t, q))).toEqual([60000, 60000, 55000, 55000, 40000, 40000]);
  });

  it('pages with a cursor: no repeats, no gaps, bounded, tied to its search', async () => {
    const { api } = await account();
    for (let i = 0; i < 7; i += 1) await product();
    const seen = [];
    let cursor = '';
    let pages = 0;
    do {
      const { body } = await api.get(`/products?sort=name&limit=3${cursor && `&cursor=${cursor}`}`);
      seen.push(...body.products.map((p) => p.name));
      cursor = body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(7);
    expect([...new Set(seen)].sort()).toEqual(seen);
    const first = (await api.get('/products?sort=name&limit=3')).body.nextCursor;
    expect((await api.get(`/products?sort=newest&limit=3&cursor=${first}`)).body.code).toBe('BAD_CURSOR');
    expect((await api.get('/products?cursor=zzz')).status).toBe(400);
    expect((await api.get('/products?limit=9999')).status).toBe(200);
  });

  it('searches through the website search and refuses odd filters', async () => {
    const { api } = await account();
    const hit = await product({ name: 'Osram headlight' });
    await product();
    expect((await api.get('/products?q=osram')).body.products.map((p) => p.id)).toEqual([String(hit._id)]);
    expect((await api.get(`/products?q=${hit.sku}`)).body.products.map((p) => p.id)).toEqual([String(hit._id)]);
    for (const q of ['sort=price', 'sort=__proto__', 'vehicle=abc', 'q[$gt]=a', `q=${'x'.repeat(101)}`]) expect((await api.get(`/products?${q}`)).status).toBe(400);
  });
});

describe('cart', () => {
  const line = (p, quantity, variantId) => ({ productId: String(p._id), quantity, ...(variantId && { variantId: String(variantId) }) });

  it('sets a quantity, prices it by the server, and stores no price', async () => {
    const { api, account: a } = await account();
    const p = await product();
    expect((await api.get('/cart')).body.cart).toEqual({ rev: 0, lines: [], lineCount: 0, subtotalPaise: 0, canSend: false });
    let { body } = await api.put('/cart/items', line(p, 3));
    expect(body.cart).toMatchObject({ rev: 1, lineCount: 1, subtotalPaise: 180000, canSend: true });
    expect(body.cart.lines[0]).toMatchObject({ quantity: 3, state: 'ok', unitPricePaise: 60000, linePaise: 180000, nextBreak: { minQty: 10, pricePaise: 55050 } });
    ({ body } = await api.put('/cart/items', line(p, 10)));
    ({ body } = await api.put('/cart/items', line(p, 10))); // a retried tap
    expect(body.cart).toMatchObject({ lineCount: 1, subtotalPaise: 550500 });
    expect(JSON.stringify(await PartnerCart.findById(a._id).lean())).not.toMatch(amountLeak([600, 550], ['price']));
    ({ body } = await api.put('/cart/items', line(p, 0)));
    expect(body.cart.lineCount).toBe(0);
  });

  it('refuses a client price, bad quantities, and things that cannot be bought', async () => {
    const { api } = await account();
    const p = await product();
    const models = await withModels();
    const [red, blue, green] = models.variants;
    const refusals = [
      [{ ...line(p, 1), pricePaise: 100 }, 400, 'UNKNOWN_FIELDS'],
      [line(p, 1.5), 400, 'INVALID_FIELD'], [line(p, -1), 400, 'INVALID_FIELD'], [line(p, 10001), 400, 'INVALID_FIELD'], [line(p, '5'), 400, 'INVALID_FIELD'],
      [{ productId: { $gt: '' }, quantity: 1 }, 400, 'INVALID_FIELD'],
      [line(await product({ stock: 'out' }), 1), 409, 'OUT_OF_STOCK'],
      [line(await product({ tradePricing: undefined }), 1), 409, 'ASK_FOR_PRICE'],
      [line(await product({ isActive: false }), 1), 404, 'NOT_FOUND'],
      [line(models, 1), 400, 'CHOOSE_MODEL'], [line(models, 1, p._id), 400, 'CHOOSE_MODEL'], [line(p, 1, red._id), 400, 'CHOOSE_MODEL'],
      [line(models, 1, blue._id), 409, 'ASK_FOR_PRICE'], [line(models, 1, green._id), 409, 'OUT_OF_STOCK'],
    ];
    for (const [body, status, code] of refusals) {
      const res = await api.put('/cart/items', body);
      expect([body.quantity, res.status, res.body.code]).toEqual([body.quantity, status, code]);
      expect(res.text).not.toMatch(WEBSITE_PRICE);
    }
    expect((await api.put('/cart/items', line(models, 2, red._id))).body.cart.subtotalPaise).toBe(140000);
  });

  it('follows the catalogue: price, stock and removal show on the next read', async () => {
    const { api } = await account();
    const [a, b, c, d] = [await product(), await product(), await product(), await product()];
    for (const p of [a, b, c, d]) await api.put('/cart/items', line(p, 1));
    await Product.updateOne({ _id: a._id }, { $set: { 'tradePricing.price': 650 } });
    await Product.updateOne({ _id: b._id }, { $set: { stock: 'out' } });
    await Product.updateOne({ _id: c._id }, { $set: { isActive: false } });
    await Product.updateOne({ _id: d._id }, { $unset: { tradePricing: 1 } });
    const { cart } = (await api.get('/cart')).body;
    expect(cart.lines.map((l) => [l.state, l.unitPricePaise])).toEqual([['ok', 65000], ['out_of_stock', 60000], ['unavailable', null], ['ask_for_price', null]]);
    expect(cart.lines[2].name).toBe(c.name);
    expect(cart).toMatchObject({ subtotalPaise: 65000, canSend: false });
  });

  it('is one per buyer, holds 30 lines, and loses nothing when two phones add at once', async () => {
    const one = await account();
    const two = await account();
    const ps = await Promise.all(Array.from({ length: 4 }, () => product()));
    const res = await Promise.all(ps.map((p) => one.api.put('/cart/items', line(p, 1))));
    expect(res.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect((await one.api.get('/cart')).body.cart.lineCount).toBe(4);
    expect((await two.api.get('/cart')).body.cart.lineCount).toBe(0);
    await PartnerCart.create({ _id: two.account._id, rev: 1, items: Array.from({ length: 30 }, () => ({ product: one.account._id, name: 'x', quantity: 1 })) });
    expect((await two.api.put('/cart/items', line(ps[0], 1))).body.code).toBe('CART_FULL');
    expect((await two.api.del('/cart')).body.cart.lineCount).toBe(0);
  });
});
