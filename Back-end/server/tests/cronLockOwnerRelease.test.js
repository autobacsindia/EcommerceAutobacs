/**
 * The cron lock is released only by the run that took it (audit 2026-12-21).
 * A run that outlived its TTL used to DEL the other replica's fresh lock.
 */
import { jest } from '@jest/globals';

/** Just enough of ioredis for the lock: SET NX EX, GET, DEL, and the release script. */
class FakeRedis {
  constructor() { this.store = new Map(); }
  async set(key, value, ...opts) {
    if (opts.includes('NX') && this.store.has(key)) return null;
    this.store.set(key, value);
    return 'OK';
  }
  async get(key) { return this.store.has(key) ? this.store.get(key) : null; }
  async del(key) { return this.store.delete(key) ? 1 : 0; }
  async eval(script, numKeys, key, token) {
    // The compare-and-delete release: only the holder's token deletes the key.
    expect(script).toMatch(/redis\.call\("get", KEYS\[1\]\) == ARGV\[1\]/);
    return this.store.get(key) === token ? this.del(key) : 0;
  }
  async flushall() { this.store.clear(); }
}

const { default: CronService } = await import('../services/cronService.js');
const cronService = new CronService();

describe('withDistributedLock', () => {
  let redis;
  let saved;
  beforeEach(() => {
    saved = cronService.redis;
    redis = new FakeRedis();
    cronService.redis = redis;
  });
  afterEach(async () => {
    cronService.redis = saved;
    await redis.flushall();
  });

  it('runs the job and releases its own lock', async () => {
    const fn = jest.fn(async () => 'done');
    await expect(cronService.withDistributedLock('lock:a', 60, fn)).resolves.toBe('done');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(await redis.get('lock:a')).toBeNull();
  });

  it('skips while another instance holds the lock', async () => {
    await redis.set('lock:b', 'other-instance', 'EX', 60);
    const fn = jest.fn();
    await cronService.withDistributedLock('lock:b', 60, fn);
    expect(fn).not.toHaveBeenCalled();
    expect(await redis.get('lock:b')).toBe('other-instance');
  });

  it("an overrunning job does NOT delete the next holder's lock", async () => {
    await cronService.withDistributedLock('lock:c', 60, async () => {
      // Our TTL ran out mid-run and the other replica took the lock.
      await redis.del('lock:c');
      await redis.set('lock:c', 'other-instance', 'EX', 60);
    });
    expect(await redis.get('lock:c')).toBe('other-instance');
  });
});
