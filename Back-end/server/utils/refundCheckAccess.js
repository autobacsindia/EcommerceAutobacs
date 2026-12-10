/**
 * Who may ask Razorpay what has really been refunded on an order ("Check Razorpay"),
 * and when the button is worth showing.
 *
 * The check only READS Razorpay and records what it finds, so it can never send money.
 * Owner decision 2026-12-08: Admin, Accounts and the Marketing head.
 */
import { STAFF_TEAMS } from '../config/staff.js';
import { ACCOUNTS_REFUND_LIMIT_RUPEES } from '../config/returnPolicy.js';

/** Refund states that have not finished: owed, sent-but-unconfirmed, or failed. */
export const OPEN_REFUND_STATUSES = Object.freeze(['pending', 'processing', 'failed']);

const activeStaff = (u) => u?.role === 'staff' && u.staff?.active === true;

export const mayCheckRazorpay = (u) => u?.role === 'admin'
  || (activeStaff(u) && u.staff.team === STAFF_TEAMS.ACCOUNTS)
  || (activeStaff(u) && u.staff.team === STAFF_TEAMS.MARKETING && u.staff.isHead === true);

/**
 * Who may set a refund's status BY HAND — "the money went back outside the website" or
 * "it did not go back after all". Owner decision 2026-12-08: Admin, Accounts and the
 * Marketing head. An Accounts member keeps the ₹25,000 limit that applies to sending a
 * refund (owner, 2026-12-05); above it the Accounts head, the Marketing head or an admin.
 */
export const maySetRefundStatus = (u, rupees = 0) => {
  if (u?.role === 'admin') return true;
  if (!activeStaff(u)) return false;
  if (u.staff.team === STAFF_TEAMS.MARKETING) return u.staff.isHead === true;
  if (u.staff.team !== STAFF_TEAMS.ACCOUNTS) return false;
  return u.staff.isHead === true || Number(rupees) <= ACCOUNTS_REFUND_LIMIT_RUPEES;
};

/** What a cancellation's refund is worth, in rupees. */
export const refundOwedRupees = (c) => Math.max(0, Number(c?.refund?.productValuePaise) || 0) / 100;

/** Panel flag: may this person record this cancellation's refund as paid by hand? */
export const canMarkRefunded = (u, order, c) => maySetRefundStatus(u, refundOwedRupees(c))
  && ['pending', 'failed'].includes(c?.refund?.status)
  && order?.paymentStatus === 'paid';

/**
 * Panel flag: may this person withdraw this cancellation's refund record? Only a record
 * Razorpay has not reported: one made by hand, or one stuck "being sent" with no
 * Razorpay refund id (the server asks Razorpay first, and frees it only if Razorpay has
 * nothing). A refund Razorpay reported is never overruled by a person.
 */
export const canMarkNotRefunded = (u, c) => maySetRefundStatus(u, refundOwedRupees(c))
  && ['completed', 'processing'].includes(c?.refund?.status)
  && !c.refund.razorpayRefundId;

/** Does this order carry a refund whose outcome Razorpay could still settle? */
export const hasOpenRefund = (order) => {
  const lines = order?.cancellations || [];
  if (lines.some((c) => OPEN_REFUND_STATUSES.includes(c?.refund?.status))) return true;
  return order?.status === 'cancelled' && order?.paymentStatus === 'paid'
    && OPEN_REFUND_STATUSES.includes(order?.refundDetails?.status);
};

export default { OPEN_REFUND_STATUSES, mayCheckRazorpay, maySetRefundStatus, hasOpenRefund };
