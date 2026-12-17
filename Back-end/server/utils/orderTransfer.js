/**
 * Pure helpers for "Transfer to another order" (services/orderTransferService.js).
 * Everything is integer paise. Every reader of "what does this cancellation still owe"
 * and "how much of this order is paid by transfers" goes through here, so the refund
 * paths, the panels and the payment paths cannot disagree about moved money.
 */

const int = (n) => Math.max(0, Math.floor(Number(n) || 0));

/** Paise of this cancellation's value moved to other orders. */
export const transferredPaise = (c) => int(c?.refund?.transferredPaise);

/** What this cancellation is still worth as a refund: its value less what was moved. */
export const refundableValuePaise = (c) =>
  Math.max(0, int(c?.refund?.productValuePaise) - transferredPaise(c));

/** All paise moved OUT of this order (every cancellation, whatever its status). */
export const transferredOutPaise = (order) =>
  (order?.cancellations || []).reduce((n, c) => n + transferredPaise(c), 0);

const active = (list) => (list || []).filter((t) => t?.status === 'active');

/** Paise moved INTO this order from other orders and still standing — paid on it. */
export const transfersInPaise = (order) =>
  active(order?.transfersIn).reduce((n, t) => n + int(t.amountPaise), 0);

/** True while another order's money stands on this one. */
export const hasActiveTransfersIn = (order) => active(order?.transfersIn).length > 0;

/** Mongo filter fragment: no active incoming transfer (sweeps must skip such orders). */
export const noActiveTransferInFilter = () => ({ transfersIn: { $not: { $elemMatch: { status: 'active' } } } });

export default {
  transferredPaise, refundableValuePaise, transferredOutPaise, transfersInPaise,
  hasActiveTransfersIn, noActiveTransferInFilter,
};
