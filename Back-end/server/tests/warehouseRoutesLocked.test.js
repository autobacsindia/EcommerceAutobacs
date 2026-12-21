/**
 * The leftover WarehouseInventory endpoints are admin-only (audit 2026-12-21).
 * They were open to anyone, and no website or app screen calls them.
 * GET /warehouses/public (the home page's delivery-network section) stays open.
 */
import request from 'supertest';
import mongoose from 'mongoose';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';

const BASE = '/api/v1/warehouses';

describe('warehouse routes', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  it.each([
    ['get', `/products/${new mongoose.Types.ObjectId()}/availability`],
    ['post', '/select-for-order'],
    ['get', '/nearest?latitude=10&longitude=76'],
  ])('%s %s needs a signed-in admin', async (method, path) => {
    const res = await request(app)[method](`${BASE}${path}`).send({});
    // 401 from auth; an anonymous POST may be stopped by CSRF first (403). Either way, refused.
    expect([401, 403]).toContain(res.status);
  });

  it('GET /public stays open for the home page', async () => {
    const res = await request(app).get(`${BASE}/public`);
    expect(res.status).not.toBe(401);
  });
});
