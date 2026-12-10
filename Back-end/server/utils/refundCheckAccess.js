/**
 * Who may ask Razorpay what has really been refunded on an order ("Check Razorpay"),
 * and when the button is worth showing.
 *
 * The check only READS Razorpay and records what it finds, so it can never send money.
 * Owner decision 2026-12-08: Admin, Accounts and the Marketing head.
 */
import { STAFF_TEAMS } from '../config/staff.js';

/** Refund states that have not finished: owed, sent-but-unconfirmed, or failed. */
export const OPEN_REFUND_STATUSES = Object.freeze(['pending', 'processing', 'failed']);

const activeStaff = (u) => u?.role === 'staff' && u.staff?.active === true;

export const mayCheckRazorpay = (u) => u?.role === 'admin'
  || (activeStaff(u) && u.staff.team === STAFF_TEAMS.ACCOUNTS)
  || (activeStaff(u) && u.staff.team === STAFF_TEAMS.MARKETING && u.staff.isHead === true);

/** Does this order carry a refund whose outcome Razorpay could still settle? */
export const hasOpenRefund = (order) => {
  const lines = order?.cancellations || [];
  if (lines.some((c) => OPEN_REFUND_STATUSES.includes(c?.refund?.status))) return true;
  return order?.status === 'cancelled' && order?.paymentStatus === 'paid'
    && OPEN_REFUND_STATUSES.includes(order?.refundDetails?.status);
};

export default { OPEN_REFUND_STATUSES, mayCheckRazorpay, hasOpenRefund };
