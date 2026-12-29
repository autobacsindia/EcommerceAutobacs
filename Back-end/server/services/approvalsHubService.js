/**
 * The Approvals tab: every approval waiting on ME, in one place (owner, 2026-12-12).
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * Approvals were spread over a dozen pages (payments, discounts, bank transfers,
 * extra charges, price corrections, returns, Google reviews, leave …). The admin and
 * the Marketing head had to remember where each one lives. This answers one question
 * — "what may I approve right now, and how long has it been waiting?" — with one
 * count per kind, so the page can show a section per kind with a count.
 *
 * ── What it is NOT ──────────────────────────────────────────────────────────
 * Not a second set of rules and not a second way to decide. Every section's `may`
 * is the owning service's own rule (imported where it is exported), and every
 * Approve / Reject still goes through that service's endpoint, which checks again
 * (maker-checker, compare-and-set). A section the viewer may not decide is simply
 * absent — this never widens who sees what.
 *
 * ── Cost ────────────────────────────────────────────────────────────────────
 * Each count is ONE capped countDocuments on the filter the queue's own list uses
 * (every one served by an existing index), plus one findOne for the oldest row
 * (ObjectId order = creation order). Sections run in parallel; nothing is loaded.
 * Queues whose "waiting" state is computed in code (customer decisions, out-of-stock
 * refunds) are not counted: `count: null` and the page opens the list itself.
 */
import mongoose from 'mongoose';
import { STAFF_TEAMS, canSell } from '../config/staff.js';
import { isHrOrAdmin } from '../middleware/hrAuth.js';
import { mayVerify as mayConfirmBankTransfer } from './bankTransferService.js';
import { mayCheck as mayCheckSalesType, SALES_TYPE_VIEWS } from './salesTypeService.js';
import { mayDecide as mayDecideSupplierCredit } from './supplierLedgerService.js';
import { mayDecide as mayDecideExtraCharge } from '../utils/extraCharge.js';
import { can as priceCorrectionCan } from './priceCorrectionService.js';
import { workflowCan } from './teamWorkflowService.js';
import { QUEUES as RETURN_QUEUES } from './returnService.js';
import { mayReview as mayReviewGoogleReview } from './googleReviewService.js';
import { mayDecide as mayDecideOrderClaim } from './orderClaimService.js';
import { approvalsOr as taskDateApprovalsOr } from './staffTaskService.js';

import approvalsHubRepository from '../repositories/approvalsHubRepository.js';

/** A count past this shows as "999+": the page needs "a lot", not an exact scan. */
export const COUNT_CAP = 999;
const TEAM_MAX = 500;

const isAdmin = (u) => u?.role === 'admin';
const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const onTeam = (u, team) => isActiveStaff(u) && u.staff.team === team;
const isHead = (u) => isActiveStaff(u) && u.staff.isHead === true;
const isHeadOf = (u, team) => onTeam(u, team) && u.staff.isHead === true;
const panel = (u, path) => (isAdmin(u) ? `/admin/${path}` : `/team/${path}`);

/**
 * Payments and expenses: ACCOUNTS approves, the admin may too. Mirrors
 * paymentRequestService's `mayDecide` (not exported there); approvalsHub.test.js
 * pins the two together through the real endpoint.
 */
const mayDecidePayment = (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS);
/** GTM discounts over 10%: an admin, or a GTM head (quotationApprovalService.whyCannotApprove). */
const mayDecideDiscount = (u) => isAdmin(u) || isHeadOf(u, STAFF_TEAMS.SALES);
/** Out-of-stock "wait or refund?" calls (teamWorkflowService QUEUES.decisions.allowed). */
const mayDecideCustomerCall = (u) => isAdmin(u) || canSell(u) || isHeadOf(u, STAFF_TEAMS.MARKETING);
/** Leave and overtime: HR / admin, or a team head for their own team (services/hr/*). */
const mayDecideTeamHr = (u) => isHrOrAdmin(u) || isHead(u);

/** Overtime waiting for `u`: everyone's for HR/admin, a head's own team (never their own). */
async function overtimeFilter(u) {
  if (isHrOrAdmin(u)) return { overtimeStatus: 'pending' };
  const members = await approvalsHubRepository.teamEmployees(u.staff.team, TEAM_MAX);
  const ids = members.filter((m) => String(m.user) !== String(u._id)).map((m) => m._id);
  return ids.length ? { overtimeStatus: 'pending', employee: { $in: ids } } : null;
}

/**
 * Every kind of approval, in the order the page shows them (money and orders first).
 *   may(u)     the owning service's rule for who DECIDES it
 *   filter(u)  the queue's own "waiting" filter (null = nothing for this person)
 *   href(u)    where it is decided today (the page section also embeds it)
 */
