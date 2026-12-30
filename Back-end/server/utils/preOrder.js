/** Pre-order bookings (Order.preOrder): pure helpers, no I/O. */
import AppError from './AppError.js';
import { PRE_ORDER, VEHICLE_LIMITS } from '../config/preOrder.js';
import { fromPaise, toPaise } from './money.js';
import { transfersInPaise } from './orderTransfer.js';
import { storefrontOrigin } from './storefrontUrl.js';

const fail = (message) => { throw new AppError(message, 400, { expose: true }); };

/** The token and the balance, in rupees. The two always add up to the price exactly. */
export function splitPrice(price) {
  const total = toPaise(price);
  const token = Math.round((total * PRE_ORDER.TOKEN_PERCENT) / 100);
  return { price: fromPaise(total), token: fromPaise(token), balance: fromPaise(total - token) };
}

/** The Booking ID on the Pre-Order Confirmation: derived from the order, so unique like it. */
export const bookingIdFor = (orderId) => `PB-${String(orderId).slice(-8).toUpperCase()}`;

export const isPreOrder = (order) => !!order?.preOrder?.bookingId;
/** The verified token payment has confirmed this booking. */
export const isConfirmedPreOrder = (order) => isPreOrder(order) && !!order.preOrder.confirmedAt;

/**
 * A confirmed booking holds the customer's token, and the ordinary cancel paths only
 * know how to refund an order paid in full: they would close it and record no refund.
 */
export const PRE_ORDER_CANCEL_MESSAGE =
  'This is a confirmed pre-order, so it cannot be cancelled from here. Please contact us with the Booking ID.';

/** Clause 6.1: may the customer still cancel for a full refund? */
export const inCancelWindow = (order, now = new Date()) => isConfirmedPreOrder(order)
  && new Date(now).getTime() < new Date(order.preOrder.cancelUntil).getTime();

const lateCancelUntil = (p) => new Date(new Date(p.outerDate).getTime() + PRE_ORDER.LATE_CANCEL_DAYS * PRE_ORDER.DAY_MS);

/**
 * Clauses 9.3 to 9.6: not dispatched by the outer date, so for 15 days the customer may
 * cancel for a refund of everything paid. The clock stands still while WE wait for the
 * balance (9.5), but asking for it after the date has passed does not take the right away.
 */
export function lateCancelOpen(order, now = new Date()) {
  if (!isConfirmedPreOrder(order) || order.status !== 'processing' || order.shipments?.length) return false;
  if (!['pending', 'paid'].includes(order.paymentStatus)) return false;
  const p = order.preOrder;
  const at = new Date(now);
  if (at < new Date(p.outerDate) || at >= lateCancelUntil(p)) return false;
  return !p.readyAt || order.paymentStatus === 'paid' || new Date(p.readyAt) >= new Date(p.outerDate);
}

/** Why this customer may cancel for a full refund now, or null. */
export const customerCancelReason = (order, now = new Date()) => {
  if (order.status !== 'processing') return null;
  if (inCancelWindow(order, now)) return 'two_hours';
  return lateCancelOpen(order, now) ? 'outer_date' : null;
};

/** Clause 9.5: the days we waited for the balance do not count towards the outer date. */
export function balanceReceived(preOrder, at) {
  preOrder.balancePaidAt = at;
  if (preOrder.readyAt && preOrder.outerDate > preOrder.readyAt) {
    preOrder.outerDate = new Date(preOrder.outerDate.getTime() + Math.max(0, at - preOrder.readyAt));
  }
}

/** due → processing → completed, told as one word for the whole booking. Null when nothing goes back. */
export function refundState(preOrder) {
  const states = (preOrder?.refunds || []).map((r) => r.status);
  if (!states.length) return null;
  return ['failed', 'due', 'processing'].find((s) => states.includes(s)) || 'completed';
}
export const refundTotal = (preOrder) => fromPaise((preOrder?.refunds || []).reduce((n, r) => n + toPaise(r.amount), 0));

/**
 * Where a booking stands, for every screen and every rule about what may be done next.
 * `overdue` only says the 7 days have passed: what happens then is a staff decision.
 */
export function preOrderStage(order, now = new Date()) {
  if (!isPreOrder(order)) return null;
  if (order.status === 'cancelled') return 'closed';
  if (!order.preOrder.confirmedAt) return 'unpaid';
  if (order.paymentStatus !== 'pending') return 'paid';
  if (inCancelWindow(order, now)) return 'can_cancel';
  if (!order.preOrder.readyAt) return 'waiting_stock';
  return new Date(order.preOrder.balanceDueAt) > new Date(now) ? 'balance_due' : 'overdue';
}

/** What is still owed, from the server's own numbers: total (freight in it) minus paid parts. */
export const balanceOf = (order) => fromPaise(toPaise(order.totalAmount)
  - (order.paymentParts || []).filter((p) => p.status === 'paid').reduce((n, p) => n + toPaise(p.amount), 0)
  - transfersInPaise(order));

