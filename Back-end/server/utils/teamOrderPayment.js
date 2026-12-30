import { STAFF_TEAMS } from '../config/staff.js';
import { payLaterDueFilter } from '../config/payLater.js';

/**
 * The "Payment" filter on Order processing / Delivered — one definition for the
 * list, its count and total, its pages and its export.
 *
 *   paid       "Customer already paid": the money arrived — paymentStatus `paid`, or
 *              `refunded` (paid, then sent back; Accounts still follows it). A
 *              ship-before-payment order moves here the moment it is paid.
 *   pay_later  "Pay later": let ship before payment and still owing its money
 *              (config/payLater.js payLaterDueFilter — the same orders as "Customers
 *              owe" on the Pay later page).
 *   all        both. No order is in two groups, so paid + pay later = all.
 *
 * An unpaid or part-paid order that is not let ship is in none of them: no team is
 * working on it yet, it is in the seller's own list.
 */
export const ORDER_PAYMENTS = Object.freeze(['all', 'paid', 'pay_later']);

/** Payment states that mean the customer's money arrived. */
const MONEY_ARRIVED = Object.freeze(['paid', 'refunded']);
export const paidOrdersFilter = () => ({ paymentStatus: { $in: [...MONEY_ARRIVED] } });
export const payLaterOrdersFilter = () => payLaterDueFilter();

const onTeam = (u, team) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === team;

/** The people the Pay later page is for: they chase the money, so they get the payment link and the reason. */
export const followsPayLater = (u) => u?.role === 'admin'
  || onTeam(u, STAFF_TEAMS.ACCOUNTS)
  || (onTeam(u, STAFF_TEAMS.SALES) && u.staff.isHead === true);

/**
 * Who sees unpaid pay-later orders on the order lists: those above, plus Procurement
 * and Operations (owner, 2026-12-30). They pack and deliver these orders, and a
 * delivered one was in none of their lists, not even to undo a wrong "delivered".
 */
export const maySeePayLater = (u) => followsPayLater(u)
  || onTeam(u, STAFF_TEAMS.PROCUREMENT)
  || onTeam(u, STAFF_TEAMS.OPERATIONS);

/**
 * A list row without what only the people above need: the customer's payment link,
 * and who let it ship unpaid and why. "Not paid" and the due date stay.
 */
export const withoutPayLaterDetails = (row) => (row.payLater?.due ? {
  ...row,
  paymentLinkUrl: null,
  paymentLinkExpiresAt: null,
  payLater: { ...row.payLater, approvedBy: '', reason: '', payUrl: null, payUrlExpiresAt: null, linkBlocked: null },
} : row);

/**
 * The group to show. Not asked for (an older screen or the mobile app, which label
 * every row "paid"), unknown, or not allowed → paid orders only, as before.
 */
export const paymentGroupFor = (actor, asked) =>
  (maySeePayLater(actor) && ORDER_PAYMENTS.includes(asked) ? asked : 'paid');