export const SECTIONS = Object.freeze([
  {
    key: 'bank_transfers', group: 'orders', label: 'Bank transfers to confirm',
    hint: 'GTM orders paid by bank transfer. The order joins Orders once the money is confirmed in the bank.',
    model: 'bankTransfer', may: mayConfirmBankTransfer, filter: () => ({ status: 'pending' }),
    href: (u) => panel(u, 'bank-transfers'),
  },
  {
    key: 'ship_before_payment', group: 'orders', label: 'Ship before payment',
    hint: 'Approved B2B and B2C orders not paid yet. Let one ship before payment, with a reason.',
    model: 'order', may: mayCheckSalesType, filter: () => SALES_TYPE_VIEWS.b2b_unpaid(),
    href: (u) => panel(u, 'pay-later?view=b2b_unpaid'),
  },
  {
    key: 'sales_type', group: 'orders', label: 'B2B / B2C check',
    hint: 'GTM orders waiting for Accounts to confirm the customer type.',
    model: 'order', may: mayCheckSalesType, filter: () => SALES_TYPE_VIEWS.check(),
    href: (u) => panel(u, 'pay-later'),
  },
  {
    key: 'discounts', group: 'orders', label: 'Discounts over 10%',
    hint: 'GTM quotations with more than 10% off. They cannot be shared or accepted until approved.',
    model: 'salesQuotation', may: mayDecideDiscount,
    filter: () => ({ status: 'open', 'discountApproval.status': 'pending' }),
    href: (u) => (isAdmin(u) ? '/admin/discount-approvals' : '/team/sales/quotations?status=approval'),
  },
  {
    key: 'customer_decisions', group: 'orders', label: 'Customer decisions',
    hint: 'Items procurement could not get. Call the customer: wait for stock, or refund?',
    may: mayDecideCustomerCall, count: null,
    // The admin panel has no decisions page: the admin decides in the Approvals tab.
    href: (u) => (isAdmin(u) ? '/admin/approvals#customer_decisions' : '/team/decisions'),
  },
  {
    key: 'payments', group: 'money', label: 'Payments & expenses',
    hint: 'Supplier payments and team expenses. Approve, and the admin pays. Declining needs a reason.',
    model: 'paymentRequest', may: mayDecidePayment, filter: () => ({ status: 'submitted' }),
    // The searchable list, on what is waiting for approval.
    href: (u) => (isAdmin(u) ? '/admin/payments?view=all&status=to_approve' : '/team/payments?status=to_approve'),
  },
  {
    key: 'extra_charges', group: 'money', label: 'Extra charges',
    hint: 'Extra amounts on paid orders, asked for by GTM.',
    model: 'orderExtraCharge', may: mayDecideExtraCharge, filter: () => ({ status: 'awaiting_accounts' }),
    href: (u) => panel(u, 'extra-charges'),
  },
  {
    key: 'price_corrections', group: 'money', label: 'Price corrections',
    hint: 'Money to send back on a live order — a missed offer, a wrong price, a delivery fee.',
    model: 'order', may: priceCorrectionCan.accounts, filter: () => ({ 'priceCorrections.status': 'awaiting_approval' }),
    href: (u) => panel(u, 'approvals'),
  },
  {
    key: 'out_of_stock_refunds', group: 'money', label: 'Out-of-stock refunds',
    hint: 'The customer chose a refund for an item we could not get.',
    may: workflowCan.accounts, count: null, href: (u) => panel(u, 'refunds'),
  },
  {
    key: 'return_refunds', group: 'money', label: 'Return refunds',
    hint: 'Returns that passed inspection, refund not sent yet.',
    model: 'returnRequest', may: RETURN_QUEUES.refund.allowed, filter: (u) => RETURN_QUEUES.refund.query(u),
    href: (u) => (isAdmin(u) ? '/admin/refunds?tab=returns' : '/team/return-refunds'),
  },
  {
    key: 'return_payouts', group: 'money', label: 'Customer refunds to pay',
    hint: 'Bank-transfer orders: Accounts sent the bank details. Pay it, then record the UTR — or send it back.',
    model: 'returnRequest', may: RETURN_QUEUES.payout.allowed, filter: (u) => RETURN_QUEUES.payout.query(u),
    href: () => '/admin/approvals',
  },
  {
    key: 'supplier_credit', group: 'suppliers', label: 'Supplier refunds & credit',
    hint: '“Supplier must refund” claims, money suppliers gave back, and corrections.',
    model: 'supplierLedgerEntry', may: mayDecideSupplierCredit, filter: () => ({ status: 'pending' }),
    href: (u) => (isAdmin(u) ? '/admin/approvals' : '/team/payments?tab=credit'),
  },
  {
    key: 'supplier_changes', group: 'suppliers', label: 'Supplier changes',
    hint: "Procurement changed an item's supplier. Approve it, or reject it with a reason.",
    model: 'order', may: workflowCan.accounts, filter: () => ({ 'workflow.reviewPendingAt': { $type: 'date' } }),
    href: (u) => panel(u, 'approvals'),
  },
  {
    key: 'return_checks', group: 'returns', label: 'Returns to check',
    hint: 'New return requests waiting for the first check.',
    model: 'returnRequest', may: RETURN_QUEUES.review.allowed, filter: (u) => RETURN_QUEUES.review.query(u),
    href: (u) => (isAdmin(u) ? '/admin/returns-workflow' : '/team/returns'),
  },
  {
    key: 'google_reviews', group: 'team', label: 'Google review screenshots',
    hint: 'GTM sent a Google review screenshot. Verify it (Roav Points) or reject it.',
    model: 'googleReviewSubmission', may: mayReviewGoogleReview,
    // Never your own submission (googleReviewService refuses it too).
    filter: (u) => ({ status: 'pending', submittedBy: { $ne: u._id } }),
    href: (u) => panel(u, 'google-reviews'),
  },
  {
    key: 'order_claims', group: 'team', label: 'Website orders claimed by GTM',
    hint: 'A salesperson handled this website order by phone. Approve it to credit them (Roav Points), or reject it.',
    model: 'orderClaim', may: mayDecideOrderClaim,
    filter: (u) => ({ status: 'waiting', submittedBy: { $ne: u._id } }), // never your own (orderClaimService refuses it too)
    href: (u) => panel(u, 'order-claims'),
  },
  {
    key: 'task_dates', group: 'team', label: 'Task dates',
    hint: 'Far-off due dates and asked-for new dates on tasks.',
    model: 'staffTask', may: (u) => isAdmin(u) || isHead(u),
    filter: (u) => {
      const or = taskDateApprovalsOr(u);
      return or.length ? { bucket: 'open', $or: or } : null;
    },
    href: (u) => panel(u, 'tasks?view=approvals'),
  },
  {
    key: 'leave', group: 'team', label: 'Leave requests',
    hint: 'Leave waiting for your decision.',
    model: 'leaveRequest', may: mayDecideTeamHr,
    // services/hr/leave/requests.js leaveInbox: HR/admin decide the HR step, a head their step.
    filter: (u) => (isHrOrAdmin(u) ? { status: 'pending_hr' } : { approver: u._id, status: 'pending_head' }),
    // A head has no /hr panel: they decide right in the Approvals tab (same endpoint).
    href: (u) => (isHrOrAdmin(u) ? '/hr/leave' : '/team/approvals#leave'),
  },
  {
    key: 'overtime', group: 'team', label: 'Overtime',
    hint: 'Overtime waiting for approval.',
    model: 'attendanceDay', may: mayDecideTeamHr, filter: overtimeFilter,
    href: (u) => (isHrOrAdmin(u) ? '/hr/overtime' : '/team/approvals#overtime'),
  },
  {
    key: 'attendance_corrections', group: 'team', label: 'Attendance corrections',
    hint: 'Asked-for attendance corrections.',
    model: 'attendanceCorrection', may: isHrOrAdmin, filter: () => ({ status: 'pending' }), href: () => '/hr/late-early',
  },
  {
    key: 'attendance_punches', group: 'team', label: 'Punches to review',
    hint: 'Check-ins the app flagged (place or face).',
    model: 'attendancePunch', may: isHrOrAdmin, filter: () => ({ status: 'pending_review' }), href: () => '/hr',
  },
  {
    key: 'reels', group: 'website', label: 'Reels',
    hint: 'Product videos waiting to go live in the app.',
    // The reels review screen is in the admin panel only, so only an admin is sent there.
    model: 'reel', may: isAdmin, filter: () => ({ status: 'pending' }), href: () => '/admin/reels',
  },
  {
    key: 'affiliates', group: 'website', label: 'Affiliate sign-ups',
    hint: 'People who asked to join the affiliate programme.',
    model: 'affiliate', may: isAdmin, filter: () => ({ status: 'pending' }), href: () => '/admin/affiliates',
  },
]);

