/**
 * Extra charges on an already-paid order (models/OrderExtraCharge.js).
 * One list of limits, shared by the validators and the service.
 */
export const MAX_EXTRA_RUPEES = Number(process.env.MAX_EXTRA_CHARGE_RUPEES) || 5000000; // ₹50 lakh: a typo guard, not a business limit
export const MIN_EXTRA_RUPEES = 1;
export const MAX_LIVE_EXTRAS = 10; // per order, not counting rejected / cancelled ones
export const MIN_REASON_CHARS = 5;
export const MAX_REASON_CHARS = 500;
export const MAX_NOTE_CHARS = 500;
/** An order in one of these can no longer take money: a paid extra goes back to the customer. */
export const CLOSED_ORDER_STATUSES = Object.freeze(['cancelled', 'returned']);
/** An extra can be raised only on a paid order that is still alive. */
export const EXTRA_ELIGIBLE_ORDER_STATUSES = Object.freeze(['processing', 'shipped', 'delivered']);

/**
 * Money already received outside the website (services/extraReceivedService.js):
 * what it was for. Only PRODUCT money carries GST (included in the amount, owner's
 * 18%) and counts in the margin and Roav Points; delivery / packing / other charges
 * carry no GST and count in neither (owner, 2026-12-03). Every type adds to the
 * order's total and revenue.
 */
export const RECEIVED_PURPOSES = Object.freeze({
  // The product's price went up and the customer paid the difference: the product
  // line is shown at the new price (owner, 2026-12-04).
  product: { label: 'Price change', gstRate: 0.18, margin: true, points: true },
  delivery: { label: 'Delivery charge', gstRate: 0, margin: false, points: false },
  packing: { label: 'Packing charge', gstRate: 0, margin: false, points: false },
  other: { label: 'Other charge', gstRate: 0, margin: false, points: false },
});
export const RECEIVED_PURPOSE_VALUES = Object.freeze(Object.keys(RECEIVED_PURPOSES));
/** Older orders can be fixed too: the customer's payment date may be up to a year back. */
export const RECEIVED_MAX_AGE_DAYS = 365;
