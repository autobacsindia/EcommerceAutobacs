/**
 * Customer progress updates between "order confirmed" and "shipped" — the ~5 quiet
 * days Herald's "Nothing Extra" notes (2026-11-23) want filled: "customers know where
 * their order is at every stage, without having to ask".
 *
 *   preparing       procurement made a stock decision that moves the item forward
 *                   (teamWorkflowService.setStock → in stock / our warehouse / ordered).
 *   packed          a parcel was built and is waiting for a courier
 *                   (shipmentService.createShipment with dispatch: false, no AWB).
 *   courier_booked  a packed parcel carries a courier + AWB, not yet picked up.
 *   still_on_it     ONE gentle note when a pre-dispatch step runs past N office days
 *                   with no news (config/customerProgress.js) — at most one per step,
 *                   never daily.
 *   on_the_road     a shipped parcel has gone quiet: at most 3 notes per parcel, 2 office
 *                   days apart, one email per order per day (utils/onTheRoad.js decides).
 *                   EMAIL ONLY: no WhatsApp template and no app push were agreed, so it
 *                   never goes through enqueueOrderProgress / enqueueOrderWhatsApp.
 *   ships_from      procurement confirmed (or corrected) the city the order leaves from
 *                   (shipsFromService.confirmShipsFrom); `stage` is that confirm's number.
 *                   Behind the ships-from switch, re-checked when the message is sent.
 *   no_extra_payment  just before delivery: shipping is paid, do not pay the delivery agent.
 *                   Once per order (utils/noExtraPayment.js decides when). Off until
 *                   CUSTOMER_NO_EXTRA_PAYMENT holds a start date. No app push was asked for.
 * "Shipped", "out for delivery" and "delivered" already have their own emails
 * (orderStatusEmailService) and are untouched.
 *
 * Every message:
 *   • is keyed like every order email (orderNotificationRules.notificationKey) and
 *     stamped in Order.notifiedStatuses, so a retry, a replayed hook or the sweep
 *     re-finding the same order sends it once;
 *   • is re-checked against the order at send time (stillRelevant): a cancelled or
 *     returned order, an item now shipped, a step already passed → nothing;
 *   • has a WhatsApp twin queued beside it (orderWhatsAppService), which stays silent
 *     until the channel AND that template are switched on.
 * No SMS on purpose: Indian DLT rules need every SMS template registered first.
 *
 * The sweep (runCustomerProgressSweep) is also the backstop for the inline hooks: a
 * stock decision made through another path (split supplier parts, a payment request)
 * or a tracking number added to a packed parcel later is still noticed within one run.
 */
import orderRepository from '../repositories/orderRepository.js';
import emailHandler from './emailHandler.js';
import { orderUpdatesEmailTo, emailUpdatesOptedOut } from '../utils/orderUpdatesEmail.js';
import { isInternalEmail } from '../utils/customerContact.js';
import { dueRoadUpdate, ON_THE_ROAD, WHOLE_ORDER } from '../utils/onTheRoad.js';
import { NO_EXTRA_PAYMENT, noExtraPaymentChannels, noExtraPaymentDue } from '../utils/noExtraPayment.js';
import { customerOwesUs } from './customerBalance.js';
import { istDay } from '../utils/parcelEta.js';
import { getNotificationsQueue } from '../queue/queues.js';
import { enqueueOrderWhatsApp } from './whatsapp/orderWhatsAppService.js';
import { notificationKey, stillRelevant, waitsForBalance, PROGRESS_EVENTS } from './orderNotificationRules.js';
import { customerJourney, reassuranceStage, createdTimeOf, STEP } from '../utils/customerJourney.js';
import { officeMinutesBetween, isOfficeTime } from './followUp/officeClock.js';
import { loadCustomerProgressConfig } from '../config/customerProgress.js';
import { SHIPS_FROM_EVENT } from '../utils/shipsFrom.js';
import { switchedOff } from './shipsFromSwitch.js';

export const PROGRESS_EMAIL_JOB = 'send-order-progress-email';

/** A "preparing" or "packed" message older than this is old news: the sweep will not send it late. */
const FRESH_MS = 24 * 60 * 60 * 1000;

/** Procurement's few minutes to correct a wrong city before anyone is messaged about it. */
export const SHIPS_FROM_DELAY_MS = 5 * 60 * 1000;

