/**
 * Regression, 2026-12-29: the contact, consultation, support and careers limiters had no key of
 * their own, so all of them added to one count per visitor. A job applicant whose upload failed
 * twice reached 6 on the third try and was refused by a limit of 5 meant for consultations,
 * after every file had uploaded.
 */
import { jest } from '@jest/globals';

const counts = new Map();
jest.unstable_mockModule('../middleware/rate-limit/redisClient.js', () => ({
  redisClient: {
    eval: async (_lua, _n, key, windowSec) => {
      counts.set(key, (counts.get(key) || 0) + 1);
      return [counts.get(key), windowSec];
    },
  },
  checkRedisHealth: async () => true,
  markRedisDown: () => {},
}));

const limiters = await import('../middleware/rate-limit/ecommerceLimiters.js');
const { default: careersRouter } = await import('../routes/careers.js');

const VISITOR = '49.36.1.10';
const limiterOn = (path) => careersRouter.stack
  .find((l) => l.route?.path === path && l.route.methods.post).route.stack[0].handle;
const signature = limiterOn('/applications/upload-signature');
const cleanup = limiterOn('/applications/cleanup');
const submit = limiterOn('/applications');

/** The status a visitor gets from a limiter: 200 = let through. */
async function hit(limiter, ip = VISITOR) {
  let status = 200;
  const req = { method: 'POST', originalUrl: '/api/v1/x', url: '/x', ip, headers: { 'cf-connecting-ip': ip }, body: {}, cookies: {}, get: () => 'jest' };
  const res = { set: () => res, status: (s) => { status = s; return res; }, json: () => res };
  await limiter(req, res, () => {});
  return status;
}

const env = process.env.NODE_ENV;
beforeEach(() => { counts.clear(); process.env.NODE_ENV = 'production'; }); // the limiter lets everything through under 'test'
afterEach(() => { process.env.NODE_ENV = env; });

test('an applicant whose upload fails several times can still send the application', async () => {
  for (let failed = 0; failed < 6; failed += 1) {
    expect(await hit(signature)).toBe(200);
    expect(await hit(cleanup)).toBe(200);
  }
  expect(await hit(signature)).toBe(200);
  expect(await hit(submit)).toBe(200);
});

test('the contact, consultation and support forms do not use up each other or a job application', async () => {
  for (let i = 0; i < 10; i += 1) expect(await hit(limiters.contactFormRateLimit)).toBe(200);
  for (let i = 0; i < 5; i += 1) expect(await hit(limiters.consultationRateLimit)).toBe(200);
  expect(await hit(limiters.supportSubmitRateLimit)).toBe(200);
  expect(await hit(signature)).toBe(200);
  expect(await hit(submit)).toBe(200);
});

test('each limit still stops one visitor, and only that visitor', async () => {
  for (const [limiter, max] of [[limiters.contactFormRateLimit, 10], [limiters.consultationRateLimit, 5], [limiters.supportSubmitRateLimit, 20], [signature, 20], [submit, 5]]) {
    for (let i = 0; i < max; i += 1) expect(await hit(limiter)).toBe(200);
    expect(await hit(limiter)).toBe(429);
    expect(await hit(limiter, '106.51.2.20')).toBe(200);
  }
});

test('every limiter in this file names its own counter', () => {
  const req = { ip: VISITOR, headers: { 'cf-connecting-ip': VISITOR }, body: {}, cookies: {} };
  const keys = Object.values(limiters).filter((l) => typeof l === 'function' && 'keyGenerator' in l).map((l) => l.keyGenerator?.(req));
  expect(keys.length).toBeGreaterThan(5);
  expect(keys).not.toContain(undefined);
  expect(new Set(keys).size).toBe(keys.length);
});
