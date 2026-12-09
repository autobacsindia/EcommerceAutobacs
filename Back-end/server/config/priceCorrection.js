/**
 * Price corrections: money sent back on a LIVE order because the customer was charged
 * too much for one product (a missed offer, a wrong price) — see Order.priceCorrections.
 * One list of limits and words, shared by the schema, the validators and the service.
 */
import { RECEIVED_PURPOSES } from './extraCharges.js';

/** Why the money goes back. The label is what staff and the customer read. */
export const CORRECTION_REASONS = Object.freeze({
  missed_offer: 'Offer not applied',
  price_mistake: 'Wrong price charged',
  goodwill: 'Goodwill',
  other: 'Other',
});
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
