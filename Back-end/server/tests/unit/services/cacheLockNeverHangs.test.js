/**
 * A cached lookup must always settle.
 *
 * Incident 2027-01-02: one product-list lookup never finished. Its heartbeat kept the
 * Redis lock alive, so every later request for that list waited forever, and product
 * pages and searches stayed on "Loading" for customers.
 */
import { jest } from '@jest/globals';

// A small in-memory Redis: enough for get / SET NX PX / the release and extend scripts.
const store = new Map();
const live = (k) => {
  const e = store.get(k);
  if (e && e.until <= Date.now()) { store.delete(k); return undefined; }
  return e;
};
const redis = {
  get: async (k) => live(k)?.value ?? null,
  set: async (k, value, mode, ttl, nx) => {
    if (nx && live(k)) return null;
    store.set(k, { value, until: Date.now() + (mode === 'PX' ? ttl : ttl * 1000) });
    return 'OK';
  },
  del: async (k) => Number(store.delete(k)),
  eval: async (script, _n, k, value, ms) => {
    const e = live(k);
    if (e?.value !== value) return 0;
    if (/"del"/.test(script)) store.delete(k); else e.until = Date.now() + Number(ms);
    return 1;
  },
  sadd: async () => 1,
  expire: async () => 1,
  pipeline: () => ({ sadd() { return this; }, expire() { return this; }, exec: async () => [] }),
  multi: () => ({ sadd() { return this; }, expire() { return this; }, exec: async () => [] }),
};
jest.unstable_mockModule('../../../services/cache/redisClient.js', () => ({
  redisClient: redis,
  getRedisClient: () => redis,
}));

const { default: CacheService } = await import('../../../services/cache/CacheService.js');
const { CACHE_CONFIG } = await import('../../../services/cache/config.js');

const never = () => new Promise(() => {});

describe('getWithLock always settles', () => {
  let cache;
  let warn;
  beforeEach(() => {
    store.clear();
    jest.useFakeTimers();
    cache = new CacheService();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { warn.mockRestore(); jest.useRealTimers(); });

  it('a request behind a stuck lookup loads the list itself, and the next one gets it from the cache', async () => {
    cache.getWithLock('list', never, 60).catch(() => {});
    await jest.advanceTimersByTimeAsync(10);

    const second = cache.getWithLock('list', async () => 'products', 60);
    await jest.advanceTimersByTimeAsync(CACHE_CONFIG.LOCK_MAX_WAIT_MS + 500);
    await expect(second).resolves.toBe('products');

    await expect(cache.getWithLock('list', never, 60)).resolves.toBe('products');
  });

  it('a lookup that never finishes is rejected and gives its lock back', async () => {
    const stuck = expect(cache.getWithLock('list', never, 60)).rejects.toThrow('did not finish');
    await jest.advanceTimersByTimeAsync(CACHE_CONFIG.COMPUTE_TIMEOUT_MS + 100);
    await stuck;
    expect(live('list:lock')).toBeUndefined();

    await expect(cache.getWithLock('list', async () => 'products', 60)).resolves.toBe('products');
  });

  it('a normal slow lookup still runs once for everyone waiting', async () => {
    let calls = 0;
    const slow = () => { calls += 1; return new Promise((r) => { setTimeout(() => r('products'), 3000); }); };
    const all = Promise.all([1, 2, 3, 4].map(() => cache.getWithLock('list', slow, 60)));
    await jest.advanceTimersByTimeAsync(3500);
    await expect(all).resolves.toEqual(['products', 'products', 'products', 'products']);
    expect(calls).toBe(1);
  });
});
