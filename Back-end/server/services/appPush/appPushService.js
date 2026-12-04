/**
 * Customer app notifications (Expo push) — phones, sending, dead-phone clean-up.
 *
 * Who uses it:
 *   orderPush.js        one notification per order event (the push twin of the
 *                       order email / WhatsApp message)
 *   sendBackInStockPush one notification per claimed "Tell me when it's back"
 *
 * Idempotency is CLAIM-FIRST, exactly like WhatsApp (orderWhatsAppService): the
 * message key is inserted into AppPushSend before the send; the unique index makes
 * that insert the claim. A transient Expo failure deletes the claim and throws so
 * BullMQ retries; anything else keeps it. Trade-off: a worker that dies between
 * claim and send loses that one notification — chosen over a duplicate on every
 * lost response, and the email still went out.
 *
 * ── Dead phones ─────────────────────────────────────────────────────────────
 *   send    DeviceNotRegistered       → removed at once
 *   receipt DeviceNotRegistered       → removed by the receipt check (~15 min later)
 *   not re-registered for STALE_DAYS  → removed by the daily clean-up (cronService)
 * A removed phone that still has the app re-registers on its next launch.
 */

import appPushRepository from '../../repositories/appPushRepository.js';
import stockNotificationRequestRepository from '../../repositories/stockNotificationRequestRepository.js';
// Namespace import: a test that stubs the queue module with only some exports must still load this.
import * as queues from '../../queue/queues.js';
import AppError from '../../utils/AppError.js';
import { saveToInbox } from './appInboxService.js';
import { sendExpoPush, getExpoReceipts, EXPO_TOKEN_RE } from '../hr/notify/expoPush.js';

export const RECEIPTS_JOB = 'check-app-push-receipts';
export const RESTOCK_PUSH_JOB = 'send-back-in-stock-push';
/** Newest phones kept per customer; older ones are dropped on register. */
export const MAX_DEVICES_PER_USER = 10;
export const STALE_DAYS = 120;
/** Expo asks to wait ~15 minutes before reading receipts. */
export const RECEIPT_DELAY_MS = 15 * 60 * 1000;
const PLATFORMS = new Set(['ios', 'android']);

const fail = (message, status) => new AppError(message, status, { expose: true });
const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);

// ── Phones ──────────────────────────────────────────────────────────────────

/** Save this phone for the signed-in customer. Idempotent; called every launch. */
export async function registerDevice(user, { token, platform } = {}) {
  if (typeof token !== 'string' || !EXPO_TOKEN_RE.test(token)) throw fail('Invalid push token.', 400);
  await appPushRepository.upsertDevice(user._id, { token, platform: PLATFORMS.has(platform) ? platform : 'unknown' });
  // Bound the fan-out: keep only the newest phones.
  const extra = await appPushRepository.findOverflowIds(user._id, MAX_DEVICES_PER_USER);
  if (extra.length) await appPushRepository.removeByIds(extra);
  return { registered: true };
}

/** Sign-out on this phone: stop sending to it. Removing a phone you don't own is a no-op. */
export async function unregisterDevice(user, token) {
  if (typeof token !== 'string' || !token) throw fail('Missing push token.', 400);
  await appPushRepository.removeForUser(user._id, token);
  return { registered: false };
}

/** Daily clean-up. Never throws. */
export async function removeStaleDevices(now = Date.now()) {
  try {
    const res = await appPushRepository.removeNotSeenSince(new Date(now - STALE_DAYS * 24 * 60 * 60 * 1000));
    return { removed: res?.deletedCount ?? 0 };
  } catch (err) {
    console.error('[AppPush] stale clean-up failed:', err.message);
    return { removed: 0, error: err.message };
  }
}

// ── Sending ─────────────────────────────────────────────────────────────────

const DEAD = 'DeviceNotRegistered';

/** Shared Expo transport (services/hr/notify/expoPush.js) fills in sound/priority/channel. */
const toExpoMessage = (token, { title, body, data }) => ({
  to: token,
  title: String(title || 'Autobacs').slice(0, 120),
  body: String(body || '').slice(0, 240),
  data: data || {},
});

/**
 * Send one notification to every phone of one customer.
 * Per-phone results from the transport: { ok, id } | { ok:false, gone } | { ok:false, error }.
 * @returns {Promise<{status: 'sent'|'no-device'|'rejected', accepted: number, removed: number}>}
 * @throws ExpoTransportError when Expo could not be reached / answered 5xx or 429 (retry)
 */
