/**
 * Visits that are still going on, in Redis only.
 *
 *   journey:e:<visit>  list   cleaned events, one JSON string each
 *   journey:m:<visit>  hash   first-seen facts (device, source, visitor id, account)
 *   journey:open       zset   visit → when to look at it next
 *   journey:o:<order>  string the last visit that tried to pay for this order. One order
 *                      can never make two visits "paid".
 *
 * Lists are append-only and events carry an id, so a batch sent twice, or by two tabs
 * through two servers, cannot be counted twice: repeats are dropped when the visit closes.
 */
import { getRedisClient, isRedisHealthy } from '../redisClient.js';
import {
  BUFFER_TTL_SECONDS, CLOSE_GRACE_MS, MAX_EVENTS_PER_VISIT, MAX_OPEN_VISITS, VISIT_IDLE_MS,
} from '../../config/journey.js';

export const OPEN_KEY = 'journey:open';
const eventsKey = (visit) => `journey:e:${visit}`;
const metaKey = (visit) => `journey:m:${visit}`;
const orderKey = (order) => `journey:o:${order}`;

export class JourneyUnavailableError extends Error {}

function connection() {
  const redis = getRedisClient();
  if (!redis || !isRedisHealthy()) throw new JourneyUnavailableError('Redis unavailable');
  return redis;
}

async function run(multi) {
  const replies = await multi.exec();
  if (!replies) throw new JourneyUnavailableError('Redis transaction aborted');
  for (const [err] of replies) if (err) throw err;
  return replies.map(([, value]) => value);
}

export const isOpen = async (visit) => (await connection().exists(metaKey(visit))) === 1;
export const openCount = () => connection().zcard(OPEN_KEY);

export async function append(batch, { device }, now = Date.now()) {
  const { visit } = batch;
  const multi = connection().multi()
    .rpush(eventsKey(visit), ...batch.events.map((e) => JSON.stringify(e)))
    .ltrim(eventsKey(visit), 0, MAX_EVENTS_PER_VISIT - 1)
    .expire(eventsKey(visit), BUFFER_TTL_SECONDS)
    .hsetnx(metaKey(visit), 'device', device)
    .hset(metaKey(visit), 'seen', String(now));
  if (batch.source) multi.hsetnx(metaKey(visit), 'source', batch.source);
  if (batch.campaign) multi.hsetnx(metaKey(visit), 'campaign', batch.campaign);
  if (batch.visitor) multi.hset(metaKey(visit), 'visitor', batch.visitor);
  if (batch.returning) multi.hset(metaKey(visit), 'returning', '1');
  if (batch.signedIn) multi.hset(metaKey(visit), 'signedIn', '1');
  for (const order of new Set(batch.events.map((e) => e.o).filter(Boolean))) {
    multi.set(orderKey(order), visit, 'EX', BUFFER_TTL_SECONDS);
  }
  multi.expire(metaKey(visit), BUFFER_TTL_SECONDS)
    .zadd(OPEN_KEY, now + VISIT_IDLE_MS + CLOSE_GRACE_MS, visit)
    .zremrangebyrank(OPEN_KEY, 0, -(MAX_OPEN_VISITS + 1));
  await run(multi);
}

/** Remember whose visit it is. Only for a visit that is open and agreed to be remembered. */
export async function linkAccount(visit, userId) {
  const redis = connection();
  if (!(await redis.hexists(metaKey(visit), 'visitor'))) return false;
  await redis.hset(metaKey(visit), 'user', userId);
  return true;
}

/** Forget what identifies the visitor (they changed their mind). The anonymous visit stays. */
export const unlink = (visit) => connection().hdel(metaKey(visit), 'visitor', 'user', 'returning');

export const dueVisits = (limit, now = Date.now()) =>
  connection().zrangebyscore(OPEN_KEY, '-inf', now, 'LIMIT', 0, limit);

export async function read(visit) {
  const [lines, meta] = await run(connection().multi().lrange(eventsKey(visit), 0, -1).hgetall(metaKey(visit)));
  return { events: lines.map((line) => JSON.parse(line)), meta: meta ?? {} };
}

/** Which visit each order belongs to, in the order asked. */
export const ownersOf = (orders) => (orders.length ? connection().mget(...orders.map(orderKey)) : Promise.resolve([]));

export const lookAgainAt = (visit, at) => connection().zadd(OPEN_KEY, 'XX', at, visit);

/** Remove a saved visit, unless the visitor came back while it was being saved. */
const FORGET = `
if redis.call("hget", KEYS[2], "seen") ~= ARGV[1] then return 0 end
redis.call("zrem", KEYS[1], ARGV[2])
redis.call("del", KEYS[2], KEYS[3])
return 1`;
export const forget = (visit, seen) =>
  connection().eval(FORGET, 3, OPEN_KEY, metaKey(visit), eventsKey(visit), seen ?? '', visit);

/** The buffer expired but the marker did not. */
export const dropMarker = (visit) => connection().zrem(OPEN_KEY, visit);
