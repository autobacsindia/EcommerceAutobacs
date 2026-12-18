/**
 * One order per checkout attempt — `Idempotency-Key` on POST /orders (2026-12-18).
 *
 * The customer app retries "Place order" after a timeout. Without a key, a
 * request that timed out on the phone but completed on the server created a
 * second unpaid order on the retry. The client now sends one random key per
 * checkout attempt; the same key from the same customer yields the same order.
 *
 * Claim → create → remember, the same shape as the Razorpay webhook claim
 * (middleware/razorpayWebhook.js):
 *   - first request:   SET NX "pending" (short TTL) → create → SET orderId (24 h)
 *   - same key again:  "pending" → 409 ORDER_IN_PROGRESS; orderId → that order
 *   - create failed:   DEL, so a corrected retry is not locked out
 *
 * Redis, not a unique index on Order: prod runs autoIndex:false, so a new index
 * would need a migration before it protects anything, and a key only has to live
 * as long as a retry window. If Redis is down the request proceeds WITHOUT the
 * guard (today's behaviour) rather than blocking checkout; that is logged.
 * Keys are scoped per user, so one customer can never read another's order.
 */
import { getRedisClient } from './redisClient.js';

/** crypto.randomUUID() from the client; anything else is ignored (no guard). */
const KEY_RE = /^[A-Za-z0-9-]{16,64}$/;
const PENDING = 'pending';
const PENDING_TTL_S = 120; // longer than the client's 35 s request timeout
const DONE_TTL_S = 24 * 60 * 60;

export function parseIdempotencyKey(raw) {
  return typeof raw === 'string' && KEY_RE.test(raw) ? raw : null;
}

const redisKey = (userId, key) => `idem:order:${userId}:${key}`;

/**
 * @returns {Promise<{state:'claimed'}|{state:'inflight'}|{state:'done',orderId:string}|{state:'unavailable'}>}
 */
export async function claimOrderKey(userId, key, redis = getRedisClient()) {
  if (!redis) return { state: 'unavailable' };
  try {
    const rk = redisKey(userId, key);
    const ok = await redis.set(rk, PENDING, 'EX', PENDING_TTL_S, 'NX');
    if (ok) return { state: 'claimed' };
    const value = await redis.get(rk);
    if (!value) {
      // Expired between the two calls: claim again once.
      const retry = await redis.set(rk, PENDING, 'EX', PENDING_TTL_S, 'NX');
      return retry ? { state: 'claimed' } : { state: 'inflight' };
    }
    return value === PENDING ? { state: 'inflight' } : { state: 'done', orderId: value };
  } catch (err) {
    console.warn('[OrderIdempotency] redis unavailable, proceeding without guard:', err.message);
    return { state: 'unavailable' };
  }
}

export async function completeOrderKey(userId, key, orderId, redis = getRedisClient()) {
  if (!redis || !orderId) return;
  try {
    await redis.set(redisKey(userId, key), String(orderId), 'EX', DONE_TTL_S);
  } catch (err) {
    console.warn('[OrderIdempotency] could not record order for key:', err.message);
  }
}

export async function releaseOrderKey(userId, key, redis = getRedisClient()) {
  if (!redis) return;
  try {
    await redis.del(redisKey(userId, key));
  } catch (err) {
    console.warn('[OrderIdempotency] could not release key:', err.message);
  }
}
