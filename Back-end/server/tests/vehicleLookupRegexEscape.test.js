/**
 * Public vehicle / brand / blog lookups treat the visitor's text as a LITERAL name.
 *
 * 10 Dec 2026: /vehicles/Toyota/Land%20Cruiser%20100%20(LC100) was a 404 on the live
 * site. GET /vehicles/make-model/:make/:model built `new RegExp(^${model}$)` from the
 * URL, so "(LC100)" read as a regex group and the stored name never matched. The same
 * raw text went into the product-name search on that route, /brands?search= and the
 * blog `category` filter, where a bad pattern ("(" or "[") made MongoDB throw.
 */

import request from 'supertest';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import Vehicle from '../models/Vehicle.js';
import Brand from '../models/Brand.js';
import * as dbHandler from './db-handler.js';

const BASE = '/api/v1';
const enc = encodeURIComponent;

describe('vehicle lookups escape the URL text', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterEach(async () => { await dbHandler.clearDatabase(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  const seed = () => Vehicle.create([
    { make: 'Toyota', model: 'Land Cruiser 100 (LC100)', slug: 'toyota-land-cruiser-100-lc100', isActive: true },
    { make: 'Mitsubishi', model: 'Pajero SFX / GLX', slug: 'mitsubishi-pajero-sfx-glx', isActive: true },
    { make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux', isActive: true },
  ]);

  it('finds a model whose name has brackets (the LC100 404)', async () => {
    await seed();
    const res = await request(app).get(`${BASE}/vehicles/make-model/Toyota/${enc('Land Cruiser 100 (LC100)')}`);
    expect(res.status).toBe(200);
    expect(res.body.vehicle.slug).toBe('toyota-land-cruiser-100-lc100');
  });

  it('still matches case-insensitively, and a slash in the name works', async () => {
    await seed();
    const res = await request(app).get(`${BASE}/vehicles/make-model/toyota/${enc('land cruiser 100 (lc100)')}`);
    expect(res.status).toBe(200);
    const pajero = await request(app).get(`${BASE}/vehicles/make-model/Mitsubishi/${enc('Pajero SFX / GLX')}`);
    expect(pajero.status).toBe(200);
  });

  it('a regex pattern in the URL is not a wildcard', async () => {
    await seed();
    const res = await request(app).get(`${BASE}/vehicles/make-model/Toyota/${enc('.*')}`);
    expect(res.status).toBe(404);
    const bad = await request(app).get(`${BASE}/vehicles/make-model/Toyota/${enc('Hilux(')}`);
    expect(bad.status).toBe(404); // was a 500: "missing )" from the regex engine
  });

  it('the products-by-vehicle route resolves the bracketed model and takes a literal search', async () => {
    await seed();
    const res = await request(app)
      .get(`${BASE}/vehicles/make-model/Toyota/${enc('Land Cruiser 100 (LC100)')}/products?search=${enc('bar (')}`);
    expect(res.status).toBe(200);
  });

  it('/brands?search= with regex characters does not error', async () => {
    await Brand.create({ name: 'BMC (Italy)', slug: 'bmc-italy' });
    const res = await request(app).get(`${BASE}/brands?search=${enc('BMC (')}`);
    expect(res.status).toBe(200);
    expect(res.body.brands?.map((b) => b.name) ?? res.body.data?.map((b) => b.name)).toContain('BMC (Italy)');
  });

  it('blog category filter with regex characters does not error', async () => {
    const res = await request(app).get(`${BASE}/media/articles?category=${enc('Tips (')}`);
    expect(res.status).toBe(200);
  });
});
