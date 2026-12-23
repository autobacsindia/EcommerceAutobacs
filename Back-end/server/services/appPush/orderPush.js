/**
 * Order updates as app notifications — the push twin of the order email and the
 * WhatsApp message.
 *
 * Every customer order event that has an email has a WhatsApp enqueue beside it
 * (orderWhatsAppService.enqueueOrderWhatsApp is called at each of those places).
 * That function calls enqueueOrderPush FIRST, before any WhatsApp check, so the
 * push covers exactly the same events with the same keys — without touching a
 * single money-path call site, and without changing what email or WhatsApp send.
 *
 * Sent only when ALL of these hold, checked by the worker at send time:
 *   • the order belongs to a signed-in (non-guest) customer;
 *   • that customer has the app with notifications allowed (an AppPushDevice row);
 *   • the message is still true (stillRelevant — the rule email and WhatsApp use);
 *   • it has not been sent before (AppPushSend key order:<id>:<notificationKey>).
 *
 * Own job, own retries: a push failure never delays or re-sends the email or the
 * WhatsApp message, and the reverse.
 */

import orderRepository from '../../repositories/orderRepository.js';
import * as queues from '../../queue/queues.js';
import { notificationKey, stillRelevant, paymentFailedEmailDelayMs } from '../orderNotificationRules.js';
import { STILL_ON_IT_LINES } from '../../utils/orderProgressEmail.js';
import { parseDelayKey, delayDayLabel, DELAY_KIND } from '../../utils/parcelDelay.js';
import { SHIPS_FROM_EVENT, shipsFromNotice } from '../../utils/shipsFrom.js';
import { switchedOff } from '../shipsFromSwitch.js';
import { sendOnce } from './appPushService.js';
import { saveToInbox } from './appInboxService.js';

export const ORDER_PUSH_JOB = 'send-order-push';

const ref = (order) => `AB-${String(order._id).slice(-8).toUpperCase()}`;
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** delayed: `stage` is the delay key; null (no push) for anything else. */
function delayedCopy(r, key) {
  const d = parseDelayKey(key);
  if (!d) return undefined;
  const when = d.kind === DELAY_KIND.NEW_DATE
    ? `It's now expected by ${delayDayLabel(d.day)}.`
    : "We'll update you with a new date soon.";
  return ['Your delivery is running late', `Sorry — ${r} is taking longer than expected. ${when}`];
}

/** ships_from: `stage` is the confirm's number; no push once it is no longer true. */
function shipsFromCopy(r, notice) {
  if (!notice) return undefined;
  return [notice.isUpdate ? 'Your order now ships from a new place' : 'Where your order ships from', `${r} ${notice.sentence}.`];
}

/** The title + body for one event, or null for an event we don't notify. */
export function buildOrderPushMessage(order, status, { shipment = null, amount = null, stage = null } = {}) {
  const r = ref(order);
  const src = shipment || order;
  const courier = src.carrier?.name || 'our courier partner';
  const refund = Number(amount) > 0 ? Number(amount) : Number(order.refundDetails?.amount) || Number(order.totalAmount) || 0;
  const copy = {
    confirmed: ['Order confirmed ✅', `We've got your order ${r} for ${inr(order.totalAmount)}. We'll tell you when it ships.`],
    preparing: ['We\'re preparing your order', `${r} is being prepared for dispatch.`],
    packed: ['Your order is packed 📦', `${r} is packed and waiting for the courier.`],
    courier_booked: ['Courier booked', `${r} will be picked up by ${courier} soon.`],
    shipped: ['Your order has shipped 🚚', `${r} is on its way with ${courier}. Tap to track it.`],
    out_for_delivery: ['Out for delivery today', `${r} is out for delivery. Keep your phone close.`],
    delivery_failed: ['We missed you', `The courier couldn't deliver ${r}. Tap to see what happens next.`],
    delivered: ['Delivered 🎉', `${r} has been delivered. Enjoy, and tell us how it went.`],
    cancelled: ['Order cancelled', `${r} has been cancelled. Tap for the details.`],
    payment_failed: ['Payment didn\'t go through', `Your payment for ${r} failed. Tap to try again.`],
    refund_initiated: ['Refund started', `Your refund of ${inr(refund)} for ${r} is on its way.`],
    refunded: ['Refund done', `${inr(refund)} for ${r} has been refunded to you.`],
    still_on_it: ['Still on it', `${r}: ${STILL_ON_IT_LINES[stage] || 'our team is working on it'}.`],
    delayed: delayedCopy(r, stage),
    [SHIPS_FROM_EVENT]: status === SHIPS_FROM_EVENT ? shipsFromCopy(r, shipsFromNotice(order, stage)) : undefined,
  }[status];
  if (!copy) return null;
  const id = String(order._id);
  return { title: copy[0], body: copy[1], data: { type: 'order', orderId: id, url: `/order/${id}` } };
}

