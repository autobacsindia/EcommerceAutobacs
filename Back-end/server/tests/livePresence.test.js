/**
 * Live visitor counts (routes/presence.js, services/presence/*).
 *
 * Invariants:
 *   - a count is the number of distinct visitors seen recently: never padded or guessed;
 *   - one person = one, however many tabs; each product counts on its own;
 *   - leaving, a crash and an expired id all bring the count down by themselves;
 *   - below the minimum nothing is sent; switched off, nothing is counted;
 *   - ids cannot be made up, unknown products create no keys, bots are not people;
 *   - Redis down = a quiet 503, never a wrong number.
 *
 * Also runs on a real server:  PRESENCE_TEST_REDIS_URL=redis://127.0.0.1:6399 npx jest …
 */
import { jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import Redis from 'ioredis';
import { FakePresenceRedis } from './helpers/fakePresenceRedis.js';

process.env.JWT_SECRET ||= 'test-secret-for-live-presence-only';

const REAL_URL = process.env.PRESENCE_TEST_REDIS_URL;
const store = REAL_URL ? new Redis(REAL_URL) : new FakePresenceRedis();
let healthy = true;
jest.unstable_mockModule('../services/redisClient.js', () => ({
  getRedisClient: () => store, isRedisHealthy: () => healthy, redisClient: store,
}));
const isFeatureOn = jest.fn();
jest.unstable_mockModule('../services/featureFlagService.js', () => ({ isFeatureOn, default: { isFeatureOn } }));
const isPublicProduct = jest.fn();
jest.unstable_mockModule('../repositories/productRepository.js', () => ({ default: { isPublicProduct } }));
// The 28-day figures: one document, or whatever a test makes the read do.
const readViewers = jest.fn();
jest.unstable_mockModule('../repositories/productViewersRepository.js', () => ({ readProductViewers: readViewers }));
const readWeekly = jest.fn();
jest.unstable_mockModule('../repositories/weeklyVisitorsRepository.js', () => ({ readWeeklyVisitors: readWeekly, saveWeeklyVisitors: jest.fn() }));
// The limiter's own Redis: one counter per key.
const counters = new Map();
jest.unstable_mockModule('../middleware/rate-limit/redisClient.js', () => ({
  redisClient: { eval: async (_lua, _n, key) => { counters.set(key, (counters.get(key) ?? 0) + 1); return [counters.get(key), 60]; } },
  checkRedisHealth: async () => true, isRedisHealthy: () => true, markRedisDown: () => {},
}));

const { default: presenceRoutes } = await import('../routes/presence.js');
const { forgetCached } = await import('../services/presence/presenceService.js');
const { issueVisitorToken, readVisitorToken } = await import('../services/presence/visitorToken.js');
const { recordBeat, SITE_KEY, productKey } = await import('../services/presence/presenceStore.js');
const {
  LEAVE_GRACE_SECONDS, TTL_SECONDS, BEAT_SECONDS, MAX_BEATS_PER_MINUTE_PER_IP, MAX_NEW_IDS_PER_10_MIN_PER_IP,
  MAX_MEMBERS, TOKEN_LIFETIME_MS, minimumsToShow, weeklyVisitors,
} = await import('../config/livePresence.js');

const app = express();
app.use('/presence', presenceRoutes);

const PHONE = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';
const A = 'a'.repeat(24);
const B = 'b'.repeat(24);
const post = (path, body, headers = {}) => request(app).post(`/presence/${path}`)
  .set({ 'User-Agent': PHONE, 'Content-Type': 'text/plain', ...headers }).send(JSON.stringify(body));
const beat = async (body, headers) => (await post('beat', body, headers)).body;
const arrive = async (p) => (await beat({ p })).token;

const REAL_START = Date.now();
let now;
const wait = (seconds) => { now += seconds * 1000; };

beforeEach(async () => {
  now = REAL_START;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  process.env.LIVE_VISITORS_MIN_SITE = '1';
  process.env.LIVE_VISITORS_MIN_PRODUCT = '1';
  healthy = true;
  counters.clear();
  isFeatureOn.mockReset().mockResolvedValue(true);
  isPublicProduct.mockReset().mockImplementation(async (id) => [A, B].includes(id));
  readViewers.mockReset().mockResolvedValue(null);
  readWeekly.mockReset().mockResolvedValue(null);
  forgetCached();
  await store.flushdb();
});
afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.LIVE_VISITORS_MIN_SITE;
  delete process.env.LIVE_VISITORS_MIN_PRODUCT;
  delete process.env.WEEKLY_VISITORS;
  delete process.env.PRODUCT_VIEWERS_MIN;
});
afterAll(async () => { if (REAL_URL) await store.quit(); });

