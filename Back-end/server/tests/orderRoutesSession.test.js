/**
 * Order and payment routes never create or replace a sign-in session.
 *
 * Only sign-in, sign-up and /auth/refresh may issue tokens. What must hold on
 * these routes, for any token presented:
 *   - a token our server did not sign is refused, and the answer carries no tokens
 *   - a valid token close to its expiry is honoured, and the customer's saved
 *     sessions stay exactly as they were (so the app's own refresh keeps working)
 */
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });

const APP = { 'X-Client': 'roavion' };
const PASSWORD = 'SecurePass123!';
const ORDERS = '/api/v1/orders?limit=1';
const PAYMENTS = '/api/v1/razorpay/not-a-route';

let user;

beforeAll(async () => { await dbHandler.connect(); });
beforeEach(async () => {
  const cols = await mongoose.connection.db.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
  user = await User.create({
    name: 'Session Test', email: 'session@example.test', role: 'customer', phone: '9876543210',
    passwordHash: await bcrypt.hash(PASSWORD, 4),
  });
});
afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

const sessions = async () => (await User.findById(user._id).lean()).refreshTokens.map((t) => t.token);

const expectNoTokens = (res) => {
  for (const h of ['x-token-refreshed', 'x-access-token', 'x-refresh-token']) expect(res.headers[h]).toBeUndefined();
  expect(res.headers['set-cookie']?.join(';') ?? '').not.toMatch(/refreshToken|accessToken/i);
  expect(JSON.stringify(res.body)).not.toMatch(/newAccessToken|newRefreshToken/);
};

describe('order and payment routes do not issue sessions', () => {
  it.each([ORDERS, PAYMENTS])('a token we did not sign gets nothing from %s', async (path) => {
    const foreign = jwt.sign({ id: String(user._id), role: 'customer' }, 'not-our-key-not-our-key-not-our-key', { expiresIn: '4m' });
    const res = await request(server).get(path).set({ ...APP, Authorization: `Bearer ${foreign}` });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expectNoTokens(res);
    expect(await sessions()).toHaveLength(0);
  });

  it('reading orders many times near expiry leaves the signed-in session alone', async () => {
    const login = await request(server).post('/api/v1/auth/login').set(APP).send({ email: user.email, password: PASSWORD });
    expect(login.status).toBe(200);
    const before = await sessions();
    expect(before).toHaveLength(1);

    // The same token the server issued, with only a few minutes left.
    const { exp, iat, ...claims } = jwt.decode(login.body.accessToken);
    const { header } = jwt.decode(login.body.accessToken, { complete: true });
    const nearExpiry = jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '4m', ...(header.kid ? { keyid: header.kid } : {}) });

    for (let i = 0; i < 6; i += 1) {
      const res = await request(server).get(ORDERS).set({ ...APP, Authorization: `Bearer ${nearExpiry}` });
      expect(res.status).toBe(200);
      expectNoTokens(res);
    }
    expect(await sessions()).toEqual(before);

    const renewed = await request(server).post('/api/v1/auth/refresh').set(APP).send({ refreshToken: login.body.refreshToken });
    expect(renewed.status).toBe(200);
  });
});
