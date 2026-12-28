/**
 * Changing an out-of-stock product on an order the customer already placed
 * (services/productChangeService.js; owner, 2026-12-28). One list of limits and words,
 * shared by the schema, the validators and the service.
 */

/** How the customer said yes. No change is recorded without one of these. */
export const AGREEMENT_CHANNELS = Object.freeze({
  call: 'Phone call',
  whatsapp: 'WhatsApp',
  email: 'Email',
});
export const AGREEMENT_CHANNEL_VALUES = Object.freeze(Object.keys(AGREEMENT_CHANNELS));

/** What happened to the difference between the old amount and the new product's price. */
export const SETTLEMENT = Object.freeze({
  NONE: 'none', // same amount
  EXTRA: 'extra', // the customer pays more: an extra charge, and nothing is bought until it is paid
  CORRECTION: 'correction', // money goes back: a price correction, approved and paid by Accounts
  ABSORBED: 'absorbed', // new product given at the old price, with a written reason
  REPRICED: 'repriced', // ship-before-payment order, not paid yet: the order total itself moved
});
export const SETTLEMENT_VALUES = Object.freeze(Object.values(SETTLEMENT));

/** The price-correction reason a cheaper product uses (config/priceCorrection.js). */
export const PRODUCT_CHANGE_REASON = 'product_changed';

export const MAX_CHANGES_PER_ORDER = 20; // the array on the order never grows past this
export const MAX_CHANGE_QUANTITY = 100;
export const MIN_REASON_CHARS = 5;
export const MAX_NOTE_CHARS = 500;
/** The customer's yes cannot be older than this (a typing guard on the date). */
export const AGREEMENT_MAX_AGE_DAYS = 60;
/** Less than ₹1 either way is not worth a payment or a refund. */
export const MIN_DIFFERENCE_PAISE = 100;
export const PROOF_FOLDER = 'product-changes'; // a PRIVATE prefix (services/storage/assetScope.js)
