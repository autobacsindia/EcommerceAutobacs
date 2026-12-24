/**
 * The record of every EMAIL sent to a customer — the email half of NotificationLog
 * (WhatsApp writes its half in services/whatsapp/orderWhatsAppService.js).
 *
 * Written from the one place every email passes: emailHandler.sendEmail. A caller
 * that is mailing a customer passes `track` (built with emailTrack below); staff
 * alerts, team chat, supplier and careers mail pass nothing and are not recorded.
 *
 * Rules this file keeps:
 *   • Recording never breaks or delays a send: it never throws, gives up after
 *     RECORD_TIMEOUT_MS, and does nothing at all when the database is not connected.
 *   • One row per message. A message with a `key` (every order email has one — the
 *     same once-only key the sender already uses) is ONE row however often its queue
 *     job retries: failed → sent updates the row. A row that says sent stays sent.
 *   • No message body, link, code or attachment is stored — the subject only.
 */

import mongoose from 'mongoose';
import { randomUUID } from 'crypto';
import notificationLogRepository from '../repositories/notificationLogRepository.js';
import { toE164India } from '../utils/identity.js';

const RECORD_TIMEOUT_MS = 3000;

/** The order reference customers see in every email and message. */
export const orderRefOf = (orderId) => `AB-${String(orderId).slice(-8).toUpperCase()}`;

/** Order status email (orderStatusEmailService) → NotificationLog.event. */
export const ORDER_STATUS_EVENT = Object.freeze({
  confirmed: 'order_confirmed',
  shipped: 'order_shipped',
  out_for_delivery: 'order_out_for_delivery',
  delivery_failed: 'order_delivery_failed',
  delivered: 'order_delivered',
  cancelled: 'order_cancelled',
  payment_failed: 'payment_failed',
  refund_initiated: 'refund_started',
  refunded: 'refund_processed',
});

/** Progress email (orderProgressService) → NotificationLog.event. */
export const PROGRESS_EVENT = Object.freeze({
  preparing: 'order_preparing',
  packed: 'order_packed',
  courier_booked: 'order_courier_booked',
  still_on_it: 'order_still_on_it',
  on_the_road: 'order_on_the_road',
  ships_from: 'order_ships_from',
  no_extra_payment: 'order_no_extra_payment',
});

/** Return email (returnCustomerEmailService) → NotificationLog.event. */
export const RETURN_EVENT = Object.freeze({
  submitted: 'return_requested',
  approved: 'return_approved',
  courier_booked: 'return_pickup_booked',
  rejected: 'return_rejected',
  received: 'return_received',
  pickup_failed: 'return_cancelled',
  refunded: 'return_refunded',
});

const clip = (v, max) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : undefined;
};

/** A phone as stored on the row: +91… when it is an Indian mobile, else as typed. */
export const phoneForLog = (phone) => toE164India(phone) || clip(phone, 20);

/**
 * Who a message is for, read off what the caller already has in hand (no lookups).
 * @param {{order?: object|null, user?: object|null, name?: string, phone?: string}} from
 */
export function customerSnapshot({ order = null, user = null, name = '', phone = '' } = {}) {
  const u = user && typeof user === 'object' ? user : (order?.user && typeof order.user === 'object' && order.user._id ? order.user : null);
  const orderId = order?._id || null;
  const userId = u?._id || (order?.user && mongoose.isValidObjectId(order.user) ? order.user : null);
  return {
    ...(orderId ? { orderId, orderRef: orderRefOf(orderId) } : {}),
    ...(userId ? { userId } : {}),
    customerName: clip(name || order?.shippingAddress?.fullName || u?.name, 120),
    customerEmail: clip(u?.email || order?.guestEmail, 254)?.toLowerCase(),
    customerPhone: phoneForLog(phone || order?.shippingAddress?.phone || u?.phone),
  };
}

/**
 * The `track` a customer email carries into emailHandler.sendEmail.
 * @param {string} event - a NotificationLog.event
 * @param {object} [who] - customerSnapshot's argument, plus:
 * @param {string} [who.key] - the sender's once-only key for this message. With it,
 *   a retried job updates one row; without it every send is its own row.
 */
export function emailTrack(event, { key = '', ...who } = {}) {
  return { event, key: key ? String(key) : '', ...customerSnapshot(who) };
}

/** The row id: stable for a keyed message, random for a one-off. */
const idFor = (track) => {
  if (!track.key) return `em:${randomUUID()}`;
  const owner = track.orderId || track.userId || 'x';
  return `em:${owner}:${track.event}:${track.key}`.slice(0, 200);
};

/** emailHandler's result → { status, errorMessage }. */
export function outcomeOf(result) {
  if (result?.success) return { status: 'success', errorMessage: null };
  // The handler decided not to send (an internal address, the careers mailbox).
  if (result?.skipped) return { status: 'skipped', errorMessage: clip(result.error, 500) || 'Not sent on purpose' };
  // Email is switched off or has no credentials on this server: nothing was attempted.
  if (result?.fallbackToConsole) return { status: 'skipped', errorMessage: 'Email sending is switched off on this server' };
  return { status: 'failed', errorMessage: clip(result?.error, 500) || 'unknown error' };
}

const withTimeout = (promise, ms) => {
  let timer;
  const stop = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), ms); });
  return Promise.race([promise, stop]).finally(() => clearTimeout(timer));
};

/**
 * Write (or update) the row for one email. Never throws.
 * @param {object|null|undefined} track - from emailTrack(); absent → nothing is recorded
 * @param {{to: string, subject?: string, result: object}} sent
 * @returns {Promise<'recorded'|'kept'|'off'|'failed'|'timeout'>}
 */
export async function recordEmail(track, { to, subject = '', result }) {
  if (!track?.event) return 'off';
  // Not connected (a unit test, a script, a database blip): do not queue a write that
  // would hold the caller for Mongoose's buffer timeout.
  if (mongoose.connection.readyState !== 1) return 'off';
  try {
    const { status, errorMessage } = outcomeOf(result);
    const { event, key, ...who } = track;
    const fields = {
      ...Object.fromEntries(Object.entries(who).filter(([, v]) => v !== undefined && v !== null && v !== '')),
      type: 'email',
      event,
      recipient: clip(to, 254)?.toLowerCase() || '(none)',
      status,
      provider: result?.provider === 'zeptomail' ? 'zeptomail' : 'mock',
      errorMessage,
      ...(result?.messageId ? { providerId: String(result.messageId).slice(0, 200) } : {}),
      'metadata.subject': clip(subject, 200) || '',
      ...(key ? { 'metadata.key': key.slice(0, 200) } : {}),
      ...(Number.isFinite(result?.statusCode) ? { 'metadata.httpStatusCode': result.statusCode } : {}),
    };
    const done = await withTimeout(notificationLogRepository.recordAttempt(idFor(track), fields), RECORD_TIMEOUT_MS);
    if (done === 'timeout') {
      console.error(`[MessageLog] Timed out recording ${event} email`);
      return 'timeout';
    }
    return done ? 'recorded' : 'kept';
  } catch (err) {
    console.error(`[MessageLog] Could not record ${track.event} email: ${err?.message}`);
    return 'failed';
  }
}

export default { recordEmail, emailTrack, customerSnapshot, orderRefOf, outcomeOf };
