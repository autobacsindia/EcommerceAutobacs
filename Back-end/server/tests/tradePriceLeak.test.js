/**
 * The Carkart trade price is set by an admin and must reach nobody else: not the
 * website (or its caches), search, feeds, sitemap, a customer, the marketing or GTM
 * teams, nor a warehouse-only partner.
 *
 * Every product here carries trade prices with digits that appear nowhere else
 * (…7313…), and every response is searched for those digits and for the field name.
 */
import { jest } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import request from 'supertest';

const revalidateFrontendTags = jest.fn();
jest.unstable_mockModule('../services/frontendRevalidator.js', () => ({
  revalidateFrontendTags,
  default: { revalidateFrontendTags },
}));

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Product } = await import('../models/Product.js');
const { default: Category } = await import('../models/Category.js');
const { default: Vehicle } = await import('../models/Vehicle.js');
const { default: Brand } = await import('../models/Brand.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { default: atlas } = await import('../services/atlasSearchService.js');
const { default: productRepository } = await import('../repositories/productRepository.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const dbHandler = await import('./db-handler.js');
const { amountLeak } = await import('./helpers/amountLeak.js');

const BASE = '/api/v1';
// The field name anywhere, or a seeded price standing alone as a number: rupees
// (7313, 7313.11, "7,313.1") or whole paise (731311). Not 7313 inside a longer run:
// ObjectIds, cookies, request ids and timestamps contain it by chance.
const LEAK = amountLeak([7313], ['tradePric']);
const password = 'SecurePass123!';
let seq = 0;

const login = async (role, extra = {}) => {
  const email = `tp${++seq}@example.com`;
  await User.create({ name: `T ${role}`, email, passwordHash: await bcrypt.hash(password, 4), role, isVerified: true, ...extra });
  const a = request.agent(app);
  const res = await a.post(`${BASE}/auth/login`).send({ email, password });
  const c = (res.headers['set-cookie'] || []).find((x) => x.startsWith('XSRF-TOKEN='));
  const csrf = c ? c.split(';')[0].split('=')[1] : '';
  return {
    get: (url) => a.get(`${BASE}${url}`),
    send: (method, url, body = {}) => a[method](`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
};
const team = (t, isHead = false) => ({ staff: { team: t, isHead, active: true } });

let simple; let variable; let category; let vehicle; let brand;
async function seed() {
  const n = `${++seq}x${Date.now()}`;
  category = await Category.create({ name: `Leakcat ${n}`, slug: `leakcat-${n}` });
  vehicle = await Vehicle.create({ make: 'Toyota', model: `Leak ${n}`, year: 2020, slug: `toyota-leak-${n}` });
  brand = await Brand.create({ name: `Leakbrand ${n}`, slug: `leakbrand-${n}` });
  const common = {
    description: 'A long enough description', brand: brand.name, brandSlug: brand.slug, categories: [category._id],
    compatibleVehicles: [vehicle._id], isActive: true, isFeatured: true, isOfferFeatured: true, stock: 'in', tags: ['leaktag'],
  };
  const t = (price, a) => ({ price, breaks: [{ minQty: 10, price: a }] });
  simple = await Product.create({ ...common, name: `Leakpad ${n}`, slug: `leakpad-${n}`, sku: `LP-${n}`, price: 9999, tradePricing: t(7313.11, 7313.1) });
  variable = await Product.create({
    ...common, name: `Leakmat ${n}`, slug: `leakmat-${n}`, price: 9999, productType: 'variable', complementaryProducts: [simple._id],
    variants: [{ label: 'Red', price: 9999, stock: 'in' }, { label: 'Blue', price: 9998, stock: 'in' }],
  });
  await Product.updateOne({ _id: variable._id }, { $set: { tradePricing: { variants: [{ variantId: variable.variants[0]._id, ...t(7313.22, 7313.2) }] } } });
  await Product.updateOne({ _id: simple._id }, { $set: { complementaryProducts: [variable._id] } });
}

const clean = (label, res) => {
  // A body can happen to be 7313 bytes long; every other header is searched.
  const { 'content-length': _bytes, ...headers } = res.headers;
  const text = [res.text ?? '', JSON.stringify(res.body ?? {}), JSON.stringify(headers)].join('\n');
  expect({ label, leak: text.match(LEAK)?.[0] ?? null }).toEqual({ label, leak: null });
};

beforeAll(async () => { await dbHandler.connect(); });
beforeEach(seed);
afterEach(async () => { await dbHandler.clearDatabase(); jest.restoreAllMocks(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

describe('what counts as a leak', () => {
  it.each([
    '{"price":7313.11}', '{"price":"7313.1"}', '{"price":7313}', '[7313.22,7313.2]', '{"pricePaise":731311}', '{"pricePaise":731320}',
    '{\\"price\\":7313.11}', 'only ₹7,313.10 each', 'Rs.7313', 'costs 7313.', '7313', '{"tradePricing":null}', 'X-TradePrice',
  ])('caught: %s', (text) => {
    expect(text).toMatch(LEAK);
    for (const res of [{ text, headers: {} }, { body: { a: text }, headers: {} }, { headers: { 'x-any': text } }]) {
      expect(() => clean('planted', res)).toThrow();
    }
  });

  it.each([
    'XSRF-TOKEN=9af7313bc02e; Path=/', '{"_id":"67697313aa01bc22de45f731"}', '{"_id":"7313aa01bc22de45f7310001"}', '{"_id":"aa01bc22de45f73100017313"}',
    'x-request-id: 1b9d6bcd-7313-4bed-8b2d-9b1deb4d7313', 'leakpad-3x1766427313111', '{"at":1766427313}', '{"score":0.7313}', 'W/"7313-Zk1"', '{"n":73130}',
  ])('chance digits, not caught: %s', (text) => {
    expect(text).not.toMatch(LEAK);
    clean('chance', { text, body: { a: text }, headers: { 'set-cookie': [text], 'content-length': '7313' } });
  });
});

describe('the seed really carries trade prices', () => {
  it('is readable when named, absent otherwise', async () => {
    expect((await productRepository.findForTradePrice(simple._id)).tradePricing.price).toBe(7313.11);
    expect((await productRepository.findForTradePrice(variable._id)).tradePricing.variants).toHaveLength(1);
    for (const q of [
      Product.findById(simple._id), Product.findById(simple._id).lean(), Product.find({}).lean(),
      Product.findById(variable._id).select('variants name').lean(), Product.findById(simple._id).select('-description').lean(),
      Product.findByIdAndUpdate(simple._id, { stock: 'low' }, { new: true }),
      Product.findById(variable._id).populate('complementaryProducts').lean(),
    ]) expect(JSON.stringify(await q)).not.toMatch(LEAK);
  });
});

describe('public website', () => {
  it('no public product response carries it', async () => {
    const id = simple._id; const vid = variable._id;
    const urls = [
      '/products', '/products?limit=50&sort=price', '/products?q=Leakpad', '/products?search=leakmat', `/products?category=${category.slug}`,
      `/products?vehicle=${vehicle._id}`, `/products?brand=${encodeURIComponent(brand.name)}`, '/products/facets', '/products/suggestions?q=leak',
      '/products/featured', '/products/offers', '/products/sitemap', '/products/count', '/products/brands', `/products/brands/${encodeURIComponent(brand.name)}`,
      `/products/brands/${encodeURIComponent(brand.name)}/details`, `/products/slug/${simple.slug}`, `/products/slug/${variable.slug}`,
      `/products/batch?ids=${id},${vid}`, `/products/${id}`, `/products/${id}/similar`, `/products/${id}/complementary`, `/products/${vid}/complementary`,
      `/products/by-vehicle/${vehicle._id}`, `/brands/${brand._id}/products`, `/brands/${brand._id}`,
      `/vehicles/make-model/toyota/${encodeURIComponent(vehicle.model)}/products`, '/reviews/testimonials', `/questions/product/${id}`,
    ];
    for (const url of urls) clean(url, await request(app).get(`${BASE}${url}`));
    // The product really was in there: this is not a list of 404s.
    expect((await request(app).get(`${BASE}/products/slug/${simple.slug}`)).body.product.price).toBe(9999);
    expect((await request(app).get(`${BASE}/products`)).body.products).toHaveLength(2);
    expect((await request(app).get(`${BASE}/products/${id}/similar`)).body.products.length).toBeGreaterThan(0);
  });

  it('product feeds never carry it', async () => {
    expect(JSON.stringify(await productRepository.findForFeed())).not.toMatch(LEAK);
    expect(JSON.stringify(await productRepository.findForExport())).not.toMatch(LEAK);
    expect(JSON.stringify(await productRepository.findSitemap())).not.toMatch(LEAK);
  });

  it('nothing written to the shared cache carries it', async () => {
    const written = [];
    for (const m of ['set', 'getWithLock']) {
      const real = cacheService[m].bind(cacheService);
      jest.spyOn(cacheService, m).mockImplementation(async (...args) => {
        const out = await real(...args);
        written.push(JSON.stringify([args, out]));
        return out;
      });
    }
    for (const url of ['/products', '/products/featured', `/products/slug/${simple.slug}`, `/products/${simple._id}/similar`]) {
      await request(app).get(`${BASE}${url}`);
    }
    expect(written.join('\n')).not.toMatch(LEAK);
  });

  it('Atlas Search reads the raw document, and the list still drops it', async () => {
    const raw = await Product.collection.findOne({ _id: simple._id });
    expect(raw.tradePricing.price).toBe(7313.11); // the raw driver DOES return it
    jest.spyOn(atlas, 'getIndexCapabilities').mockResolvedValue({});
    jest.spyOn(Product.collection, 'aggregate').mockImplementation((pipeline) => ({
      toArray: async () => (JSON.stringify(pipeline).includes('$facet') ? [{ total: [{ value: 1 }] }] : [{ ...raw, _score: 1 }]),
    }));
    const out = await atlas.searchProducts({ limit: 5 });
    expect(out.products).toHaveLength(1);
    expect(out.products[0].name).toBe(simple.name);
    expect(JSON.stringify(out)).not.toMatch(LEAK);
  });
});

describe('signed-in people who may not see it', () => {
  it('customer: cart and wishlist', async () => {
    const c = await login('customer');
    clean('cart add', await c.send('post', '/cart', { productId: String(simple._id), quantity: 1 }));
    clean('cart', await c.get('/cart'));
    clean('wishlist add', await c.send('post', '/wishlist', { productId: String(simple._id) }));
    clean('wishlist', await c.get('/wishlist'));
    expect((await c.get(`/products/${simple._id}/trade-price`)).status).toBe(403);
  });

  it('marketing edits products but never sees or writes it', async () => {
    const m = await login('staff', team('marketing', true));
    for (const url of ['/products/admin/list', `/products/${simple._id}/admin-fetch`, `/products/${variable._id}/admin-fetch`,
      '/products/admin/shipping-class?class=none', '/products/admin/festival-offer-exceptions', '/vehicles/admin/list', `/vehicles/${vehicle._id}/products`]) {
      clean(url, await m.get(url));
    }
    const read = await m.get(`/products/${simple._id}/trade-price`);
    expect(read.status).toBe(403);
    clean('read refused', read);
    expect((await m.send('put', `/products/${simple._id}/trade-price`, { price: 5 })).status).toBe(403);

    // A normal product save neither returns, forges nor wipes it.
    const saved = await m.send('put', `/products/${simple._id}`, {
      name: 'Renamed pad', price: 9999, tradePricing: { price: 1 }, 'tradePricing.price': 1,
    });
    expect(saved.status).toBe(200);
    clean('product save', saved);
    clean('stock save', await m.send('post', `/products/${simple._id}/stock`, { stock: 'low' }));
    const after = await productRepository.findForTradePrice(simple._id);
    expect(after.name).toBe('Renamed pad');
    expect(after.tradePricing).toEqual({ price: 7313.11, breaks: [{ minQty: 10, price: 7313.1 }] });
  });

  it('GTM and other teams cannot open it, and the sales product search has no trade price', async () => {
    const g = await login('staff', team('sales', true));
    const res = await g.get('/staff/sales/products?q=Leakpad');
    expect(res.status).toBe(200);
    clean('sales products', res);
    expect((await g.get(`/products/${simple._id}/trade-price`)).status).toBe(403);
    expect((await request(app).get(`${BASE}/products/${simple._id}/trade-price`)).status).toBe(401);
  });

  it('a warehouse-only partner never receives it', async () => {
    const email = `w${++seq}@example.test`;
    const account = await SupplierAccount.create({
      email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: 'Acme', contactName: 'R', phone: '9876543210', status: 'approved', emailVerifiedAt: new Date(),
    });
    const token = signSupplierToken(account);
    for (const url of ['/me', '/dashboard', '/listings', '/notifications', '/stock-moves', '/enquiries', '/lookup?code=LP']) {
      clean(url, await request(app).get(`${BASE}/partner${url}`).set('Authorization', `Bearer ${token}`));
    }
  });
});

describe('admin', () => {
  it('sets and reads it on its own route only; a real change purges and is audited', async () => {
    const admin = await login('admin');
    const { updatedAt } = await Product.findById(simple._id).lean();
    revalidateFrontendTags.mockClear();
    const purge = jest.spyOn(cacheService, 'invalidateTags');
    const url = `/products/${simple._id}/trade-price`;
    const body = { price: '800.50', breaks: [{ minQty: 5, price: 750 }, { minQty: 20, price: 700 }] };
    const put = await admin.send('put', url, body);
    expect(put.status).toBe(200);
    expect(put.body.tradePrice).toEqual({ price: 800.5, breaks: body.breaks, variants: [] });
    expect(put.headers['cache-control']).toMatch(/no-store/);
    expect(revalidateFrontendTags).toHaveBeenCalledTimes(1);
    expect(purge).toHaveBeenCalled();
    expect((await admin.get(url)).body.tradePrice).toEqual(put.body.tradePrice);
    expect((await AuditLog.find({ action: 'TRADE_PRICE' }).lean())).toHaveLength(1);
    // Public "last changed" must not move for a private change.
    expect((await Product.findById(simple._id).lean()).updatedAt).toEqual(updatedAt);

    // The same save again changes nothing.
    expect((await admin.send('put', url, body)).body.updated).toBe(false);
    expect(revalidateFrontendTags).toHaveBeenCalledTimes(1);
    // Clearing it = "ask for price".
    expect((await admin.send('put', url, { price: '' })).body.tradePrice).toEqual({ price: null, breaks: [], variants: [] });
    expect((await productRepository.findForTradePrice(simple._id)).tradePricing).toBeUndefined();
  });

  it('per model; a deleted model drops out; bad input changes nothing', async () => {
    const admin = await login('admin');
    const url = `/products/${variable._id}/trade-price`;
    const [red, blue] = variable.variants.map((v) => String(v._id));
    const ok = await admin.send('put', url, { variants: [{ variantId: red, price: 900 }, { variantId: blue, price: 800, breaks: [{ minQty: 4, price: 700 }] }] });
    expect(ok.body.tradePrice.variants).toEqual([{ variantId: red, price: 900, breaks: [] }, { variantId: blue, price: 800, breaks: [{ minQty: 4, price: 700 }] }]);
    const bad = await admin.send('put', url, { price: 500 });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/each model/);
    expect((await admin.send('put', url, { variants: [{ variantId: String(simple._id), price: 5 }] })).status).toBe(400);
    await Product.updateOne({ _id: variable._id }, { $pull: { variants: { _id: variable.variants[1]._id } } });
    expect((await admin.get(url)).body.tradePrice.variants).toEqual([{ variantId: red, price: 900, breaks: [] }]);
    expect((await admin.get(`/products/${new Product()._id}/trade-price`)).status).toBe(404);
  });

  it('even an admin product response has no trade price outside that route', async () => {
    const admin = await login('admin');
    for (const url of ['/products/admin/list', `/products/${simple._id}/admin-fetch`]) clean(url, await admin.get(url));
  });
});

/*
  `select: false` does not reach raw driver reads or $lookup. These lists are every
  such read of the products collection; adding one fails here until someone has
  checked that it drops or never returns tradePricing, and says so by listing it.
*/
describe('no new unprotected read of products', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files = ['controllers', 'routes', 'services', 'repositories', 'utils', 'queue', 'middleware', 'helpers']
    .flatMap((d) => fs.readdirSync(path.join(root, d), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join(d, f)));
  const matching = (re) => files.filter((f) => re.test(fs.readFileSync(path.join(root, f), 'utf8'))).sort();

  it('raw collection reads, $lookups and aggregations are the reviewed ones', () => {
    expect(matching(/Product\s*\.collection|collection\(['"]products['"]\)/)).toEqual(['services/atlasSearchService.js']);
    expect(matching(/from:\s*['"]products['"]/)).toEqual(['services/analyticsReportService.js', 'services/dashboardAnalyticsService.js']);
    expect(matching(/\bProduct\s*\.aggregate/)).toEqual(['repositories/productRepository.js', 'routes/reviews.js', 'services/searchService.js']);
  });

  it('only the trade-price code names the field', () => {
    expect(matching(/tradePricing/)).toEqual([
      'controllers/productImageController.js', // drops it from a product save
      'repositories/productRepository.js',
      'services/atlasSearchService.js', // drops it from search results
      'services/tradePriceService.js',
      'utils/tradePrice.js',
    ]);
  });

  it('only the buyer shop reads live products with their trade price', () => {
    expect(matching(/findLiveWithTradePrice/)).toEqual([
      'repositories/productRepository.js',
      'services/supplierPortal/shop/cart.js',
      'services/supplierPortal/shop/catalogue.js',
    ]);
  });
});
