/**
 * Mapping products to a vehicle or a brand edits the product documents, so the shop's
 * copies must be cleared like after a product save: Redis (tag 'products', which also
 * drives the Cloudflare purge) and the Next.js page tags. Nothing changed, nothing cleared.
 */
import { jest } from '@jest/globals';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import Vehicle from '../models/Vehicle.js';
import Brand from '../models/Brand.js';
import Product from '../models/Product.js';
import cacheService from '../services/cacheService.js';
import * as dbHandler from './db-handler.js';

const BASE = '/api/v1';
const ENV = { FRONTEND_URL: 'http://frontend.test', REVALIDATE_SECRET: 'test-only' };
const realFetch = global.fetch;
const realEnv = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));

describe('product mapping clears the shop cache', () => {
  let token;
  let redis;
  let pageTags;

  beforeAll(async () => { await dbHandler.connect(); });

  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  beforeEach(async () => {
    const creds = { email: 'mapper@example.com', password: 'SecurePass123!' };
    await User.create({ name: 'Mapper', email: creds.email, passwordHash: await bcrypt.hash(creds.password, 10), role: 'admin' });
    const login = await request(app).post(`${BASE}/auth/login`).send(creds);
    const cookie = (login.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
    token = cookie ? cookie.split(';')[0].slice('accessToken='.length) : login.body.accessToken;

    Object.assign(process.env, ENV);
    pageTags = [];
    global.fetch = jest.fn(async (url, init) => {
      if (String(url).endsWith('/api/revalidate')) pageTags.push(...JSON.parse(init.body).tags);
      return { ok: true, status: 200 };
    });
    redis = jest.spyOn(cacheService, 'invalidateTags');
  });

  afterEach(async () => {
    redis.mockRestore();
    global.fetch = realFetch;
    for (const [k, v] of Object.entries(realEnv)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    await dbHandler.clearDatabase();
  });

  const call = (method, path) => request(app)[method](`${BASE}${path}`).set('Authorization', `Bearer ${token}`);
  const product = (slug, extra = {}) => Product.create({
    name: slug, slug, description: 'Test product', price: 4999, brand: 'Autobacs', isActive: true, ...extra,
  });
  const thar = () => Vehicle.create({ make: 'Mahindra', model: 'Thar', slug: 'mahindra-thar', isActive: true });
  const cleared = () => redis.mock.calls.map(([tag]) => tag);

  it('vehicle: mapping clears the products that changed', async () => {
    const v = await thar();
    const fresh = await product('fresh');
    const already = await product('already', { compatibleVehicles: [v._id] });

    const res = await call('post', `/vehicles/${v._id}/products/map`).send({ productIds: [fresh._id, already._id] });

    expect(res.status).toBe(200);
    expect(res.body.modifiedCount).toBe(1);
    expect(cleared()).toEqual(expect.arrayContaining(['vehicles', 'products']));
    expect(pageTags).toEqual(['home:products', 'product:list', 'product:fresh']);
  });

  it('vehicle: mapping again changes nothing and clears nothing', async () => {
    const v = await thar();
    const p = await product('already', { compatibleVehicles: [v._id] });

    const res = await call('post', `/vehicles/${v._id}/products/map`).send({ productIds: [p._id] });

    expect(res.body.modifiedCount).toBe(0);
    expect(cleared()).not.toContain('products');
    expect(pageTags).toEqual([]);
  });

  it('vehicle: unmapping clears the product, and a second time clears nothing', async () => {
    const v = await thar();
    const p = await product('fitted', { compatibleVehicles: [v._id] });

    expect((await call('delete', `/vehicles/${v._id}/products/${p._id}`)).status).toBe(200);
    expect((await Product.findById(p._id)).compatibleVehicles).toHaveLength(0);
    expect(cleared()).toEqual(expect.arrayContaining(['vehicles', 'products']));
    expect(pageTags).toContain('product:fitted');

    redis.mockClear();
    pageTags.length = 0;
    expect((await call('delete', `/vehicles/${v._id}/products/${p._id}`)).status).toBe(200);
    expect(cleared()).not.toContain('products');
    expect(pageTags).toEqual([]);
  });

  it('brand: adding and removing products refreshes their pages too', async () => {
    const b = await Brand.create({ name: 'Bosch', slug: 'bosch', isActive: true });
    const p = await product('wiper');

    expect((await call('post', `/brands/${b._id}/products`).send({ productIds: [p._id] })).status).toBe(200);
    expect(cleared()).toContain('products');
    expect(pageTags).toEqual(['home:products', 'product:list', 'product:wiper']);

    redis.mockClear();
    pageTags.length = 0;
    expect((await call('delete', `/brands/${b._id}/products/${p._id}`)).status).toBe(200);
    expect(cleared()).toContain('products');
    expect(pageTags).toContain('product:wiper');
  });
});
