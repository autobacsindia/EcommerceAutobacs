/**
 * Double-click guard for ₹0 ("free with coupon") orders.
 *
 * A paid order is protected by Razorpay: a second click makes a second unpaid order
 * that nobody pays. A ₹0 order is confirmed the moment it is created, so a second
 * click would be a second real order. One claim per customer (Redis SET NX, memory
 * fallback when Redis is down) lets exactly one request through; the other is
 * answered with the order the first one made (orderService.createOrder).
 */
import { getRedisClient, isRedisHealthy } from './redisClient.js';

export const FREE_ORDER_CLAIM_SEC = 60;
const memoryClaims = new Map(); // key → expiry ms; only while Redis is unavailable
const keyFor = (userId) => `free-order:${userId}`;

export async function claimFreeOrder(userId) {
  const key = keyFor(userId);
  const redis = getRedisClient();
  if (redis && isRedisHealthy()) {
    try {
      return Boolean(await redis.set(key, '1', 'NX', 'EX', FREE_ORDER_CLAIM_SEC));
    } catch { /* fall through to the in-process guard */ }
  }
  const now = Date.now();
  const until = memoryClaims.get(key);
  if (until && until > now) return false;
  if (memoryClaims.size > 5000) memoryClaims.clear(); // bounded; losing one only re-allows a retry
  memoryClaims.set(key, now + FREE_ORDER_CLAIM_SEC * 1000);
  return true;
}

/** Let the customer try again at once after a request that made no order. */
export async function releaseFreeOrder(userId) {
  const key = keyFor(userId);
  memoryClaims.delete(key);
  const redis = getRedisClient();
  if (redis && isRedisHealthy()) {
    try { await redis.del(key); } catch { /* the TTL clears it */ }
  }
}
