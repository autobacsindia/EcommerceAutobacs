/**
 * Daily WhatsApp send cap (WHATSAPP_DAILY_LIMIT, default 2,000 — the number's Meta
 * messaging limit shown in Waplify).
 *
 * One Redis counter per India calendar day, `wa:daily:YYYY-MM-DD`, expiring after two
 * days. Meta's real limit counts unique customers over a rolling 24 hours; counting
 * every message per calendar day is stricter, so staying under ours keeps us under
 * theirs.
 *
 * Redis down → the send is ALLOWED (fail open) and a warning logged: losing a
 * customer's order update over a counter outage is worse than the remote chance of
 * hitting Meta's limit, which itself only queues/refuses messages, never charges.
 * No Redis at all (tests, local dev) → an in-process counter.
 */

import { getRedisClient } from '../redisClient.js';

const TTL_SECONDS = 2 * 24 * 60 * 60;
const memory = new Map();

/** YYYY-MM-DD in Asia/Kolkata. */
export const istDay = (now = new Date()) =>
  new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);

const redis = () => {
  const r = getRedisClient();
  return r && r.status !== 'end' ? r : null;
};

/**
 * Take one slot from today's allowance.
 * @param {number} limit
 * @param {Date} [now]
 * @returns {Promise<{allowed: boolean, count: number|null}>}
 */
export async function takeDailySlot(limit, now = new Date()) {
  const key = `wa:daily:${istDay(now)}`;
  const r = redis();
  if (!r) {
    const n = (memory.get(key) || 0) + 1;
    memory.set(key, n);
    return { allowed: n <= limit, count: n };
  }
  try {
    const n = await r.incr(key);
    if (n === 1) await r.expire(key, TTL_SECONDS);
    return { allowed: n <= limit, count: n };
  } catch (err) {
    console.warn(`[WhatsApp] Daily counter unavailable (${err.message}) — sending without the cap check`);
    return { allowed: true, count: null };
  }
}

/** Tests only. */
export const _resetDailyMemory = () => memory.clear();

export default { takeDailySlot, istDay };
