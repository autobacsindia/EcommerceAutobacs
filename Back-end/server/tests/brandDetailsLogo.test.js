/**
 * GET /products/brands/:brandName/details — a brand without a logo says so.
 *
 * It used to answer with a made-up via.placeholder.com URL. The shop's CSP blocks
 * that host, so every logo-less brand page preloaded a picture that could never
 * load, and only then drew the brand's initial.
 */
import request from 'supertest';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import Brand from '../models/Brand.js';
import Product from '../models/Product.js';
import * as dbHandler from './db-handler.js';

const details = (name) => request(app).get(`/api/v1/products/brands/${name}/details`);

describe('GET /products/brands/:brandName/details — logo', () => {
  beforeAll(async () => {
    await dbHandler.connect();
  });

  afterEach(async () => {
    await dbHandler.clearDatabase();
  });

  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  it('is null for a brand saved without one', async () => {
    await Brand.create({ name: 'Tough Dog', slug: 'tough-dog', isActive: true });

    const res = await details('tough-dog');

    expect(res.status).toBe(200);
    expect(res.body.brand.name).toBe('Tough Dog');
    expect(res.body.brand.logo).toBeNull();
  });

  it('is null for a brand known only from its products', async () => {
    await Product.create({
      name: 'Unlisted Light Bar',
      slug: 'unlisted-light-bar',
      description: 'Test product',
      price: 4999,
      brand: 'Unlisted',
      isActive: true,
    });

    const res = await details('unlisted');

    expect(res.status).toBe(200);
    expect(res.body.brand.id).toBeNull();
    expect(res.body.brand.logo).toBeNull();
  });

  it('is the saved picture when there is one', async () => {
    const url = 'https://img.autobacsindia.com/brands/auxbeam.png';
    await Brand.create({ name: 'Auxbeam', slug: 'auxbeam', isActive: true, logo: { url } });

    const res = await details('auxbeam');

    expect(res.body.brand.logo).toBe(url);
  });

  it('is still a 404 for a brand that does not exist', async () => {
    expect((await details('no-such-brand')).status).toBe(404);
  });
});
