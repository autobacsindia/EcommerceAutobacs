/**
 * Who is here now, in Redis only (never MongoDB: a write per visitor every 20 s).
 *
 * One sorted set for the site and one per product: member = anonymous visitor id,
 * score = when they were last seen. The same id from two tabs is one member, so a
 * person counts once on the site and once per product. Old members are trimmed on
 * every beat, and a set nobody touches expires by itself.
 *
 * Each call is one MULTI: one round trip, atomic across both API replicas.
 */
import { getRedisClient, isRedisHealthy } from '../redisClient.js';
import { LEAVE_GRACE_SECONDS, MAX_MEMBERS, TTL_SECONDS } from '../../config/livePresence.js';

export const SITE_KEY = 'presence:site';
export const productKey = (productId) => `presence:product:${productId}`;

const TTL_MS = TTL_SECONDS * 1000;
/** The score that makes a member expire LEAVE_GRACE_SECONDS from now. */
const leavingScore = (now) => now - TTL_MS + LEAVE_GRACE_SECONDS * 1000;

export class PresenceUnavailableError extends Error {}

function connection() {
  const redis = getRedisClient();
  if (!redis || !isRedisHealthy()) throw new PresenceUnavailableError('Redis unavailable');
  return redis;
}

async function run(multi) {
  const replies = await multi.exec();
  if (!replies) throw new PresenceUnavailableError('Redis transaction aborted');
  for (const [err] of replies) if (err) throw err;
  return replies.map(([, value]) => value);
}

const addSeen = (multi, key, id, now) => multi
  .zremrangebyscore(key, '-inf', now - TTL_MS)
  .zadd(key, now, id)
  // Over the ceiling: drop the longest-unseen. A no-op at any real traffic level.
  .zremrangebyrank(key, 0, -(MAX_MEMBERS + 1))
  .pexpire(key, TTL_MS)
  .zcard(key);

// XX: never add someone who is not there. LT: only ever shorten their stay.
const markLeaving = (multi, key, id, now) => multi.zadd(key, 'XX', 'LT', leavingScore(now), id);

/**
 * Record "this visitor is here now" and read both counts.
 * @param {{ id: string, productId?: string|null, leftProductId?: string|null, replacesId?: string|null }} visit
 *   leftProductId: the product page they just moved away from.
 *   replacesId: their previous (expired) id, removed so they are not counted twice.
 * @returns {Promise<{ site: number, product: number|null }>}
 */
export async function recordBeat({ id, productId = null, leftProductId = null, replacesId = null }, now = Date.now()) {
  const multi = connection().multi();
  if (replacesId) {
    multi.zrem(SITE_KEY, replacesId);
    if (productId) multi.zrem(productKey(productId), replacesId);
  }
  if (leftProductId && leftProductId !== productId) markLeaving(multi, productKey(leftProductId), id, now);
  if (productId) addSeen(multi, productKey(productId), id, now);
  addSeen(multi, SITE_KEY, id, now);

  const replies = await run(multi);
  // The site block is last (5 replies), the product block sits just before it.
  return { site: replies.at(-1), product: productId ? replies.at(-6) : null };
}

/**
 * The visitor closed or hid the page: let them drop off after the grace period. If they
 * have another tab open here, its next beat keeps them counted.
 */
export async function recordLeave({ id, productId = null }, now = Date.now()) {
  const multi = connection().multi();
  markLeaving(multi, SITE_KEY, id, now);
  if (productId) markLeaving(multi, productKey(productId), id, now);
  await run(multi);
}