/**
 * Send one progress email, at most once.
 * @param {string} orderId
 * @param {'preparing'|'packed'|'courier_booked'|'still_on_it'|'ships_from'} kind
 * @param {{ shipmentId?: string|null, stage?: string|null }} [opts]
 * @returns {Promise<{status: 'sent'|'off'|'unsupported'|'not-found'|'skipped'|'stale'|'no-recipient'}>}
 * @throws when the provider refuses, so BullMQ retries (nothing is stamped)
 */
export async function emailOrderProgress(orderId, kind, { shipmentId = null, stage = null } = {}) {
  if (kind === ON_THE_ROAD) return emailOnTheRoad(orderId);
  if (kind === NO_EXTRA_PAYMENT) return emailNoExtraPayment(orderId);
  if (!loadCustomerProgressConfig().enabled) return { status: 'off' };
  if (!PROGRESS_EVENTS.has(kind)) return { status: 'unsupported' };
  if (await switchedOff(kind)) return { status: 'off' };

  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email isGuest' }]);
  if (!order) return { status: 'not-found' };

  const key = notificationKey(kind, shipmentId, stage);
  if (order.notifiedStatuses?.includes(key)) return { status: 'skipped' };

  const shipment = shipmentId
    ? (order.shipments || []).find((s) => String(s._id) === String(shipmentId))
    : null;
  if (shipmentId && !shipment) return { status: 'not-found' };
  if (!stillRelevant(order, kind, shipment, stage)) return { status: 'stale' };

  const user = order.user && typeof order.user === 'object' ? order.user : null;
  if (emailUpdatesOptedOut(order)) return { status: 'opted-out' }; // the customer chose WhatsApp only
  const to = orderUpdatesEmailTo(order, user);
  if (!to) return { status: 'no-recipient' };

  const result = await emailHandler.sendOrderProgress({ to, order, user, kind, shipment, stage, logKey: key });
  if (!result?.success) {
    throw new Error(`Progress email ${key} failed for order ${orderId}: ${result?.error || 'unknown error'}`);
  }
  await orderRepository.addNotifiedStatus(order._id, key);
  return { status: 'sent' };
}

/**
 * Send one order's "on the road" email, about every parcel owed one right now.
 *
 * The job carries no parcel or count: everything is decided from the order as it is NOW,
 * so a job queued before the parcel was delivered, delayed or cancelled sends nothing.
 * The claim is written BEFORE the send and given back only when the provider refuses, so
 * a retry, two sweeps or two workers send one email; a crash mid-send costs one note,
 * never a duplicate.
 *
 * @returns {Promise<{status: 'sent'|'off'|'closed'|'not-found'|'nothing'|'no-recipient'|'busy'|'not-sent'}>}
 * @throws on a retryable provider failure, so BullMQ retries
 */
export async function emailOnTheRoad(orderId, { now = new Date(), cfg = loadCustomerProgressConfig() } = {}) {
  if (!cfg.enabled || !cfg.roadEnabled) return { status: 'off' };
  // A job that waited in the queue past closing time: tomorrow's sweep queues it again.
  if (!isOfficeTime(now, cfg.office)) return { status: 'closed' };

  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email isGuest' }]);
  if (!order) return { status: 'not-found' };
  const due = dueRoadUpdate(order, now, cfg);
  if (!due) return { status: 'nothing' };

  const user = order.user && typeof order.user === 'object' ? order.user : null;
  const to = orderUpdatesEmailTo(order, user);
  if (!to || isInternalEmail(to)) return { status: 'no-recipient' };

  const claim = { ...due, at: now, seen: (order.roadUpdates || []).length };
  if (!await orderRepository.claimRoadUpdate(order._id, claim)) return { status: 'busy' };

  const shipments = due.entries.map(({ parcel }) => (parcel === WHOLE_ORDER
    ? order
    : order.shipments.find((s) => String(s._id) === parcel)));
  let result;
  try {
    result = await emailHandler.sendOrderProgress({
      to, order, user, kind: ON_THE_ROAD, shipments, now: now.getTime(), logKey: due.keys[0],
    });
  } catch (err) {
    await orderRepository.releaseRoadUpdate(order._id, claim);
    throw err;
  }
  if (result?.success) return { status: 'sent' };
  // Refused for good (a malformed address): keep the claim, or every sweep tries again.
  if (result?.retryable === false) return { status: 'not-sent' };
  await orderRepository.releaseRoadUpdate(order._id, claim);
  throw new Error(`On-the-road email failed for order ${orderId}: ${result?.error || 'unknown error'}`);
}

