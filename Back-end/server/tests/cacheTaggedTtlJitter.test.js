/**
 * A tagged cache entry must never outlive its tag index, or a purge (brand /
 * price / catalogue edit) can miss it. Production 2026-12-10 warned:
 * "Tagged TTL 7811s for 'v1:default:brands:withCounts=true' exceeds tag-index
 * lifetime (7200s)" — ±10% jitter pushed BRANDS (7200s) past the index.
 */
import { jest } from '@jest/globals';
import CacheService from '../services/cache/CacheService.js';
import { MAX_TAGGED_TTL } from '../services/cache/tagIndex.js';

// Call the real wrap()/applyTTLJitter() on a bare `this` — constructing the
// service would start its cleanup timers and Redis work.
function harness() {
  const set = jest.fn(async () => {});
  const self = {
    metrics: { ttlJitterApplied: 0, errors: 0 },
    applyTTLJitter: CacheService.prototype.applyTTLJitter,
    get: async () => null,
    set,
  };
  const wrap = (key, opts) => CacheService.prototype.wrap.call(self, key, async () => ({ ok: true }), opts);
  return { wrap, set };
}

afterEach(() => jest.restoreAllMocks());

describe('CacheService.wrap — TTL jitter vs tag index', () => {
  it('caps a tagged entry at the tag-index ceiling when jitter rounds up', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.999); // maximum upward jitter
    const { wrap, set } = harness();
    await wrap('brands:withCounts=true', { ttl: MAX_TAGGED_TTL, tags: ['brands'] });
    expect(set.mock.calls[0][2]).toBe(MAX_TAGGED_TTL);
  });

  it('still jitters downwards for tagged entries (expiries stay spread)', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const { wrap, set } = harness();
    await wrap('brands:withCounts=true', { ttl: MAX_TAGGED_TTL, tags: ['brands'] });
    expect(set.mock.calls[0][2]).toBeLessThan(MAX_TAGGED_TTL);
  });

  it('leaves untagged entries fully jittered', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.999);
    const { wrap, set } = harness();
    await wrap('plain', { ttl: MAX_TAGGED_TTL });
    expect(set.mock.calls[0][2]).toBeGreaterThan(MAX_TAGGED_TTL);
  });

  it('short tagged TTLs keep their jitter (cap only bites at the ceiling)', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.999);
    const { wrap, set } = harness();
    await wrap('k', { ttl: 600, tags: ['products'] });
    expect(set.mock.calls[0][2]).toBeGreaterThan(600);
  });
});
