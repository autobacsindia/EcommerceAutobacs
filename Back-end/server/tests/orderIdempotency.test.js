/**
 * POST /orders with an Idempotency-Key: the same key twice → ONE order
 * (customer app retry after a timeout, 2026-12-18). Also: a different key makes
 * a new order, a failed create releases the key, a key in flight answers 409,
 * keys are per user, and Redis being down never blocks checkout.
 */
import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

// Plain functions, not jest.fn: jest.config's resetMocks wipes jest.fn implementations.
const store = new Map();
let redisMode = 'up'; // 'up' | 'down'
const fakeRedis = {
  async set(key, value, ...args) {
    if (args.includes('NX') && store.has(key)) return null;
    store.set(key, value);
    return 'OK';
  },
  async get(key) { return store.has(key) ? store.get(key) : null; },
  async del(key) { return store.delete(key) ? 1 : 0; },
};
const downRedis = {
  set: async () => { throw new Error('ECONNREFUSED'); },
  get: async () => { throw new Error('ECONNREFUSED'); },
  del: async () => { throw new Error('ECONNREFUSED'); },
};

const orders = new Map();
let created = 0;
let createImpl = null;

jest.unstable_mockModule('../services/redisClient.js', () => ({
  getRedisClient: () => (redisMode === 'down' ? downRedis : fakeRedis),
  redisClient: null,
  redisDownSince: null,
  checkRedisHealth: async () => true,
  isRedisHealthy: () => true,
  markRedisDown: () => {},
  default: null,
}));
jest.unstable_mockModule('../services/orderService.js', () => ({
  default: {
    createOrder: async (userId) => {
      if (createImpl) return createImpl(userId);
      created += 1;
      const order = { _id: `order_${created}`, user: userId, totalAmount: 1000 };
      orders.set(order._id, order);
      return order;
    },
  },
}));
jest.unstable_mockModule('../repositories/orderRepository.js', () => ({
  default: { findWithPopulated: async (id) => orders.get(String(id)) ?? null },
}));

const { createOrder } = await import('../controllers/orderController.js');

let currentUser = 'u1';
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = { id: currentUser, email: 'a@example.com' }; next(); });
app.post('/orders', createOrder);

const body = {
  items: [{ product: 'p1', quantity: 1 }],
  shippingAddress: { fullName: 'A', phone: '9876543210', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
  acceptTerms: true,
};
const ATTEMPT = 'attempt-0000-0000-0000-000000000001';
const post = (key) => {
  const r = request(app).post('/orders').send(body);
  return key ? r.set('Idempotency-Key', key) : r;
};

beforeEach(() => {
  store.clear(); orders.clear(); created = 0; createImpl = null; redisMode = 'up'; currentUser = 'u1';
});

test('same key twice → one order, the retry gets the same order back', async () => {
  const first = await post(ATTEMPT);
  const second = await post(ATTEMPT);
  expect(first.status).toBe(201);
  expect(second.status).toBe(200);
  expect(second.body.replayed).toBe(true);
  expect(second.body.order._id).toBe(first.body.order._id);
  expect(created).toBe(1);
});

test('a different key (a new checkout attempt) creates a new order', async () => {
  await post(ATTEMPT);
  await post('attempt-0000-0000-0000-000000000002');
  expect(created).toBe(2);
});

test('no key or a malformed key behaves as before (no guard)', async () => {
  await post(); await post();
  await post('short'); await post('short');
  expect(created).toBe(4);
});

test('a key still being processed answers 409 ORDER_IN_PROGRESS and creates nothing', async () => {
  store.set(`idem:order:u1:${ATTEMPT}`, 'pending');
  const res = await post(ATTEMPT);
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('ORDER_IN_PROGRESS');
  expect(created).toBe(0);
});

test('a failed create releases the key so a corrected retry can succeed', async () => {
  createImpl = async () => { const e = new Error('Coupon expired'); e.statusCode = 400; throw e; };
  const bad = await post(ATTEMPT);
  expect(bad.status).toBe(400);
  expect(store.has(`idem:order:u1:${ATTEMPT}`)).toBe(false);
  createImpl = null;
  const ok = await post(ATTEMPT);
  expect(ok.status).toBe(201);
  expect(created).toBe(1);
});

test('keys are per customer: another user with the same key gets their own order', async () => {
  const a = await post(ATTEMPT);
  currentUser = 'u2';
  const b = await post(ATTEMPT);
  expect(b.status).toBe(201);
  expect(b.body.order._id).not.toBe(a.body.order._id);
  expect(created).toBe(2);
});

test('Redis down never blocks checkout (falls back to no guard)', async () => {
  redisMode = 'down';
  const res = await post(ATTEMPT);
  expect(res.status).toBe(201);
  expect(created).toBe(1);
});