describe('who is counted', () => {
  test('two visitors are two; the same visitor in two tabs is one', async () => {
    const one = await arrive(A);
    expect(await beat({ t: one, p: A })).toMatchObject({ on: true, site: 1, product: 1, every: BEAT_SECONDS });
    const two = await beat({ p: A });
    expect(two).toMatchObject({ site: 2, product: 2 });
    expect(await beat({ t: two.token, p: A })).toMatchObject({ site: 2, product: 2 });
  });

  test('each product counts on its own; one person on two products is one on the site', async () => {
    const one = await arrive(A);
    expect(await beat({ t: one, p: B })).toMatchObject({ site: 1, product: 1 });
    await arrive(A);
    expect(await beat({ t: one, p: A })).toMatchObject({ site: 2, product: 2 });
    expect(await beat({ t: one, p: B })).toMatchObject({ site: 2, product: 1 });
  });

  test('off a product page: a site count, no product count', async () => {
    expect(await beat({})).toMatchObject({ site: 1, product: null });
  });
});

describe('counts come down', () => {
  test('moving to another product leaves the first after the grace period', async () => {
    const mover = await arrive(A);
    const stayer = await arrive(A);
    await beat({ t: mover, p: B, left: A });
    wait(BEAT_SECONDS);
    expect(await beat({ t: stayer, p: A })).toMatchObject({ product: 2 });
    wait(LEAVE_GRACE_SECONDS - BEAT_SECONDS + 1);
    expect(await beat({ t: stayer, p: A })).toMatchObject({ product: 1 });
  });

  test('closing the page drops the visitor after the grace period', async () => {
    const leaver = await arrive(A);
    const stayer = await arrive(A);
    expect((await post('leave', { t: leaver, p: A })).status).toBe(204);
    wait(LEAVE_GRACE_SECONDS + 1);
    expect(await beat({ t: stayer, p: A })).toMatchObject({ site: 1, product: 1 });
  });

  test('closing one of two tabs keeps the person counted, with no dip', async () => {
    const twoTabs = await arrive(A);
    const watcher = await arrive(A);
    await post('leave', { t: twoTabs, p: A });
    for (let i = 0; i < 4; i += 1) {
      wait(BEAT_SECONDS);
      await beat({ t: twoTabs, p: A });
      expect(await beat({ t: watcher, p: A })).toMatchObject({ site: 2, product: 2 });
    }
  });

  test('a crash or lost connection: gone after the time-out, not before', async () => {
    await arrive(A);
    const stayer = await arrive(A);
    wait(BEAT_SECONDS);
    await beat({ t: stayer, p: A });
    wait(TTL_SECONDS - BEAT_SECONDS - 1);
    expect(await beat({ t: stayer, p: A })).toMatchObject({ site: 2 });
    wait(2);
    expect(await beat({ t: stayer, p: A })).toMatchObject({ site: 1, product: 1 });
  });

  test('a leave for someone who is not there adds nobody', async () => {
    await post('leave', { t: issueVisitorToken().token, p: A });
    expect(await store.keys('*')).toEqual([]);
  });

  test('sets nobody touches expire by themselves', async () => {
    await arrive(A);
    for (const key of [SITE_KEY, productKey(A)]) {
      const ttl = await store.pttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(TTL_SECONDS * 1000);
    }
  });
});