export async function sendToUser(userId, message, deps = {}) {
  const devices = deps.devices || await appPushRepository.findForUser(userId, MAX_DEVICES_PER_USER);
  if (!devices.length) return { status: 'no-device', accepted: 0, removed: 0 };
  const send = deps.sendExpoPush || sendExpoPush;

  const tokens = devices.map((d) => d.token);
  const results = await send(tokens.map((t) => toExpoMessage(t, message)));

  const ok = [];
  const dead = [];
  results.forEach((r, i) => {
    if (r?.ok) ok.push({ id: r.id || null, token: tokens[i] });
    else if (r?.gone) dead.push(tokens[i]);
    else console.warn(`[AppPush] Expo refused one phone: ${r?.error || 'unknown'}`);
  });

  if (dead.length) await appPushRepository.removeByTokens(dead).catch((e) => console.error('[AppPush] remove dead failed:', e.message));
  if (ok.length) scheduleReceiptCheck(ok.filter((t) => t.id));
  return { status: ok.length ? 'sent' : 'rejected', accepted: ok.length, removed: dead.length };
}

/**
 * Claim `key`, then send. The one entry point for every customer notification.
 * @returns {Promise<{status: string}>} sent | skipped | no-device | rejected
 * @throws on a transient Expo failure, after giving the claim back
 */
export async function sendOnce(key, userId, message, deps = {}) {
  if (await appPushRepository.hasSent(key)) return { status: 'skipped' };
  // No phone, no claim: nothing was sent, so nothing to guard. The list read here
  // is the one sent to (one read per message, not two).
  const devices = await appPushRepository.findForUser(userId, MAX_DEVICES_PER_USER);
  if (!devices.length) return { status: 'no-device' };

  if (!(await appPushRepository.claimSend(key, userId))) return { status: 'skipped' };
  try {
    return await sendToUser(userId, message, { ...deps, devices });
  } catch (err) {
    // The transport throws only for a transient Expo failure (unreachable, 5xx, 429);
    // a refusal comes back per phone. Give the claim back so the BullMQ retry can send.
    await appPushRepository.releaseSend(key).catch((e) => console.error(`[AppPush] could not release ${key}: ${e.message}`));
    throw err;
  }
}

// ── Receipts ────────────────────────────────────────────────────────────────

function scheduleReceiptCheck(tickets) {
  if (!queueConfigured() || !tickets.length) return;
  try {
    queues.getNotificationsQueue()
      .add(RECEIPTS_JOB, { tickets }, {
        delay: RECEIPT_DELAY_MS,
        // Ticket ids are unique, so the first one names the batch.
        jobId: `app-push-receipts|${tickets[0].id}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
      })
      .catch((err) => console.error('[AppPush] receipt check enqueue failed:', err.message));
  } catch (err) {
    console.error('[AppPush] receipt check enqueue failed:', err.message);
  }
}

/**
 * Read Apple/Google's verdict for sent tickets; drop phones reported gone.
 * @param {{id: string, token: string}[]} tickets
 */
export async function checkReceipts(tickets, deps = {}) {
  const read = deps.getExpoReceipts || getExpoReceipts;
  const list = (tickets || []).filter((t) => t?.id && t?.token).slice(0, MAX_DEVICES_PER_USER * 10);
  if (!list.length) return { checked: 0, removed: 0 };
  const receipts = await read(list.map((t) => t.id));
  const dead = [];
  for (const t of list) {
    const r = receipts[t.id];
    if (!r || r.status === 'ok') continue;
    if (r.details?.error === DEAD) dead.push(t.token);
    else if (r.details?.error === 'InvalidCredentials') {
      // Our push setup is wrong (EAS credentials), not the phone — say so loudly, keep the phone.
      console.error('[AppPush] Expo says the push credentials are invalid — check the EAS project credentials');
    } else {
      console.warn(`[AppPush] receipt error: ${r.details?.error || r.message || 'unknown'}`);
    }
  }
  if (dead.length) await appPushRepository.removeByTokens(dead);
  return { checked: list.length, removed: dead.length };
}

// ── Back in stock ───────────────────────────────────────────────────────────

/**
 * The push twin of emailBackInStock, for one already-claimed request
 * (restockNotificationService.fanOutRestock). Key: restock:<requestId>.
 */
export async function sendBackInStockPush(requestId, deps = {}) {
  const request = await stockNotificationRequestRepository.findByIdWithRefs(requestId);
  if (!request) return { status: 'not-found' };
  if (request.status !== 'notified') return { status: request.status === 'cancelled' ? 'cancelled' : 'not-claimed' };
  const user = request.user && typeof request.user === 'object' ? request.user : null;
  const product = request.product && typeof request.product === 'object' ? request.product : null;
  if (!user?._id || !product?.slug) return { status: 'no-target' };

  let label = '';
  if (request.variantId) {
    const v = (product.variants || []).find((x) => String(x._id) === String(request.variantId));
    if (v?.label) label = ` (${v.label})`;
  }
  const key = `restock:${request._id}`;
  const message = {
    title: 'Back in stock 🎉',
    body: `${product.name}${label} is available again. Tap to grab it before it goes.`,
    data: { type: 'product', slug: product.slug, url: `/product/${product.slug}` },
  };
  await saveToInbox(key, user._id, message); // in-app list, even with no phone; idempotent
  return sendOnce(key, user._id, message, deps);
}

export default {
  registerDevice, unregisterDevice, removeStaleDevices, sendToUser, sendOnce, checkReceipts,
  sendBackInStockPush,
};
