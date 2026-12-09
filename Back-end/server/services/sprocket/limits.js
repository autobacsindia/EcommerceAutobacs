import * as Sentry from '@sentry/node';
import { getRedisClient } from '../redisClient.js';
import { BUDGET_ALERT_SHARE } from '../../config/sprocket.js';

/**
 * Sprocket's counters, all in Redis (CLAUDE.md: never one Mongo insert per
 * request): messages per person per IST day, estimated spend per month, and
 * usage totals per day. When Redis is unreachable the same counters run in
 * this process's memory, so the caps still hold (per instance) instead of
 * failing open — this is a cost guard.
 */

const DAY_SECONDS = 24 * 60 * 60;
const MICRO = 1_000_000; // spend is stored as integer micro-dollars (INCRBY is integer-safe)

/** 'YYYY-MM-DD' of the IST calendar day — the office's day, not UTC's. */
export function istDay(now = new Date()) {
  return new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
export const istMonth = (now = new Date()) => istDay(now).slice(0, 7);

// ── in-process fallback ─────────────────────────────────────────────────────
const memory = new Map(); // key → { value, expiresAt }
function memIncr(key, by, ttlSeconds) {
  const now = Date.now();
  const hit = memory.get(key);
  const live = hit && hit.expiresAt > now ? hit : { value: 0, expiresAt: now + ttlSeconds * 1000 };
  live.value += by;
  memory.set(key, live);
  if (memory.size > 5000) { // bounded: drop expired entries
    for (const [k, v] of memory) if (v.expiresAt <= now) memory.delete(k);
  }
  return live.value;
}
function memGet(key) {
  const hit = memory.get(key);
  return hit && hit.expiresAt > Date.now() ? hit.value : 0;
}
/** Tests only. */
export function _resetMemoryCounters() { memory.clear(); }

async function incr(key, by, ttlSeconds) {
  const redis = getRedisClient();
  if (redis) {
    try {
      const value = await redis.incrby(key, by);
      if (value === by) await redis.expire(key, ttlSeconds);
      return Number(value);
    } catch (err) {
      console.warn(`[Sprocket] counter in Redis failed, using memory: ${err.message}`);
    }
  }
  return memIncr(key, by, ttlSeconds);
}

async function read(key) {
  const redis = getRedisClient();
  if (redis) {
    try {
      return Number(await redis.get(key)) || 0;
    } catch (err) {
      console.warn(`[Sprocket] counter read in Redis failed, using memory: ${err.message}`);
    }
  }
  return memGet(key);
}

/*
  Every counter is namespaced by `config.budgetScope` (default 'sprocket'), so the
  customer WhatsApp assistant (config/whatsappAssistant.js, scope 'rexa') keeps its own
  message caps and its own monthly budget: neither can use up the other's.
*/
const scopeOf = (config) => config?.budgetScope || 'sprocket';
const capKey = (scope, userId, day) => `${scope}:msgs:${day}:${userId}`;
const spendKey = (scope, month) => `${scope}:spend:${month}`;
const usageKey = (scope, day, field) => `${scope}:usage:${day}:${field}`;
const alertKey = (scope, month) => `${scope}:budget-alert:${month}`;

/** The cap that applies to this person. */
export const dailyCapFor = (user, config) => (user?.role === 'admin' ? config.adminDailyMessages : config.dailyMessages);

/**
 * Counts one message against today's cap. Returns whether it may go ahead.
 * The count is taken BEFORE the API call, so a burst of parallel requests
 * cannot all slip under the cap.
 */
export async function takeDailyMessage(user, config, now = new Date()) {
  const cap = dailyCapFor(user, config);
  const used = await incr(capKey(scopeOf(config), String(user._id), istDay(now)), 1, DAY_SECONDS + 3600);
  return { allowed: used <= cap, used: Math.min(used, cap), cap, remaining: Math.max(0, cap - used) };
}

/** Today's count without taking one (for the page header). */
export async function dailyUsage(user, config, now = new Date()) {
  const cap = dailyCapFor(user, config);
  const used = Math.min(await read(capKey(scopeOf(config), String(user._id), istDay(now))), cap);
  return { used, cap, remaining: Math.max(0, cap - used) };
}

/** Estimated spend so far this month, in USD. */
export async function monthSpendUsd(now = new Date(), config = undefined) {
  return (await read(spendKey(scopeOf(config), istMonth(now)))) / MICRO;
}

/** Is the month's budget already used up? Checked before every API call. */
export async function budgetExhausted(config, now = new Date()) {
  return (await monthSpendUsd(now, config)) >= config.monthlyBudgetUsd;
}

/**
 * Adds one API response's estimated cost to the month and today's usage
 * totals, and raises ONE alert per month when spend passes the alert share.
 */
export async function recordUsage({ costUsd, usage = {}, kind = 'chat' }, config, now = new Date()) {
  const month = istMonth(now);
  const day = istDay(now);
  const scope = scopeOf(config);
  const micro = Math.max(0, Math.round(costUsd * MICRO));
  const total = (await incr(spendKey(scope, month), micro, 40 * DAY_SECONDS)) / MICRO;
  const ttl = 35 * DAY_SECONDS;
  await Promise.all([
    incr(usageKey(scope, day, `calls:${kind}`), 1, ttl),
    incr(usageKey(scope, day, 'input_tokens'), Number(usage.input_tokens) || 0, ttl),
    incr(usageKey(scope, day, 'output_tokens'), Number(usage.output_tokens) || 0, ttl),
    incr(usageKey(scope, day, 'cache_read_tokens'), Number(usage.cache_read_input_tokens) || 0, ttl),
    // Cache writes cost more than plain input: counted so a cold cache shows up in the numbers.
    incr(usageKey(scope, day, 'cache_write_tokens'), Number(usage.cache_creation_input_tokens) || 0, ttl),
  ]);
  if (total >= config.monthlyBudgetUsd * BUDGET_ALERT_SHARE) await alertOnce(month, total, config);
  return total;
}

async function alertOnce(month, total, config) {
  const redis = getRedisClient();
  const key = alertKey(scopeOf(config), month);
  let first = true;
  if (redis) {
    try {
      first = (await redis.set(key, '1', 'EX', 40 * DAY_SECONDS, 'NX')) === 'OK';
    } catch { first = memIncr(key, 1, 40 * DAY_SECONDS) === 1; }
  } else {
    first = memIncr(key, 1, 40 * DAY_SECONDS) === 1;
  }
  if (!first) return;
  const message = `${config.budgetLabel || 'Sprocket'} spend for ${month} is about $${total.toFixed(2)} of the $${config.monthlyBudgetUsd} budget`;
  console.error(`[Sprocket] ${message}`);
  Sentry.captureMessage(message, { level: 'warning', tags: { component: scopeOf(config), alert: 'budget' } });
}

/** Today's usage totals, for the admin. */
export async function usageToday(now = new Date()) {
  const day = istDay(now);
  const fields = ['calls:chat', 'calls:briefing', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'];
  const values = await Promise.all(fields.map((f) => read(usageKey('sprocket', day, f))));
  return Object.fromEntries(fields.map((f, i) => [f, values[i]]));
}
