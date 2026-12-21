import { getRedisClient, isRedisHealthy } from './redisClient.js';

/**
 * Who currently has team chat open. Used for one decision only: whether an
 * @mention also needs an email. Someone looking at the chat does not need mail
 * about a message they just saw.
 *
 * A key per connected user with a short TTL, refreshed by the SSE heartbeat, so
 * a crashed tab or a dead instance expires on its own — nothing to clean up.
 * Without Redis it falls back to this instance's own connections, which is
 * correct for a single-instance deployment and fails safe (treated as offline,
 * so the email is sent) otherwise.
 */
const TTL_SECONDS = 90;
const key = (userId) => `chat:online:${userId}`;
const localUntil = new Map(); // userId -> expiry ms

/*
  "Last seen": when each person last had chat open. One Redis hash with a field
  per person, so it is as big as the staff list and never needs cleaning. Kept
  in Redis and not MongoDB on purpose: it changes on every heartbeat, and losing
  it only means "last seen" is missing until the person opens chat again.
*/
const SEEN_KEY = 'chat:last-seen';
const localSeen = new Map(); // userId -> ms

async function noteSeen(id) {
  const now = Date.now();
  localSeen.set(id, now);
  const redis = getRedisClient();
  if (!redis || !isRedisHealthy()) return;
  try {
    await redis.hset(SEEN_KEY, id, now);
  } catch { /* best effort, like presence */ }
}

/** @returns {Promise<Map<string, number>>} userId -> ms, for those of `userIds` ever seen. */
export async function lastSeenAmong(userIds = []) {
  const ids = userIds.map(String);
  if (!ids.length) return new Map();
  const seen = new Map(ids.filter((id) => localSeen.has(id)).map((id) => [id, localSeen.get(id)]));
  const redis = getRedisClient();
  if (redis && isRedisHealthy()) {
    try {
      const found = await redis.hmget(SEEN_KEY, ...ids);
      ids.forEach((id, i) => { const at = Number(found[i]); if (at > (seen.get(id) ?? 0)) seen.set(id, at); });
    } catch { /* fall back to what this instance knows */ }
  }
  return seen;
}

export async function markOnline(userId) {
  const id = String(userId);
  localUntil.set(id, Date.now() + TTL_SECONDS * 1000);
  await noteSeen(id);
  const redis = getRedisClient();
  if (!redis || !isRedisHealthy()) return;
  try {
    await redis.set(key(id), '1', 'EX', TTL_SECONDS);
  } catch { /* presence is best-effort; a missed beat only costs an extra email */ }
}

export async function markOffline(userId) {
  const id = String(userId);
  localUntil.delete(id);
  await noteSeen(id);
  const redis = getRedisClient();
  if (!redis || !isRedisHealthy()) return;
  try {
    await redis.del(key(id));
  } catch { /* the TTL will clear it */ }
}

/** @returns {Promise<Set<string>>} the subset of `userIds` with chat open. */
export async function onlineAmong(userIds = []) {
  const ids = userIds.map(String);
  if (!ids.length) return new Set();

  const now = Date.now();
  const online = new Set(ids.filter((id) => (localUntil.get(id) ?? 0) > now));

  const redis = getRedisClient();
  if (redis && isRedisHealthy()) {
    try {
      const found = await redis.mget(ids.map(key));
      ids.forEach((id, i) => { if (found[i]) online.add(id); });
    } catch { /* fall back to what this instance knows */ }
  }
  return online;
}
