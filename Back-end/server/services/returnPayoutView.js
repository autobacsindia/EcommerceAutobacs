/**
 * How a return's bank-transfer refund request (ReturnRequest.payout) is shown.
 *
 * Kept apart from services/returnPayoutService.js so services/returnService.js can
 * show it without importing the service that imports it. Only accounts and the admin
 * ever get anything back; the account number is masked to its last four digits — the
 * full number comes only from the explicit, audit-logged reveal.
 */
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import { STAFF_TEAMS } from '../config/staff.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

export const isAdmin = (u) => u?.role === 'admin';
export const isAccounts = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === STAFF_TEAMS.ACCOUNTS;
/** The only people who may see a customer's bank details for a refund. */
export const maySeeBank = (u) => isAdmin(u) || isAccounts(u);

export const PAYOUT_STATUS_LABELS = Object.freeze({
  waiting_admin: 'Waiting for admin payment',
  rejected: 'Sent back by the admin',
  cancelled: 'Cancelled',
  paid: 'Paid by the admin',
});

export const maskAccount = (last4) => (last4 ? `XXXXXXXX${last4}` : '');

/** The masked view of a loaded payout, or null. */
export function shapePayout(actor, status, p, refundStatus = null) {
  if (!maySeeBank(actor) || !status || !p) return null;
  const waiting = status === 'waiting_admin';
  // A refund already going out another way is never offered to the admin to pay again.
  const refundOpen = !['processing', 'completed'].includes(refundStatus);
  // Once the admin has the full number they may be sending the money right now.
  const adminPaying = Boolean(p.revealedAt);
  return {
    status,
    statusLabel: PAYOUT_STATUS_LABELS[status] || status,
    accountName: p.accountName,
    accountNumber: maskAccount(p.accountLast4),
    last4: p.accountLast4,
    ifsc: p.ifsc,
    bankName: p.bankName || '',
    upiId: p.upiId || '',
    amount: p.amount,
    creditNoteNo: p.creditNoteNo || '',
    serviceLines: (p.serviceLines || []).map((l) => idOf(l.orderItemId)),
    requestedByName: p.requestedByName || '',
    requestedAt: p.requestedAt || null,
    rev: p.rev || 1,
    decidedByName: p.decidedByName || '',
    decidedAt: p.decidedAt || null,
    rejectReason: p.rejectReason || '',
    revealedAt: p.revealedAt || null,
    revealedByName: p.revealedByName || '',
    can: {
      edit: waiting && !adminPaying,
      cancel: waiting && !adminPaying,
      pay: waiting && refundOpen && isAdmin(actor),
      reject: waiting && isAdmin(actor),
    },
  };
}

/** For the return screen: reads the payout only when this person may see it. */
export async function payoutView(actor, rr) {
  if (!maySeeBank(actor) || !rr?.payoutStatus) return null;
  const doc = await returnRequestRepository.findWithPayout(rr._id);
  return shapePayout(actor, doc?.payoutStatus, doc?.payout, doc?.refund?.status);
}

export default { payoutView, shapePayout, maySeeBank };