describe('what may be shown', () => {
  test('below the minimum the number is withheld, never raised', async () => {
    process.env.LIVE_VISITORS_MIN_SITE = '3';
    process.env.LIVE_VISITORS_MIN_PRODUCT = '2';
    expect(await beat({ p: A })).toMatchObject({ site: null, product: null });
    expect(await beat({ p: A })).toMatchObject({ site: null, product: 2 });
    expect(await beat({ p: A })).toMatchObject({ site: 3, product: 3 });
  });

  test('site from 25, product from 10 and 28-day viewers from 25 by default; a bad setting falls back to them', () => {
    process.env.LIVE_VISITORS_MIN_SITE = 'lots';
    process.env.LIVE_VISITORS_MIN_PRODUCT = '0';
    expect(minimumsToShow()).toEqual({ site: 25, product: 10, viewers: 25 });
    delete process.env.LIVE_VISITORS_MIN_SITE;
    delete process.env.LIVE_VISITORS_MIN_PRODUCT;
    expect(minimumsToShow()).toEqual({ site: 25, product: 10, viewers: 25 });
  });

  test('the weekly figure: shown exactly as set, only while it is still "the last 7 days"', () => {
    const at = (iso) => weeklyVisitors(new Date(iso));
    expect(at('2026-12-23T08:00:00Z')).toBeNull(); // not set
    process.env.WEEKLY_VISITORS = '12912@2026-12-22';
    expect(at('2026-12-23T08:00:00Z')).toBe(12912);
    expect(at('2026-12-30T18:00:00Z')).toBe(12912);
    expect(at('2026-12-30T18:30:00Z')).toBeNull(); // 31 Dec in India: too old
    expect(at('2026-12-21T12:00:00Z')).toBeNull(); // a day that has not come yet
    for (const bad of ['12912', '13k@2026-12-22', '0@2026-12-22', '12912@2026-13-45', '12912@22-12-2026']) {
      process.env.WEEKLY_VISITORS = bad;
      expect(at('2026-12-23T08:00:00Z')).toBeNull();
    }
  });

  test('a beat carries the weekly figure, whatever the live count is', async () => {
    process.env.LIVE_VISITORS_MIN_SITE = '25';
    expect(await beat({})).toMatchObject({ site: null, week: null });
    process.env.WEEKLY_VISITORS = `12912@${new Date(now + 330 * 60_000).toISOString().slice(0, 10)}`;
    expect(await beat({})).toMatchObject({ site: null, week: 12912 });
  });

  test('the fetched weekly figure wins, until it is too old or cannot be read', async () => {
    const india = (days) => new Date(now + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);
    process.env.WEEKLY_VISITORS = `12912@${india(-5)}`;
    readWeekly.mockResolvedValue({ people: 14001, throughDay: india(-1) });
    expect((await beat({})).week).toBe(14001);
    await beat({});
    expect(readWeekly).toHaveBeenCalledTimes(1); // from memory, not a read per beat
    forgetCached();
    readWeekly.mockResolvedValue({ people: 14001, throughDay: india(-4) });
    expect((await beat({})).week).toBe(12912);
    forgetCached();
    readWeekly.mockRejectedValue(new Error('mongo down'));
    expect((await beat({})).week).toBe(12912);
  });

  describe('people who viewed a product in the last 28 days', () => {
    const india = (days) => new Date(now + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);

    test('its own figure, for a product on sale only, from the minimum up', async () => {
      const hidden = 'c'.repeat(24);
      readViewers.mockResolvedValue({ throughDay: india(-1), people: { [A]: 268, [B]: 24, [hidden]: 900 } });
      expect(await beat({ p: A })).toMatchObject({ viewers: 268 });
      expect(await beat({ p: B })).toMatchObject({ viewers: null });
      expect(await beat({ p: hidden })).toMatchObject({ viewers: null });
      expect(await beat({})).toMatchObject({ viewers: null });
      process.env.PRODUCT_VIEWERS_MIN = '24';
      expect(await beat({ p: B })).toMatchObject({ viewers: 24 });
      expect(readViewers).toHaveBeenCalledTimes(1); // from memory, not a read per beat
    });

    test('gone once too old to be "the last 28 days"; a new import shows within 10 minutes', async () => {
      readViewers.mockResolvedValue({ throughDay: india(-9), people: { [A]: 268 } });
      expect(await beat({ p: A })).toMatchObject({ viewers: null });
      readViewers.mockResolvedValue({ throughDay: india(-1), people: { [A]: 300 } });
      wait(601);
      expect(await beat({ p: A })).toMatchObject({ viewers: 300 });
    });

    test('figures that cannot be read leave the live count working', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      readViewers.mockRejectedValue(new Error('mongo down'));
      expect(await beat({ p: A })).toMatchObject({ on: true, product: 1, viewers: null });
    });
  });

  test('switched off: nothing is counted and no id is handed out', async () => {
    isFeatureOn.mockResolvedValue(false);
    expect(await beat({ p: A })).toEqual({ on: false });
    expect(await store.keys('*')).toEqual([]);
  });

  test('answers are never cached', async () => {
    expect((await post('beat', {})).headers['cache-control']).toBe('no-store');
  });
});

