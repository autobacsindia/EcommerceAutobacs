/**
 * "ZeptoMail is out of credit" — make it loud, once an hour.
 *
 * When the ZeptoMail account runs out of credit, EVERY email fails: login links,
 * password resets, sign-up verification, order updates, review requests. On
 * 2026-12-10 that went unnoticed for ~9 hours because each failure was only a log
 * line, and the ops alert path (OPS_NOTIFICATION_EMAILS) is itself email — it
 * cannot announce that email is down.
 *
 * So this alert goes through channels that do NOT depend on ZeptoMail:
 *   - Sentry, as one fatal-level issue with a fixed fingerprint (Sentry's own
 *     alert rules notify the owner; it groups into one issue, not one per send);
 *   - one `[OpsAlert]` log line, easy to search for in Railway.
 *
 * Rate limit: one alert per ALERT_TTL_SECONDS across all instances (Redis
 * SET NX EX), with a per-process fallback when Redis is down. It never throws:
 * an alert must not turn a failed send into a crash.
 */
import * as Sentry from '@sentry/node';
import { getRedisClient, isRedisHealthy } from '../redisClient.js';

/** ZeptoMail's code for "Resource Limit Exhausted: Credit exhausted". */
export const CREDIT_EXHAUSTED_CODE = 'TM_5001';
export const ALERT_KEY = 'ops:alert:zeptomail-credit-exhausted';
export const ALERT_TTL_SECONDS = 60 * 60;

/** True when a ZeptoMail error means the account has no sending credit left. */
export function isCreditExhausted(error) {
  if (!error) return false;
  if (error.code === CREDIT_EXHAUSTED_CODE) return true;
  return /credit exhausted/i.test(String(error.message || ''));
}

let memoryUntil = 0;

/** Test hook: forget the per-process rate-limit memory. */
export function resetCreditAlertMemory() {
  memoryUntil = 0;
}

/** true the first time in the window, false after that (shared across instances when Redis is up). */
async function claimAlert(now, redis) {
  if (redis) {
    try {
      return (await redis.set(ALERT_KEY, String(now), 'NX', 'EX', ALERT_TTL_SECONDS)) === 'OK';
    } catch { /* fall back to this process's memory */ }
  }
  if (memoryUntil > now) return false;
  memoryUntil = now + ALERT_TTL_SECONDS * 1000;
  return true;
}

/**
 * Raise the alert if it has not been raised in the last hour.
 * @returns {Promise<boolean>} true when this call raised it.
 */
export async function raiseCreditExhaustedAlert({ error, now = Date.now(), deps = {} } = {}) {
  try {
    const redis = deps.redis !== undefined
      ? deps.redis
      : (isRedisHealthy() ? getRedisClient() : null);
    if (!(await claimAlert(now, redis))) return false;

    const message = 'ZeptoMail credit exhausted: every email (login links, password resets, '
      + 'order updates) is failing. Top up credit in the ZeptoMail dashboard.';
    const log = deps.log || console.error;
    log(`[OpsAlert] ${message} (provider said: ${error?.message || 'n/a'})`);

    const sentry = deps.sentry || Sentry;
    if (deps.sentry || process.env.SENTRY_DSN) {
      sentry.withScope((scope) => {
        scope.setLevel('fatal');
        scope.setFingerprint(['zeptomail-credit-exhausted']);
        scope.setTag('ops_alert', 'zeptomail_credit_exhausted');
        scope.setContext('provider_error', { code: error?.code ?? null, statusCode: error?.statusCode ?? null });
        sentry.captureMessage(message);
      });
    }
    return true;
  } catch {
    return false;
  }
}

/*
 * "Are emails failing right now?" — the state behind the staff-panel banner.
 *
 * Set on every credit-exhausted send, cleared by the next successful send. It
 * lives in Redis so every instance agrees, and it expires on its own after
 * STATE_TTL_SECONDS: if nothing at all is sent for two days the banner goes
 * away rather than claiming an outage nobody has seen recently. ZeptoMail has
 * no credit-balance API (checked 2026-12-11), so "the last send failed with
 * TM_5001" is the only signal we have.
 */
export const STATE_KEY = 'ops:state:zeptomail-credit-exhausted';
export const STATE_TTL_SECONDS = 48 * 60 * 60;

let memoryState = null; // { since, last } when Redis is down

function resolveRedis(deps) {
  if (deps.redis !== undefined) return deps.redis;
  return isRedisHealthy() ? getRedisClient() : null;
}

/** Record a credit-exhausted failure. Never throws. */
export async function markCreditExhausted({ now = Date.now(), deps = {} } = {}) {
  const since = memoryState?.since ?? now;
  memoryState = { since, last: now };
  try {
    const redis = resolveRedis(deps);
    if (!redis) return;
    const prev = await redis.get(STATE_KEY);
    let first = now;
    try { first = JSON.parse(prev)?.since ?? now; } catch { /* corrupt → restart */ }
    await redis.set(STATE_KEY, JSON.stringify({ since: first, last: now }), 'EX', STATE_TTL_SECONDS);
  } catch { /* best effort */ }
}

/** A send succeeded: credit is back. Never throws. */
export async function clearCreditExhausted({ deps = {} } = {}) {
  const hadMemory = memoryState !== null;
  memoryState = null;
  try {
    const redis = resolveRedis(deps);
    if (redis) await redis.del(STATE_KEY);
  } catch { /* best effort */ }
  return hadMemory;
}

/**
 * Current state for the banner.
 * @returns {Promise<{ creditExhausted: boolean, since: string|null, lastFailureAt: string|null }>}
 */
export async function getEmailCreditStatus({ now = Date.now(), deps = {} } = {}) {
  let state = null;
  try {
    const redis = resolveRedis(deps);
    if (redis) {
      const raw = await redis.get(STATE_KEY);
      state = raw ? JSON.parse(raw) : null;
    } else {
      state = memoryState;
    }
  } catch {
    state = memoryState;
  }
  if (!state || !(state.last > now - STATE_TTL_SECONDS * 1000)) {
    return { creditExhausted: false, since: null, lastFailureAt: null };
  }
  return {
    creditExhausted: true,
    since: new Date(state.since).toISOString(),
    lastFailureAt: new Date(state.last).toISOString(),
  };
}

/** Test hook. */
export function resetCreditStateMemory() {
  memoryState = null;
}

export default {
  isCreditExhausted,
  raiseCreditExhaustedAlert,
  markCreditExhausted,
  clearCreditExhausted,
  getEmailCreditStatus,
  CREDIT_EXHAUSTED_CODE,
};
