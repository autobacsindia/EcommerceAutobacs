/**
 * Live visitor counts inside the real app: reachable straight from the website's origin
 * without a CSRF token, refused to other sites, and OFF until the owner turns it on.
 */
import request from 'supertest';
import mongoose from 'mongoose';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import productRepository from '../repositories/productRepository.js';
import Product from '../models/Product.js';
import { defaultFlagsFor } from '../config/featureFlags.js';
import * as dbHandler from './db-handler.js';

const PHONE = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';
const beat = (origin) => request(app).post('/api/v1/presence/beat')
  .set({ 'User-Agent': PHONE, 'Content-Type': 'text/plain', Origin: origin }).send('{}');

beforeAll(() => dbHandler.connect());
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

test('off by default', async () => {
  expect(defaultFlagsFor('storefront')['live-visitors']).toBe(false);
  const res = await beat('http://localhost:3000');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ on: false });
});

test('the website may read the answer; no cookie is set', async () => {
  const res = await beat('http://localhost:3000');
  expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  expect(res.headers['set-cookie']).toBeUndefined();
});

test('another website may not', async () => {
  const res = await beat('https://evil.example');
  expect(res.status).toBe(403); // a refusal, not a server fault: a 500 is reported and paged
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
});

test('isPublicProduct: only products shoppers can open', async () => {
  const [live, draft, deleted] = [1, 2, 3].map(() => new mongoose.Types.ObjectId());
  await Product.collection.insertMany([
    { _id: live, slug: 'p1', isActive: true },
    { _id: draft, slug: 'p2', isActive: false },
    { _id: deleted, slug: 'p3', isActive: true, deletedAt: new Date() },
  ]);
  const answers = await Promise.all([live, draft, deleted, new mongoose.Types.ObjectId()]
    .map((id) => productRepository.isPublicProduct(String(id))));
  expect(answers).toEqual([true, false, false, false]);
});