/**
 * Send the notification for one order event, at most once.
 * @returns {Promise<{status: string}>}
 *   sent | skipped | no-device | no-account | not-found | stale | unsupported | rejected
 * @throws on a transient Expo failure (claim given back first), so BullMQ retries
 */
export async function sendOrderPush(orderId, status, opts = {}, deps = {}) {
  const { shipmentId = null, occurrence = null, amount = null } = opts;
  if (await switchedOff(status)) return { status: 'off' };
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'isGuest' }]);
  if (!order) return { status: 'not-found' };

  const user = order.user && typeof order.user === 'object' ? order.user : null;
  if (!user?._id || user.isGuest) return { status: 'no-account' };

  const shipment = shipmentId ? (order.shipments || []).find((s) => String(s._id) === String(shipmentId)) : null;
  if (shipmentId && !shipment) return { status: 'not-found' };
  if (!stillRelevant(order, status, shipment, occurrence)) return { status: 'stale' };

  const message = buildOrderPushMessage(order, status, { shipment, amount, stage: occurrence });
  if (!message) return { status: 'unsupported' };

  const key = `order:${order._id}:${notificationKey(status, shipmentId, occurrence)}`;
  // The in-app list gets the update whether or not a phone can be reached
  // (no phone, push off, push not set up). Idempotent on the same key; never throws.
  await saveToInbox(key, user._id, message);
  return sendOnce(key, user._id, message, deps);
}

/** Events with a push message (the order events of WHATSAPP_EVENTS). */
export const ORDER_PUSH_EVENTS = new Set([
  'confirmed', 'preparing', 'packed', 'courier_booked', 'shipped', 'out_for_delivery', 'delivery_failed',
  'delivered', 'cancelled', 'payment_failed', 'refund_initiated', 'refunded', 'still_on_it', 'delayed', SHIPS_FROM_EVENT,
]);

/**
 * Queue the push for an order event. Best-effort, never throws: a Redis outage
 * must not fail the staff click or Razorpay webhook that triggered it. The
 * deterministic jobId collapses a double-fired hook onto one job; AppPushSend
 * is the durable guard after it.
 */
export function enqueueOrderPush(orderId, status, opts = {}) {
  if (!ORDER_PUSH_EVENTS.has(status)) return null;
  if (!process.env.REDIS_URL && !process.env.QUEUE_REDIS_URL) return null;
  const { shipmentId = null, occurrence = null, amount = null } = opts;
  const id = String(orderId);
  // BullMQ refuses ':' in a custom job id.
  const jobId = `push|${id}|${notificationKey(status, shipmentId, occurrence).replace(/:/g, '|')}`;
  // Same wait as the email: most failed payments are retried and paid within minutes.
  const delay = opts.delayMs ?? (status === 'payment_failed' ? paymentFailedEmailDelayMs() : 0);
  try {
    return queues.getNotificationsQueue()
      .add(
        ORDER_PUSH_JOB,
        {
          orderId: id, status,
          ...(shipmentId ? { shipmentId: String(shipmentId) } : {}),
          ...(occurrence != null ? { occurrence } : {}),
          ...(amount != null ? { amount } : {}),
        },
        { jobId, ...(delay > 0 ? { delay } : {}), attempts: 5, backoff: { type: 'exponential', delay: 30_000 } },
      )
      .catch((err) => console.error(`[AppPush] Failed to enqueue ${status} for order ${id}:`, err.message));
  } catch (err) {
    console.error(`[AppPush] Failed to enqueue ${status} for order ${id}:`, err.message);
    return null;
  }
}

export default { sendOrderPush, enqueueOrderPush, buildOrderPushMessage, ORDER_PUSH_JOB };
