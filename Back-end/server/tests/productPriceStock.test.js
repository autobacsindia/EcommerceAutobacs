/**
 * GET|PATCH /products/:id/price-stock — the phone's price + availability edit.
 *
 * Pins the money rules: only price/originalPrice/stock move, a stale copy is a
 * 409 (never a silent overwrite), a retry is a no-op, the variable-product
 * aggregates are derived on the server, and the catalogue cache is purged.
 */

import request from 'supertest';
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import Product from '../models/Product.js';
import AuditLog from '../models/AuditLog.js';
import * as dbHandler from './db-handler.js';

const { default: cacheService } = await import('../services/cacheService.js');

const BASE = '/api/v1';
const PASSWORD = 'SecurePass123!';

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { jest.restoreAllMocks(); await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function signIn(role, staff) {
  n += 1;
  const email = `pricestock${n}@autobacs.test`;
  await User.create({
    name: `Person ${n}`, email, role, phone: '9000000000', passwordHash: await bcrypt.hash(PASSWORD, 4),
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return cookie.split(';')[0].slice('accessToken='.length);
}

let seq = 0;
const simple = (o = {}) => {
  seq += 1;
  return Product.create({
    name: `Roof rack ${seq}`, slug: `roof-rack-${seq}`, description: 'A sturdy roof rack for long trips.',
    price: 1000, stock: 'in', isActive: true, ...o,
  });
};
const variable = (o = {}) => {
  seq += 1;
  return Product.create({
    name: `Seat cover ${seq}`, slug: `seat-cover-${seq}`, description: 'Seat covers, one price per car model.',
    productType: 'variable', price: 0, isActive: true,
    variants: [
      { label: 'Swift', price: 2000, stock: 'in' },
      { label: 'Baleno', price: 3000, stock: 'out' },
    ],
    ...o,
  });
};

const get = (token, id) => request(app).get(`${BASE}/products/${id}/price-stock`).set('Authorization', `Bearer ${token}`);
const patch = (token, id, body) => request(app).patch(`${BASE}/products/${id}/price-stock`).set('Authorization', `Bearer ${token}`).send(body);
const load = async (token, id) => (await get(token, id).expect(200)).body.product;

describe('access', () => {
  it('no sign-in → 401; a customer or another team → 403; marketing and admin → 200', async () => {
    const p = await simple();
    await request(app).get(`${BASE}/products/${p._id}/price-stock`).expect(401);
    // A cookieless write is stopped even earlier, by the CSRF gate (403).
    const anon = await request(app).patch(`${BASE}/products/${p._id}/price-stock`).send({ updatedAt: new Date().toISOString(), price: 1 });
    expect([401, 403]).toContain(anon.status);
    for (const token of [await signIn('customer'), await signIn('staff', { team: 'procurement' })]) {
      await get(token, p._id).expect(403);
      await patch(token, p._id, { updatedAt: new Date().toISOString(), price: 1 }).expect(403);
    }
    await get(await signIn('staff', { team: 'marketing' }), p._id).expect(200);
    await get(await signIn('admin'), p._id).expect(200);
    expect((await Product.findById(p._id)).price).toBe(1000);
  });

  it('a draft is readable (staff working view); a deleted or unknown product → 404', async () => {
    const admin = await signIn('admin');
    const draft = await simple({ isActive: false });
    expect((await load(admin, draft._id)).isActive).toBe(false);
    const gone = await simple({ deletedAt: new Date() });
    await get(admin, gone._id).expect(404);
    await patch(admin, gone._id, { updatedAt: new Date().toISOString(), price: 5 }).expect(404);
    await get(admin, '64b000000000000000000000').expect(404);
  });
});

describe('simple product', () => {
  let admin;
  beforeEach(async () => { admin = await signIn('admin'); });

  it('changes price and stock, keeps everything else, purges cache and audits', async () => {
    const p = await simple({ shortDescription: 'Keep me', tags: ['rack'] });
    const view = await load(admin, p._id);
    const tags = jest.spyOn(cacheService, 'invalidateTags');

    const res = await patch(admin, p._id, { updatedAt: view.updatedAt, price: 1250.5, stock: 'out' }).expect(200);
    expect(res.body.changed).toBe(true);
    expect(res.body.product).toMatchObject({ price: 1250.5, stock: 'out', priceMin: 1250.5, priceMax: 1250.5 });
    expect(res.body.product.updatedAt).not.toBe(view.updatedAt);

    const saved = await Product.findById(p._id).lean();
    expect(saved).toMatchObject({ price: 1250.5, priceMin: 1250.5, priceMax: 1250.5, stock: 'out', stockRank: 1, shortDescription: 'Keep me', tags: ['rack'], name: p.name });
    expect(tags).toHaveBeenCalledWith('products');

    const log = await AuditLog.findOne({ resource: 'Product' }).lean();
    expect(JSON.stringify(log)).toContain('price_stock');
  });

  it('a stale copy → 409 and nothing is written', async () => {
    const p = await simple();
    const view = await load(admin, p._id);
    await Product.updateOne({ _id: p._id }, { $set: { price: 1100 } }); // a colleague saves on the web
    const res = await patch(admin, p._id, { updatedAt: view.updatedAt, price: 900 }).expect(409);
    expect(res.body.message).toMatch(/Reload/);
    expect((await Product.findById(p._id)).price).toBe(1100);
  });

  it('the same request twice → one change, one audit row, second is a no-op (not a 409)', async () => {
    const p = await simple();
    const view = await load(admin, p._id);
    const body = { updatedAt: view.updatedAt, price: 800 };
    expect((await patch(admin, p._id, body).expect(200)).body.changed).toBe(true);
    const again = await patch(admin, p._id, body).expect(200);
    expect(again.body.changed).toBe(false);
    expect(again.body.product.price).toBe(800);
    expect(await AuditLog.countDocuments({ resource: 'Product' })).toBe(1);
  });

  it('two phones at once → exactly one wins', async () => {
    const p = await simple();
    const view = await load(admin, p._id);
    const results = await Promise.all([
      patch(admin, p._id, { updatedAt: view.updatedAt, price: 700 }),
      patch(admin, p._id, { updatedAt: view.updatedAt, price: 600 }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200).body.product.price;
    expect((await Product.findById(p._id)).price).toBe(winner);
  });

  it('original price: must be above the price; null clears it and the sale window', async () => {
    const p = await simple({ price: 800, originalPrice: 1000, saleEndsAt: new Date(Date.now() + 86400000) });
    let view = await load(admin, p._id);
    await patch(admin, p._id, { updatedAt: view.updatedAt, originalPrice: 800 }).expect(400);
    // raising the price over the struck-through price would silently kill the discount
    await patch(admin, p._id, { updatedAt: view.updatedAt, price: 1200 }).expect(400);
    await patch(admin, p._id, { updatedAt: view.updatedAt, price: 1200, originalPrice: 1500 }).expect(200);
    view = await load(admin, p._id);
    expect(view).toMatchObject({ price: 1200, originalPrice: 1500 });
    expect(view.saleEndsAt).not.toBeNull();
    await patch(admin, p._id, { updatedAt: view.updatedAt, originalPrice: null }).expect(200);
    const saved = await Product.findById(p._id).lean();
    expect(saved.originalPrice).toBeNull();
    expect(saved.saleEndsAt).toBeNull();
    expect(saved.price).toBe(1200);
  });

  it('rejects bad or extra input and writes nothing', async () => {
    const p = await simple();
    const { updatedAt } = await load(admin, p._id);
    const bad = [
      { price: 900 },                                   // no version
      { updatedAt: 'yesterday', price: 900 },
      { updatedAt },                                    // nothing to change
      { updatedAt, price: '900' },
      { updatedAt, price: -1 },
      { updatedAt, price: 10.123 },
      { updatedAt, price: 1e12 },
      { updatedAt, stock: 'plenty' },
      { updatedAt, price: 900, name: 'Hacked' },
      { updatedAt, price: 900, isActive: false },
      { updatedAt, price: 900, priceMin: 1 },
      { updatedAt, variants: [{ id: 'x', price: 1 }] },
    ];
    for (const body of bad) await patch(admin, p._id, body).expect(400);
    const saved = await Product.findById(p._id).lean();
    expect(saved).toMatchObject({ price: 1000, stock: 'in', name: p.name, isActive: true });
    expect(await AuditLog.countDocuments({ resource: 'Product' })).toBe(0);
  });

  it('out → in queues the back-in-stock path without failing the write', async () => {
    const p = await simple({ stock: 'out' });
    const view = await load(admin, p._id);
    const res = await patch(admin, p._id, { updatedAt: view.updatedAt, stock: 'in' }).expect(200);
    expect(res.body.product.stock).toBe('in');
    expect((await Product.findById(p._id).lean()).stockRank).toBe(0);
  });
});

describe('variable product', () => {
  let admin;
  beforeEach(async () => { admin = await signIn('admin'); });

  it('changes one model; the other model and the server-derived range follow', async () => {
    const p = await variable();
    const view = await load(admin, p._id);
    expect(view).toMatchObject({ productType: 'variable', price: 2000, priceMin: 2000, priceMax: 3000, stock: 'in' });
    const [swift, baleno] = view.variants;

    const res = await patch(admin, p._id, { updatedAt: view.updatedAt, variants: [{ id: swift.id, price: 3500, stock: 'out' }] }).expect(200);
    expect(res.body.product).toMatchObject({ price: 3000, priceMin: 3000, priceMax: 3500, stock: 'out' });

    const saved = await Product.findById(p._id).lean();
    expect(saved.variants.map((v) => [String(v._id), v.label, v.price, v.stock])).toEqual([
      [swift.id, 'Swift', 3500, 'out'],
      [baleno.id, 'Baleno', 3000, 'out'],
    ]);
    expect(saved).toMatchObject({ price: 3000, priceMin: 3000, priceMax: 3500, stock: 'out', stockRank: 1 });
  });

  it('top-level price/stock, an unknown model, a repeated model and extra fields are rejected', async () => {
    const p = await variable();
    const view = await load(admin, p._id);
    const id = view.variants[0].id;
    const { updatedAt } = view;
    await patch(admin, p._id, { updatedAt, price: 1 }).expect(400);
    await patch(admin, p._id, { updatedAt, stock: 'out' }).expect(400);
    await patch(admin, p._id, { updatedAt, variants: [] }).expect(400);
    await patch(admin, p._id, { updatedAt, variants: [{ id: '64b000000000000000000000', price: 1 }] }).expect(409);
    await patch(admin, p._id, { updatedAt, variants: [{ id, price: 1 }, { id, price: 2 }] }).expect(400);
    await patch(admin, p._id, { updatedAt, variants: [{ id, price: 1, label: 'Hacked' }] }).expect(400);
    const saved = await Product.findById(p._id).lean();
    expect(saved.variants.map((v) => [v.label, v.price])).toEqual([['Swift', 2000], ['Baleno', 3000]]);
  });

  it('stale copy → 409 and no model is changed', async () => {
    const p = await variable();
    const view = await load(admin, p._id);
    await Product.updateOne({ _id: p._id }, { $set: { shortDescription: 'edited on web' } });
    await patch(admin, p._id, { updatedAt: view.updatedAt, variants: [{ id: view.variants[0].id, price: 1 }] }).expect(409);
    expect((await Product.findById(p._id).lean()).variants[0].price).toBe(2000);
  });
});