/**
 * Send one order's "please do not pay the delivery agent" email, at most once ever.
 * Decided again from the order as it is now, then claimed BEFORE the send, like
 * emailOnTheRoad: a retry, two sweeps or two workers send one email.
 *
 * @returns {Promise<{status: 'sent'|'off'|'not-found'|'skipped'|'stale'|'opted-out'|'no-recipient'|'not-sent'}>}
 * @throws on a retryable provider failure, so BullMQ retries
 */
export async function emailNoExtraPayment(orderId, { now = new Date(), cfg = loadCustomerProgressConfig() } = {}) {
  if (!cfg.enabled || !cfg.noExtraPaymentFrom) return { status: 'off' };
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email isGuest' }]);
  if (!order) return { status: 'not-found' };
  if (order.notifiedStatuses?.includes(NO_EXTRA_PAYMENT)) return { status: 'skipped' };
  if (!noExtraPaymentDue(order, now, cfg)) return { status: 'stale' };
  if (emailUpdatesOptedOut(order)) return { status: 'opted-out' };

  const user = order.user && typeof order.user === 'object' ? order.user : null;
  const to = orderUpdatesEmailTo(order, user);
  if (!to || isInternalEmail(to)) return { status: 'no-recipient' };
  const balanceDue = await customerOwesUs(order);

  if (!await orderRepository.claimNoExtraPayment(order._id, NO_EXTRA_PAYMENT, now)) return { status: 'skipped' };
  let result;
  try {
    result = await emailHandler.sendOrderProgress({ to, order, user, kind: NO_EXTRA_PAYMENT, balanceDue, logKey: NO_EXTRA_PAYMENT });
  } catch (err) {
    await orderRepository.releaseNoExtraPayment(order._id, NO_EXTRA_PAYMENT);
    throw err;
  }
  if (result?.success) return { status: 'sent' };
  if (result?.retryable === false) return { status: 'not-sent' }; // refused for good: keep the claim
  await orderRepository.releaseNoExtraPayment(order._id, NO_EXTRA_PAYMENT);
  throw new Error(`"Do not pay the delivery agent" email failed for order ${orderId}: ${result?.error || 'unknown error'}`);
}

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);

/**
 * Queue one progress message on both channels. Best-effort and never throws: a Redis
 * outage must not fail the staff click that triggered it (the sweep re-finds it).
 * Deterministic jobIds, so the inline hook and the sweep queue ONE job between them.
 *
 * @param {string|object} orderId
 * @param {'preparing'|'packed'|'courier_booked'|'still_on_it'|'ships_from'} kind
 * @param {{ shipmentId?: string|null, stage?: string|null, delayMs?: number }} [opts]
 */
export function enqueueOrderProgress(orderId, kind, { shipmentId = null, stage = null, delayMs = 0 } = {}) {
  if (!PROGRESS_EVENTS.has(kind) || !queueConfigured()) return null;
  if (!loadCustomerProgressConfig().enabled) return null;
  const id = String(orderId);
  const key = notificationKey(kind, shipmentId ? String(shipmentId) : null, stage);
  try {
    getNotificationsQueue()
      .add(
        PROGRESS_EMAIL_JOB,
        { orderId: id, kind, ...(shipmentId ? { shipmentId: String(shipmentId) } : {}), ...(stage ? { stage } : {}) },
        { jobId: `progress|${id}|${key.replace(/:/g, '|')}`, ...(delayMs > 0 ? { delay: delayMs } : {}) },
      )
      .catch((err) => console.error(`[Progress] Failed to enqueue ${key} for order ${id}:`, err.message));
  } catch (err) {
    console.error(`[Progress] Failed to enqueue ${key} for order ${id}:`, err.message);
  }
  enqueueOrderWhatsApp(id, kind, { shipmentId: shipmentId ? String(shipmentId) : null, occurrence: stage, delayMs });
  return key;
}

/**
 * Queue an order's "on the road" email. Email only, on purpose (see the file header).
 * One job per order per India day: every sweep of the day lands on the same job, and a
 * day on which the provider was down does not block the next one.
 */
export function enqueueOnTheRoad(orderId, { now = new Date() } = {}) {
  return enqueueDailyEmail(orderId, ON_THE_ROAD, now);
}