const oldestAt = (id) => (id instanceof mongoose.Types.ObjectId ? id.getTimestamp() : null);

/** One section's count + oldest waiting date; a failure shows as "could not count", never a 500. */
async function measure(section, user) {
  if (section.count === null || !section.model) return { count: null, oldestAt: null };
  const filter = await section.filter(user);
  if (!filter) return { count: 0, oldestAt: null };
  const [count, oldest] = await Promise.all([
    approvalsHubRepository.countUpTo(section.model, filter, COUNT_CAP),
    approvalsHubRepository.oldestId(section.model, filter),
  ]);
  return { count: Math.min(count, COUNT_CAP), capped: count > COUNT_CAP, oldestAt: oldestAt(oldest) };
}

/**
 * The sections `user` may decide, each with its count and how long the oldest has waited.
 * @returns {Promise<{sections: object[], total: number}>}
 */
export async function approvalsFor(user) {
  if (!isAdmin(user) && !isActiveStaff(user)) return { sections: [], total: 0 };
  const mine = SECTIONS.filter((s) => s.may(user));
  const measured = await Promise.all(mine.map((s) => measure(s, user).catch((err) => {
    console.error(`[approvals] count failed for ${s.key}:`, err.message);
    return { count: null, oldestAt: null, failed: true };
  })));
  const sections = mine.map((s, i) => ({
    key: s.key, group: s.group, label: s.label, hint: s.hint, href: s.href(user), ...measured[i],
  }));
  const total = sections.reduce((n, s) => n + (s.count || 0), 0);
  return { sections, total };
}

export default { approvalsFor, SECTIONS, COUNT_CAP };
