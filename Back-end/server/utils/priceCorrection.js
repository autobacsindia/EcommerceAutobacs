/**
 * Pure reads of Order.priceCorrections — no I/O, integer paise.
 *
 * Kept apart from the service so refundMathService (which must stay pure) can ask
 * "what has already been given back on this line" without importing anything that
 * touches the database.
 */
import { CORRECTION_COMMITTED_STATUSES, CORRECTION_STATUS, DELIVERY_FEE_REASON } from '../config/priceCorrection.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const wholePaise = (n) => Math.max(0, Math.floor(Number(n) || 0));

/** Money on this correction is committed back to the customer (approved or paid). */
export const isCommittedCorrection = (c) => CORRECTION_COMMITTED_STATUSES.includes(c?.status);

/** A correction of the order's DELIVERY FEES (no product line). */
export const isFeeCorrection = (c) => c?.reason === DELIVERY_FEE_REASON;

/** Σ of the committed delivery-fee corrections on the order, in paise. */
export const committedFeeCorrectionsPaise = (order) => (order?.priceCorrections || [])
  .filter((c) => isCommittedCorrection(c) && isFeeCorrection(c))
  .reduce((sum, c) => sum + wholePaise(c.amountPaise), 0);

/** The order's committed corrections. */
export const committedCorrections = (order) => (order?.priceCorrections || []).filter(isCommittedCorrection);

/** Σ of every committed correction on the order, in paise. */
export const committedCorrectionsPaise = (order) => committedCorrections(order)
  .reduce((sum, c) => sum + wholePaise(c.amountPaise), 0);

/** Σ of the corrections whose money has actually gone back (`paid`), in paise. */
export const paidCorrectionsPaise = (order) => (order?.priceCorrections || [])
  .filter((c) => c?.status === CORRECTION_STATUS.PAID)
  .reduce((sum, c) => sum + wholePaise(c.amountPaise), 0);

/**
 * How much of the committed corrections on ONE order line belongs to `quantity` of its
 * units, in paise.
 *
 * A correction is spread over the units that were live when it was raised (`units`,
 * snapshotted on the record), not over the ordered quantity: a line of 2 with one unit
 * already cancelled has its ₹800 correction on the ONE unit left, and returning that
 * unit must take the whole ₹800 off the refund.
 *
 * Rounded UP per correction. This figure is SUBTRACTED from a refund, and a refund is
 * never rounded up (refundMathService) — so the deduction never rounds down.
 *
 * @param {object} order
 * @param {string|object} itemId - Order.items[]._id
 * @param {number} quantity - units being refunded now
 * @returns {number} paise
 */
export function correctionSharePaise(order, itemId, quantity) {
  const wanted = idOf(itemId);
  const qty = Math.max(0, Number(quantity) || 0);
  if (!wanted || qty <= 0) return 0;
  let share = 0;
  for (const c of committedCorrections(order)) {
    if (idOf(c.lineId) !== wanted) continue;
    const amount = wholePaise(c.amountPaise);
    const units = Math.max(1, Math.floor(Number(c.units) || 1));
    share += qty >= units ? amount : Math.ceil((amount * qty) / units);
  }
  return share;
}

export default {
  isFeeCorrection, committedFeeCorrectionsPaise, isCommittedCorrection, committedCorrections, committedCorrectionsPaise, paidCorrectionsPaise, correctionSharePaise,
};