function enqueueDailyEmail(orderId, kind, now) {
  if (!queueConfigured()) return null;
  const id = String(orderId);
  const jobId = `progress|${id}|${kind}|${istDay(now.getTime())}`;
  try {
    getNotificationsQueue()
      .add(PROGRESS_EMAIL_JOB, { orderId: id, kind }, {
        jobId, attempts: 5, backoff: { type: 'exponential', delay: 60_000 },
      })
      .catch((err) => console.error(`[Progress] Failed to enqueue ${kind} for order ${id}:`, err.message));
  } catch (err) {
    console.error(`[Progress] Failed to enqueue ${kind} for order ${id}:`, err.message);
  }
  return jobId;
}

/**
 * Queue "please do not pay the delivery agent" on the given channels, each its own job: a
 * WhatsApp problem never touches the email. The WhatsApp side stays silent until its
 * template is named (config/whatsapp.js).
 */
export function enqueueNoExtraPayment(orderId, { now = new Date(), email = true, whatsapp = true } = {}) {
  if (!loadCustomerProgressConfig().noExtraPaymentFrom) return;
  if (email) enqueueDailyEmail(orderId, NO_EXTRA_PAYMENT, now);
  if (whatsapp) enqueueOrderWhatsApp(String(orderId), NO_EXTRA_PAYMENT);
}

/** Inline hook: a parcel is out for delivery, so do not wait for the next sweep. */
export function onOutForDelivery(orderId) {
  enqueueNoExtraPayment(orderId);
}

/** Inline hook: procurement moved an item forward. Delayed, so an item shipped at once skips it. */
export function onStockDecision(orderId, stock) {
  if (stock === 'out_of_stock') return null;
  return enqueueOrderProgress(orderId, 'preparing', { delayMs: loadCustomerProgressConfig().preparingDelayMs });
}

/** Inline hook: a confirm changed where the customer reads their order ships from. */
export function onShipsFromConfirmed(orderId, noticeRev) {
  return enqueueOrderProgress(orderId, SHIPS_FROM_EVENT, { stage: String(noticeRev), delayMs: SHIPS_FROM_DELAY_MS });
}

/** Inline hook: a parcel was built and left packed — "courier booked" when it already has an AWB. */
export function onParcelPacked(orderId, shipment) {
  if (!shipment || shipment.status !== 'packed') return null;
  const kind = String(shipment.trackingNumber || '').trim() ? 'courier_booked' : 'packed';
  return enqueueOrderProgress(orderId, kind, { shipmentId: String(shipment._id) });
}

/**
 * What one order is owed right now — pure, so the sweep's decisions are unit-testable
 * without a queue. Each entry is { kind, shipmentId?, stage? }.
 */
export function dueProgressMessages(order, now, cfg) {
  const journey = customerJourney(order);
  if (!journey || order.status !== 'processing' || waitsForBalance(order)) return [];
  const sent = new Set(order.notifiedStatuses || []);
  const t = now.getTime();
  const out = [];

  // preparing: reached, nothing in a parcel yet, recent, past the short delay.
  const preparing = journey.steps.find((s) => s.key === STEP.PREPARING);
  if (preparing?.done && preparing.at && journey.parcels.total === 0 && !sent.has('preparing')) {
    const age = t - preparing.at.getTime();
    if (age >= cfg.preparingDelayMs && age <= FRESH_MS) out.push({ kind: 'preparing' });
  }

  // packed / courier booked, per parcel still waiting for pickup.
  for (const s of order.shipments || []) {
    if (s?.status !== 'packed') continue;
    const id = String(s._id);
    const age = t - (createdTimeOf(s) ?? t);
    const booked = !!String(s.trackingNumber || '').trim();
    if (booked && !sent.has(notificationKey('courier_booked', id)) && age <= cfg.reassureMaxAgeMs) {
      out.push({ kind: 'courier_booked', shipmentId: id });
    } else if (!booked && !sent.has(notificationKey('packed', id)) && age <= FRESH_MS) {
      out.push({ kind: 'packed', shipmentId: id });
    }
  }

  // ships from: a confirm whose message was lost (the queue was down). Whether it is still
  // true is decided when it is sent, from the whole order.
  const confirm = order.workflow?.shipsFrom;
  if (confirm?.noticeRev && confirm.noticeAt && !sent.has(notificationKey(SHIPS_FROM_EVENT, null, confirm.noticeRev))) {
    const age = t - new Date(confirm.noticeAt).getTime();
    if (age >= SHIPS_FROM_DELAY_MS && age <= FRESH_MS) out.push({ kind: SHIPS_FROM_EVENT, stage: String(confirm.noticeRev) });
  }

  // still on it: one per step, after N office days on that step with no news.
  const stage = reassuranceStage(journey);
  if (stage && journey.stepStartedAt && !sent.has(notificationKey('still_on_it', null, stage))) {
    const since = journey.stepStartedAt;
    const fresh = t - since.getTime() <= cfg.reassureMaxAgeMs;
    if (fresh && officeMinutesBetween(since, now, cfg.office) >= cfg.reassureAfterMin) {
      out.push({ kind: 'still_on_it', stage });
    }
  }
  return out;
}

