/**
 * The category filter on a car page (/vehicles/toyota/hilux?category=body-kits).
 *
 * 23 Dec 2026: every category click showed "No products listed". The storefront sends
 * the category SLUG, but /products/by-vehicle put it straight into the `categories`
 * filter, which holds ObjectIds: a CastError, answered with 400.
 */

import request from 'supertest';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import Vehicle from '../models/Vehicle.js';
import categoryMappingService from '../services/categoryMappingService.js';
import * as dbHandler from './db-handler.js';

describe('GET /products/by-vehicle/:vehicle?category=', () => {
  let kits;

  const list = (query = {}) =>
    request(app).get('/api/v1/products/by-vehicle/toyota-hilux').query({ limit: 12, ...query });
  const names = (res) => res.body.products.map((p) => p.name).sort();

  beforeAll(async () => { await dbHandler.connect(); });

  beforeEach(async () => {
    const [hilux, thar] = await Vehicle.create([
      { make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux', isActive: true },
      { make: 'Mahindra', model: 'Thar', slug: 'mahindra-thar', isActive: true },
    ]);
    kits = await Category.create({ name: 'Body Kits', slug: 'body-kits', isActive: true });
    const bumpers = await Category.create({ name: 'Bumpers', slug: 'bumpers', parent: kits._id, isActive: true });
    const lighting = await Category.create({ name: 'Lighting', slug: 'lighting', isActive: true });

    const product = (name, category, vehicle, extra = {}) => {
      const slug = name.toLowerCase().replace(/ /g, '-');
      return {
        name, slug, sku: slug, description: name, price: 1000, isActive: true,
        categories: [category._id], compatibleVehicles: [vehicle._id], ...extra,
      };
    };
    await Product.create([
      product('Hilux Kit', kits, hilux),
      product('Hilux Bumper', bumpers, hilux),
      product('Hilux Lamp', lighting, hilux),
      product('Hilux Draft Kit', kits, hilux, { isActive: false }),
      product('Thar Kit', kits, thar),
    ]);
    // The category lookup is a load-once in-memory cache; reload it for this test's data.
    await categoryMappingService.refresh();
  });

  afterEach(async () => { await dbHandler.clearDatabase(); });

  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  it('filters by slug, including sub-categories, only for this car and only live products', async () => {
    const res = await list({ category: 'body-kits', sortBy: 'createdAt', order: 'desc' });
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(['Hilux Bumper', 'Hilux Kit']);
    expect(res.body.total).toBe(2);
  });

  it('gives the same answer for the category id', async () => {
    const res = await list({ category: String(kits._id) });
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(['Hilux Bumper', 'Hilux Kit']);
  });

  it('accepts several categories, and ignores an unknown one among them', async () => {
    const res = await list({ category: 'lighting,no-such-category' });
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(['Hilux Lamp']);
  });

  it('an unknown category is an empty list, not an error and not the whole catalogue', async () => {
    const res = await list({ category: 'no-such-category' });
    expect(res.status).toBe(200);
    expect(res.body.products).toEqual([]);
    expect(res.body.total).toBe(0);
  });

  it('counts the whole filtered set when the page is smaller', async () => {
    const res = await list({ category: 'body-kits', limit: 1, page: 2 });
    expect(res.body.products).toHaveLength(1);
    expect(res.body.total).toBe(2);
    expect(res.body.pages).toBe(2);
  });

  it('no category still lists everything for the car', async () => {
    const res = await list();
    expect(names(res)).toEqual(['Hilux Bumper', 'Hilux Kit', 'Hilux Lamp']);
  });
});