describe('made-up traffic', () => {
  test('an invented or altered id is not believed: a new one is issued', async () => {
    const real = issueVisitorToken().token;
    const altered = `${real[0] === 'A' ? 'B' : 'A'}${real.slice(1)}`;
    for (const t of ['x', altered, 42, null, `${real}x`]) {
      const res = await beat({ t });
      expect(res.token).toBeTruthy();
      expect(res.token).not.toBe(t);
    }
    expect(readVisitorToken(altered)).toBeNull();
    expect((await beat({ t: real })).token).toBeUndefined();
  });

  test('an expired id is swapped for a new one without counting the person twice', async () => {
    const old = await arrive(A);
    const oldId = readVisitorToken(old).id;
    // Still on the page when the day runs out.
    now += TOKEN_LIFETIME_MS;
    await recordBeat({ id: oldId, productId: A }, now);
    const res = await beat({ t: old, p: A });
    expect(res).toMatchObject({ site: 1, product: 1 });
    expect(readVisitorToken(res.token).id).not.toBe(oldId);
  });

  test('an unknown, unpublished or malformed product makes no key', async () => {
    for (const p of ['c'.repeat(24), 'not-an-id', { $ne: null }, `${A}:x`]) {
      expect(await beat({ p })).toMatchObject({ product: null });
    }
    expect(await store.keys('*')).toEqual([SITE_KEY]);
  });

  test('a product is looked up once, not on every beat', async () => {
    const t = await arrive(A);
    await beat({ t, p: A });
    await beat({ t, p: A.toUpperCase() });
    expect(isPublicProduct).toHaveBeenCalledTimes(1);
  });

  test('bots are not visitors', async () => {
    for (const ua of ['Mozilla/5.0 (compatible; Googlebot/2.1)', 'curl/8.0', 'HeadlessChrome/143']) {
      expect(await beat({ p: A }, { 'User-Agent': ua })).toEqual({ on: false });
    }
    expect(await store.keys('*')).toEqual([]);
  });

  test('junk and oversized bodies are refused', async () => {
    const raw = (body) => request(app).post('/presence/beat').set({ 'User-Agent': PHONE, 'Content-Type': 'text/plain' }).send(body);
    expect((await raw('not json')).status).toBe(400);
    expect((await raw('x'.repeat(5000))).status).toBe(413);
  });

  test('one count can never grow past its ceiling', async () => {
    const multi = store.multi();
    for (let i = 0; i < MAX_MEMBERS + 5; i += 1) multi.zadd(SITE_KEY, now - 1000, `m${i}`);
    await multi.exec();
    expect((await recordBeat({ id: 'last' }, now)).site).toBe(MAX_MEMBERS);
    expect(await store.zrange(SITE_KEY, 0, -1)).toContain('last');
  });
});

describe('rate limits (keyed on the real visitor address)', () => {
  const env = process.env.NODE_ENV;
  beforeEach(() => { process.env.NODE_ENV = 'development'; });
  afterEach(() => { process.env.NODE_ENV = env; });
  const from = (ip) => ({ 'cf-connecting-ip': ip });

  test('too many calls from one address are refused; other addresses are not', async () => {
    const t = issueVisitorToken().token;
    counters.set('rl:rate_limit:presence:203.0.113.5', MAX_BEATS_PER_MINUTE_PER_IP - 1);
    expect((await post('beat', { t }, from('203.0.113.5'))).status).toBe(200);
    expect((await post('beat', { t }, from('203.0.113.5'))).status).toBe(429);
    expect((await post('beat', { t }, from('203.0.113.6'))).status).toBe(200);
  });

  test('a flood of new ids is refused while people already here carry on', async () => {
    counters.set('rl:rate_limit:presence-new:203.0.113.5', MAX_NEW_IDS_PER_10_MIN_PER_IP);
    expect((await post('beat', {}, from('203.0.113.5'))).status).toBe(429);
    expect((await post('beat', { t: issueVisitorToken().token }, from('203.0.113.5'))).status).toBe(200);
  });
});

describe('when something is down', () => {
  test('Redis down: a quiet 503 on both calls, no number', async () => {
    healthy = false;
    const res = await post('beat', { p: A });
    expect(res.status).toBe(503);
    expect(res.body.site).toBeUndefined();
    expect((await post('leave', { t: issueVisitorToken().token })).status).toBe(503);
  });

  test('a failed product look-up is not remembered', async () => {
    isPublicProduct.mockRejectedValueOnce(new Error('db down'));
    expect((await post('beat', { p: A })).status).toBe(503);
    expect(await beat({ p: A })).toMatchObject({ product: 1 });
  });
});

test('ids carry nothing about the visitor', () => {
  const { id, token } = issueVisitorToken();
  expect(token.split('.')).toHaveLength(3);
  expect(Buffer.from(id, 'base64url')).toHaveLength(12);
  expect(mongoose.isValidObjectId(id)).toBe(false);
});