/**
 * The sweep: walk processing orders placed within the scan window (newest first,
 * keyset-paged, bounded) and queue whatever each is owed. Run in office time only
 * (cronService), under a distributed lock; the per-message key makes a double run
 * harmless anyway.
 *
 * A second pass reads the fully shipped orders for "on the road"; a part-shipped order is
 * still processing, so the first pass covers its parcels.
 *
 * @returns {Promise<{ scanned: number, queued: number }>}
 */
export async function runCustomerProgressSweep({
  now = new Date(), cfg = loadCustomerProgressConfig(), enqueue = enqueueOrderProgress, enqueueRoad = enqueueOnTheRoad,
  enqueueNoPay = enqueueNoExtraPayment,
} = {}) {
  if (!cfg.enabled) return { scanned: 0, queued: 0 };
  let queued = 0;
  const checkRoad = (order) => {
    // "Please do not pay the delivery agent" first: never both on one day.
    if (noExtraPaymentDue(order, now, cfg)) {
      const { email, whatsapp } = noExtraPaymentChannels(order);
      if (email || whatsapp) {
        enqueueNoPay(order._id, { now, email, whatsapp });
        queued += 1;
        return;
      }
    }
    if (!dueRoadUpdate(order, now, cfg)) return;
    enqueueRoad(order._id, { now });
    queued += 1;
  };

  const since = new Date(now.getTime() - cfg.scanWindowMs);
  let scanned = await eachPage(cfg, (page) => orderRepository.findProgressCandidatesPage({ since, ...page }), (order) => {
    for (const m of dueProgressMessages(order, now, cfg)) {
      enqueue(order._id, m.kind, { shipmentId: m.shipmentId || null, stage: m.stage || null });
      queued += 1;
    }
    checkRoad(order);
  });

  // Each check applies its own age limit; the read covers the wider of the two.
  const shippedSince = [
    ...(cfg.roadEnabled ? [now.getTime() - cfg.roadMaxAgeMs] : []),
    ...(cfg.noExtraPaymentFrom ? [Math.max(cfg.noExtraPaymentFrom.getTime(), now.getTime() - cfg.noExtraPaymentMaxAgeMs)] : []),
  ];
  if (shippedSince.length) {
    const window = {
      since: new Date(now.getTime() - cfg.roadScanWindowMs),
      shippedSince: new Date(Math.min(...shippedSince)),
    };
    scanned += await eachPage(cfg, (page) => orderRepository.findRoadCandidatesPage({ ...window, ...page }), checkRoad);
  }
  if (queued) console.log(`[Progress] Sweep queued ${queued} customer update(s) across ${scanned} order(s)`);
  return { scanned, queued };
}

/** Walk a (createdAt, _id) keyset query newest first, at most cfg.maxOrders orders. */
async function eachPage(cfg, fetchPage, visit) {
  let after = null;
  let scanned = 0;
  while (scanned < cfg.maxOrders) {
    const page = await fetchPage({ after, limit: cfg.pageSize });
    page.forEach(visit);
    scanned += page.length;
    if (page.length < cfg.pageSize) break;
    const last = page[page.length - 1];
    after = { createdAt: last.createdAt, id: last._id };
  }
  return scanned;
}

export default {
  emailOrderProgress, emailOnTheRoad, emailNoExtraPayment, enqueueNoExtraPayment, onOutForDelivery, enqueueOrderProgress, enqueueOnTheRoad, onStockDecision, onParcelPacked, onShipsFromConfirmed,
  dueProgressMessages, runCustomerProgressSweep, PROGRESS_EMAIL_JOB,
};
