/**
 * "On the road" — WHEN a customer whose parcel has gone quiet after dispatch should
 * hear from us, and which parcels that message is about. Pure functions: the sweep
 * asks this to queue, and the worker asks it AGAIN on the order it has just loaded, so
 * anything that changed in between (delivered, cancelled, late, already told) sends
 * nothing.
 *
 *   • the clock starts at the last message the customer got about that parcel: the
 *     dispatch, a "delivery details changed" email, or our previous note;
 *   • after `roadAfterMin` OFFICE minutes with no news a note is due, at most
 *     `roadMaxPerParcel` per parcel;
 *   • a parcel found already a whole interval overdue for its first note (the backlog on
 *     the day this went live, or after a long outage) gets ONE note and no more;
 *   • a parcel stops for good once it is out for delivery, had a missed delivery, or the
 *     customer was told it is late — and says nothing once its date has passed or the
 *     delay flow (utils/parcelDelay.js) has something to say: that is its message;
 *   • one order gets at most one note per India day, covering every parcel due then, so
 *     two boxes never mean two near-identical emails.
 *
 * What was sent is read off `Order.roadUpdates` ({ parcel, n, at, last }).
 */
import { officeMinutesBetween } from '../services/followUp/officeClock.js';
import { delayDecision } from './parcelDelay.js';
import { istDay } from './parcelEta.js';
import { PARCEL_STEP, TRACKING_EVENT_STATUS } from './parcelSteps.js';

export const ON_THE_ROAD = 'on_the_road';
/** `parcel` value for an order shipped before parcels existed (no shipments rows). */
export const WHOLE_ORDER = 'order';

/** A part-shipped order is still `processing`. */
const LIVE_STATUSES = new Set(['processing', 'shipped']);
const REFUND_UNDER_WAY = new Set(['pending', 'processing', 'completed']);
const RETURN_CLOSED = new Set(['rejected', 'cancelled']);

/** Courier steps the customer already has a message for (or that end the journey). */
const STOP_STEPS = new Set([PARCEL_STEP.OUT_FOR_DELIVERY, PARCEL_STEP.DELIVERY_FAILED]);
const STOP_EVENTS = new Set([...STOP_STEPS].map((s) => TRACKING_EVENT_STATUS[s]).concat('delivered'));
const STOP_COURIER = new Set(['out_for_delivery', 'delivered', 'failed']);

const time = (v) => {
  const t = v ? new Date(v).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
};

/** The once-only key of one note, stored in Order.notifiedStatuses with every other email's. */
export const roadKey = (parcel, n) => `${ON_THE_ROAD}:${parcel}:${n}`;

/** The delivery day the team has entered ('YYYY-MM-DD', India), or null. */
export function promisedDay(src) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(src?.eta?.day || ''))) return src.eta.day;
  const t = time(src?.estimatedDelivery);
  return t == null ? null : istDay(t);
}

/** The order itself is over, or its money is going back. */
export function orderStopped(order) {
  if (!order || !LIVE_STATUSES.has(order.status)) return true;
  if (order.paymentStatus === 'refunded' || order.paymentStatus === 'cancelled') return true;
  const refund = order.refundDetails;
  if (refund?.refundType !== 'partial' && REFUND_UNDER_WAY.has(refund?.status)) return true;
  const ret = order.returnRequest;
  return !!(ret?.requestedAt && ret.status && !RETURN_CLOSED.has(ret.status));
}

/** Everything on the road: { id, src, shippedAt }. The order itself when it has no parcels. */
export function travelling(order) {
  const parcels = order.shipments || [];
  if (parcels.length) {
    return parcels
      .filter((s) => s?.status === 'shipped')
      .map((s) => ({ id: String(s._id), src: s, shippedAt: time(s.shippedAt) }));
  }
  if (order.status !== 'shipped') return [];
  return [{ id: WHOLE_ORDER, src: order, shippedAt: time(order.fulfillmentMetrics?.shippedAt) }];
}

/** Has something already been said, or gone wrong, that makes a cheerful note wrong? */
function parcelStopped({ id, src }, today) {
  if ((src.trackingSteps || []).some((s) => STOP_STEPS.has(s?.status))) return true;
  if (STOP_COURIER.has(src.courierSync?.lastStatus)) return true;
  if (id === WHOLE_ORDER && (src.trackingEvents || []).some((e) => STOP_EVENTS.has(e?.status))) return true;
  if (src.delayNotice?.key) return true;
  const day = promisedDay(src);
  if (day && day < today) return true;
  return id !== WHOLE_ORDER && delayDecision(src, today) !== null;
}

/**
 * The note this order is owed right now, or null.
 * @param {object} order - lean order or document
 * @param {Date} now
 * @param {object} cfg - loadCustomerProgressConfig()
 * @returns {null | { entries: Array<{ parcel: string, n: number, last: boolean }>, keys: string[] }}
 */
export function dueRoadUpdate(order, now, cfg) {
  if (!cfg.enabled || !cfg.roadEnabled || orderStopped(order)) return null;
  if (order.emailUpdatesOptIn === false) return null;
  const t = now.getTime();
  const today = istDay(t);
  const log = order.roadUpdates || [];
  if (log.some((e) => time(e.at) != null && istDay(time(e.at)) === today)) return null;
  // "Please do not pay the delivery agent" (utils/noExtraPayment.js) is news about the
  // whole order: never both on one day, and the quiet clock starts again from it.
  const doorNotice = time(order.noExtraPaymentAt);
  if (doorNotice != null && istDay(doorNotice) === today) return null;

  const entries = [];
  for (const parcel of travelling(order)) {
    if (parcel.shippedAt == null || t - parcel.shippedAt > cfg.roadMaxAgeMs) continue;
    const mine = log.filter((e) => e.parcel === parcel.id);
    if (mine.length >= cfg.roadMaxPerParcel || mine.some((e) => e.last)) continue;
    if (parcelStopped(parcel, today)) continue;

    const since = Math.max(parcel.shippedAt, time(parcel.src.deliveryNotice?.sentAt) ?? 0, doorNotice ?? 0, ...mine.map((e) => time(e.at) ?? 0));
    const quiet = officeMinutesBetween(since, now, cfg.office);
    if (quiet < cfg.roadAfterMin) continue;
    const n = mine.length + 1;
    const backlog = n === 1 && quiet >= 2 * cfg.roadAfterMin;
    entries.push({ parcel: parcel.id, n, last: backlog });
  }
  return entries.length ? { entries, keys: entries.map((e) => roadKey(e.parcel, e.n)) } : null;
}

export default { dueRoadUpdate, promisedDay, roadKey, ON_THE_ROAD, WHOLE_ORDER };
