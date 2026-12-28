/**
 * Price corrections: money sent back on a LIVE order because the customer was charged
 * too much for one product (a missed offer, a wrong price) — see Order.priceCorrections.
 * One list of limits and words, shared by the schema, the validators and the service.
 */
import { RECEIVED_PURPOSES } from './extraCharges.js';
import { OFFLINE_METHODS, OFFLINE_METHOD_LABELS } from './offlineRefund.js';

/** Why the money goes back. The label is what staff and the customer read. */
export const CORRECTION_REASONS = Object.freeze({
  missed_offer: 'Offer not applied',
  price_mistake: 'Wrong price charged',
  goodwill: 'Goodwill',
  other: 'Other',
  // Written only by a product change (services/productChangeService.js): the new product costs less.
  product_changed: 'Product changed to a cheaper one',
  // Not a product: money sent back from the order's DELIVERY FEES (no product line).
  delivery_fee: 'Delivery fee refunded',
});
/** The one reason that is about the delivery fees, not a product line. */
export const DELIVERY_FEE_REASON = 'delivery_fee';
/** Reasons a person may choose for a product line (not the delivery fee, not the one a product change writes). */
export const LINE_CORRECTION_REASONS = Object.freeze(
  Object.keys(CORRECTION_REASONS).filter((r) => r !== DELIVERY_FEE_REASON && r !== 'product_changed'),
);
export const CORRECTION_REASON_VALUES = Object.freeze(Object.keys(CORRECTION_REASONS));

export const CORRECTION_STATUS = Object.freeze({
  AWAITING_APPROVAL: 'awaiting_approval',
  APPROVED: 'approved', // money is owed to the customer; not sent yet
  PAID: 'paid', // money went back; the reference is on the record
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
});
export const CORRECTION_STATUS_VALUES = Object.freeze(Object.values(CORRECTION_STATUS));

/**
 * MONEY: the states that have committed the customer's money back (or are about to).
 * Everything that asks "how much of this order / line is still refundable" counts
 * exactly these — refundMathService reads this list, so a state added later fails closed.
 */
export const CORRECTION_COMMITTED_STATUSES = Object.freeze([CORRECTION_STATUS.APPROVED, CORRECTION_STATUS.PAID]);
/** Still in play: counts towards the per-order limit and blocks a duplicate. */
export const CORRECTION_OPEN_STATUSES = Object.freeze([
  CORRECTION_STATUS.AWAITING_APPROVAL, CORRECTION_STATUS.APPROVED, CORRECTION_STATUS.PAID,
]);

/** A correction can be raised only on a paid order that is still alive. */
export const CORRECTION_ELIGIBLE_ORDER_STATUSES = Object.freeze(['confirmed', 'processing', 'shipped', 'delivered']);

export const MAX_CORRECTIONS_PER_ORDER = 10; // every state counted: the array never grows past this
export const MIN_CORRECTION_NOTE_CHARS = 5;
export const MAX_CORRECTION_NOTE_CHARS = 500;
export const MAX_CORRECTION_REFERENCE_CHARS = 120;
export const MAX_CREDIT_NOTE_CHARS = 60;
export const CLIENT_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/** GST is inside a product's price; a correction gives the same share of it back. */
export const CORRECTION_GST_RATE = RECEIVED_PURPOSES.product.gstRate;

/**
 * How a correction's money went back. The offline methods every refund shares, plus a
 * refund made by hand in the Razorpay DASHBOARD: its reference is the Razorpay refund
 * id (rfnd_…), which "Check Razorpay" then knows as this order's own (refundReconcile).
 */
export const CORRECTION_PAYOUT_RAZORPAY = 'razorpay';
export const CORRECTION_PAYOUT_METHODS = Object.freeze([...OFFLINE_METHODS, CORRECTION_PAYOUT_RAZORPAY]);
export const RAZORPAY_REFUND_ID_PATTERN = /^rfnd_[A-Za-z0-9]{6,40}$/;
export const correctionPayoutLabel = (method) => (method === CORRECTION_PAYOUT_RAZORPAY
  ? 'Razorpay refund'
  : OFFLINE_METHOD_LABELS[method] || 'an offline payout');
/** GST on delivery fees (a fraction, like CORRECTION_GST_RATE) when the order's fee snapshot carries no rate. */
export const DELIVERY_FEE_GST_RATE = 0.18;
