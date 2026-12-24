/**
 * "Please do not pay the delivery agent" — WHEN a customer should hear, just before their
 * parcel arrives, that shipping is already paid. Pure functions: the sweep asks this to
 * queue, and each channel's worker asks AGAIN on the order it has just loaded.
 *
 * ONE message per ORDER, before its first parcel (the wording covers every parcel).
 * For a parcel in transit, whichever comes first:
 *   • the team (or the courier's tracking) says it is out for delivery → at once;
 *   • a delivery date is entered → from the last working day before it;
 *   • no date → from the day after dispatch. Many couriers (DTDC, VRL) report nothing, so
 *     early is right: a message after the parcel is no use.
 * The sweep runs in office time only, so "the day after" is the next working day.
 *
 * Never: a parcel shipped before the switch-on date, a cancelled / returned / refunded /
 * delivered order, a parcel the courier gave up on, or an order placed while our own
 * emails still told some customers to pay the courier.
 *
 * Money the customer still owes US is a separate question (services/orderProgressService.js
 * customerOwesUs): it changes the email's wording and stops the WhatsApp message.
 */
import { istMidnight, istDayKey, isWorkday } from '../services/followUp/officeClock.js';
import { orderStopped, promisedDay, travelling } from './onTheRoad.js';
import { addDays, istDay } from './parcelEta.js';
import { PARCEL_STEP } from './parcelSteps.js';

/** The event name, and the once-only key in Order.notifiedStatuses / whatsappNotified. */
export const NO_EXTRA_PAYMENT = 'no_extra_payment';

/** Emails for orders placed before this day could say "pay the courier on delivery" (PR 1059). */
export const PAY_COURIER_WORDING_ENDED = new Date('2026-12-12T00:00:00+05:30');

/** The last working day before `day` ('YYYY-MM-DD', India). */
export function workingDayBefore(day, office) {
  let mid = istMidnight(new Date(`${addDays(day, -1)}T12:00:00+05:30`).getTime());
  for (let i = 0; i < 30 && !isWorkday(mid, office); i += 1) mid -= 24 * 60 * 60 * 1000;
  return istDayKey(mid);
}

const outForDelivery = ({ src }) => (src.trackingSteps || []).some((s) => s?.status === PARCEL_STEP.OUT_FOR_DELIVERY)
  || (src.trackingEvents || []).some((e) => e?.status === PARCEL_STEP.OUT_FOR_DELIVERY)
  || src.courierSync?.lastStatus === 'out_for_delivery';

/**
 * Is the message right for this order now? Says nothing about whether it was already sent.
 * @param {object} order - lean order or document
 * @param {Date} now
 * @param {object} cfg - loadCustomerProgressConfig()
 */
export function noExtraPaymentDue(order, now, cfg) {
  const from = cfg.noExtraPaymentFrom;
  if (!cfg.enabled || !from || orderStopped(order)) return false;
  if (!(new Date(order.createdAt) >= PAY_COURIER_WORDING_ENDED)) return false;
  const t = now.getTime();
  const today = istDay(t);
  return travelling(order).some((parcel) => {
    const { shippedAt, src } = parcel;
    if (shippedAt == null || shippedAt < from.getTime() || t - shippedAt > cfg.noExtraPaymentMaxAgeMs) return false;
    if (src.courierSync?.lastStatus === 'failed') return false;
    if (outForDelivery(parcel)) return true;
    const day = promisedDay(src);
    return day ? today >= workingDayBefore(day, cfg.office) : today > istDay(shippedAt);
  });
}

/**
 * Which channels still have to be queued. WhatsApp goes together with the email; on its
 * own only when the customer turned order emails off (so naming the template later does
 * not message everyone who has already had the email).
 */
export function noExtraPaymentChannels(order) {
  const wantsEmail = order.emailUpdatesOptIn !== false;
  const email = wantsEmail && !(order.notifiedStatuses || []).includes(NO_EXTRA_PAYMENT);
  const whatsapp = order.whatsappOptIn === true && !(order.whatsappNotified || []).includes(NO_EXTRA_PAYMENT)
    && (email || !wantsEmail);
  return { email, whatsapp };
}