/** When the teams' clock starts: a pre-order's only after the customer can no longer cancel it free. */
export const teamClockStart = (order) => new Date(Math.max(
  new Date(order.workflow.enteredAt).getTime(),
  isConfirmedPreOrder(order) ? new Date(order.preOrder.cancelUntil).getTime() : 0,
));

/**
 * Clause 9.3: an expected date more than 120 days away is itself the refund date. Decided
 * when the customer books and saved on the booking, so it is the promise they were shown
 * even if they pay days later, and nothing staff do later may move it.
 */
export const refundByExpected = (expectedBy, bookedAt) =>
  new Date(expectedBy).getTime() > new Date(bookedAt).getTime() + PRE_ORDER.OUTER_DAYS * PRE_ORDER.DAY_MS;
export const isLongDated = (p) => p?.refundByExpected === true;
/** When we now expect the item. `expectedBy` itself is the date shown at booking and never changes. */
export const expectedNow = (p) => p?.newExpectedBy || p?.expectedBy || null;

/** What a confirmed booking gets, from the moment the token is verified. */
export function confirmationDates(now, booking = null) {
  const at = new Date(now).getTime();
  return {
    confirmedAt: new Date(at),
    cancelUntil: new Date(at + PRE_ORDER.CANCEL_WINDOW_MS),
    outerDate: isLongDated(booking) ? new Date(booking.expectedBy) : new Date(at + PRE_ORDER.OUTER_DAYS * PRE_ORDER.DAY_MS),
  };
}

const text = (v) => String(typeof v === 'string' || typeof v === 'number' ? v : '').replace(/\s+/g, ' ').trim();

/**
 * Clause 7.1: make, model, variant, year and any modification, as declared.
 * "None" is a fine answer for modifications, but it has to be given.
 */
export function cleanVehicle(input, now = new Date()) {
  const v = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const [field, label] of [['make', 'make'], ['model', 'model'], ['variant', 'variant']]) {
    out[field] = text(v[field]);
    if (!out[field]) fail(`Enter your vehicle's ${label}.`);
    if (out[field].length > VEHICLE_LIMITS.text) fail(`The vehicle ${label} is too long (max ${VEHICLE_LIMITS.text} characters).`);
  }
  const year = Number(text(v.year));
  if (!Number.isInteger(year) || year < VEHICLE_LIMITS.minYear || year > new Date(now).getFullYear() + 1) {
    fail('Enter the year your vehicle was made, e.g. 2022.');
  }
  out.year = year;
  out.modifications = text(v.modifications);
  if (!out.modifications) fail('Tell us about any changes made to your vehicle, or write "None".');
  if (out.modifications.length > VEHICLE_LIMITS.modifications) fail(`Keep the modifications under ${VEHICLE_LIMITS.modifications} characters.`);
  return out;
}

export const vehicleLabel = (v) => (v ? `${v.make} ${v.model} ${v.variant}, ${v.year}` : '');

/** The booking as the teams see it on a list or an order. Null when it is not one. */
export function staffPreOrder(order, now = new Date()) {
  if (!isConfirmedPreOrder(order)) return null;
  const p = order.preOrder;
  return {
    bookingId: p.bookingId,
    vehicle: vehicleLabel(p.vehicle),
    modifications: p.vehicle.modifications,
    doNotBuyUntil: inCancelWindow(order, now) ? p.cancelUntil : null,
    balancePaid: order.paymentStatus !== 'pending',
    dispatchBy: p.outerDate || null,
  };
}

/** The booking as its customer may see it. Staff names and notes never go out. */
export function customerPreOrder(order, now = new Date()) {
  if (!isPreOrder(order)) return undefined;
  const p = order.preOrder;
  const waiting = (order.paymentParts || []).find((x) => x.status === 'pending' && new Date(x.expiresAt) > now);
  return {
    bookingId: p.bookingId,
    termsVersion: p.termsVersion,
    vehicle: p.vehicle,
    price: p.lockedPrice,
    token: p.token,
    balance: p.confirmedAt ? balanceOf(order) : fromPaise(toPaise(p.lockedPrice) - toPaise(p.token)),
    stage: preOrderStage(order, now),
    freight: p.freight ?? null,
    balanceDueAt: p.balanceDueAt || null,
    confirmedAt: p.confirmedAt || null,
    cancelUntil: p.cancelUntil || null,
    canCancel: !!customerCancelReason(order, now),
    lateCancelUntil: lateCancelOpen(order, now) ? lateCancelUntil(p) : null,
    // A failed attempt is ours to fix: to the customer the refund is still being made.
    refund: refundState(p) && { amount: refundTotal(p), done: refundState(p) === 'completed' },
    expectedBy: expectedNow(p),
    outerDate: p.outerDate || null,
    payUrl: waiting?.linkUrl || null,
    payAmount: waiting?.amount || null,
  };
}

/** Where the customer opens this booking. On-order customers often have no login. */
export function bookingUrl(order) {
  const origin = storefrontOrigin();
  return origin ? `${origin}${order.preOrder?.page || `/orders/${order._id}`}` : null;
}
