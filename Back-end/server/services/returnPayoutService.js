/**
 * Bank-transfer / cash return refunds, paid by the admin (owner, 2026-12-05).
 *
 *   Accounts  types the customer's bank details → "Send to admin for payment"
 *             (the amount is the server's refund figure, never typed)
 *   Admin     pays from the bank → records the UTR and date            → refunded
 *             or sends it back with a reason                           → Accounts fixes and resends
 *   Accounts  may edit or cancel it until the admin pays.
 *
 *   ReturnRequest.payoutStatus: (none) ─send─▶ waiting_admin ─pay─▶ paid
 *                                                │  ├─reject─▶ rejected  ─send─▶ waiting_admin
 *                                                │  └─cancel─▶ cancelled ─send─▶ waiting_admin
 *                                                └─edit (rev + 1)
 *
 * MONEY: paying runs the SAME code as every offline return refund —
 * returnRefundService.initiateRefund with method 'offline' — so the amount is
 * recomputed from the order, capped, fenced and claimed once. The admin's payment must
 * match the figure Accounts sent (`expectedAmount`); if it moved, nothing is recorded
 * and Accounts resends. Who may SEND follows the refund rule: Accounts up to ₹25,000,
 * the Accounts head or the admin above it. Only the admin pays.
 *
 * Every step is a compare-and-set on the payout's status (and `rev`), so a double
 * click or two people at once give one request and one payout. While a request waits,
 * initiateRefund refuses every other way of refunding the return.
 *
 * Bank details: accounts and admin only; the account number is encrypted at rest and
 * masked on every screen; a full-number reveal is explicit and audit-logged. They are
 * never logged, put in a URL, a chat post or a push.
 */
import * as Sentry from '@sentry/node';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import { enqueueNotification } from '../queue/queues.js';
import { RETURN_CHAT_JOB } from './chatBusinessUpdates.js';
import { decryptField, encryptField, encryptionAvailable } from '../utils/fieldEncryption.js';
import { ACCOUNTS_REFUND_LIMIT_RUPEES } from '../config/returnPolicy.js';
import { previewRefund, initiateRefund, money } from './returnRefundService.js';
import { can, loadVisible } from './returnService.js';
import { isAdmin, maySeeBank, shapePayout } from './returnPayoutView.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_RE = /^\d{6,18}$/;
const UPI_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.]{1,63}$/;
/** How the admin sent it. */
export const PAYOUT_VIA = Object.freeze(['bank_transfer', 'upi']);

const CHANGED = 'Someone else just changed this refund request. Refresh and check it again.';
const ADMIN_PAYING = 'Admin is paying this — ask the admin to send it back';

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * The bank details from the form. Throws 400 on anything wrong. Only these fields are
 * ever read from input — there is nowhere to put a card number.
 */
export function cleanBank(input = {}) {
  const accountName = str(input.accountName, 121);
  const accountNumber = String(input.accountNumber ?? '').replace(/\s+/g, '');
  const confirm = String(input.accountNumberConfirm ?? '').replace(/\s+/g, '');
  const ifsc = String(input.ifsc ?? '').replace(/\s+/g, '').toUpperCase();
  const bankName = str(input.bankName, 121);
  const upiId = str(input.upiId, 101);

  if (accountName.length < 2 || accountName.length > 120) throw fail('Enter the account holder\'s name as the bank has it.', 400);
  if (!ACCOUNT_RE.test(accountNumber)) throw fail('The account number should be 6 to 18 digits.', 400);
  if (accountNumber !== confirm) throw fail('The two account numbers do not match. Type it again.', 400);
  if (!IFSC_RE.test(ifsc)) throw fail('That IFSC is not valid — it is 11 characters, like SBIN0001234 (the 5th is a zero).', 400);
  if (bankName.length < 2 || bankName.length > 120) throw fail('Enter the bank\'s name.', 400);
  if (upiId && (upiId.length > 100 || !UPI_RE.test(upiId))) throw fail('That UPI ID is not valid (like name@okaxis). Leave it empty if there is none.', 400);
  return { accountName, accountNumber, ifsc, bankName, upiId };
}

/** Accounts' refund choices, as the refund code reads them. Only ids — every amount is the server's. */
function cleanChoices(input = {}) {
  const serviceLines = (Array.isArray(input.serviceLines) ? input.serviceLines : [])
    .slice(0, 50)
    .map((l) => String(l?.orderItemId ?? ''))
    .filter((x) => /^[a-f0-9]{24}$/i.test(x));
  return { serviceLines: [...new Set(serviceLines)].map((orderItemId) => ({ orderItemId })), creditNoteNo: str(input.creditNoteNo, 60) };
}

/** Best-effort: chat never blocks a money step. */
const tellChat = (event, id, extra = {}) =>
  Promise.resolve()
    .then(() => enqueueNotification(RETURN_CHAT_JOB, { event, returnId: idOf(id), ...extra }))
    .catch((err) => console.error(`[ReturnPayout] chat update for ${idOf(id)} failed (ignored): ${err.message}`));

const actorName = (u) => u?.name || (isAdmin(u) ? 'Admin' : 'Accounts');
const timeline = (note, actor) => ({ status: 'received', note, updatedBy: actor?._id || null, timestamp: new Date() });

async function loadForPayout(actor, id) {
  if (!maySeeBank(actor)) throw fail('Only accounts and the admin handle refund bank details.', 403);
  await loadVisible(actor, id);
  const rr = await returnRequestRepository.findWithPayout(id);
  if (!rr) throw fail('Return not found.', 404);
  return rr;
}

const view = (actor, rr) => ({ payout: shapePayout(actor, rr.payoutStatus, rr.payout, rr.refund?.status), payoutStatus: rr.payoutStatus || null });

/**
 * Accounts (or the admin): send the refund to the admin to pay, or edit the one waiting.
 * Body: bank fields, serviceLines?, creditNoteNo?, expectedAmount (what the screen
 * showed), formKey (one per form open), rev (when editing).
 */
export async function requestPayout(actor, id, body = {}, req) {
  if (!can.accounts(actor)) throw fail('Only accounts sends return refunds.', 403);
  const rr = await loadForPayout(actor, id);
  const formKey = str(body.formKey, 64);

  // A double-click / replay of the same form: the request it already made.
  if (rr.payoutStatus === 'waiting_admin' && formKey && rr.payout?.formKey === formKey) return view(actor, rr);
  // (A request marked paid whose offline record the admin later withdrew can be sent again.)
  if (['processing', 'completed'].includes(rr.refund?.status)) throw fail('This refund has already been paid.', 409);
  if (rr.status !== 'received' || rr.inspection?.passed !== true) {
    throw fail('A refund can be sent only after the item is received and passes inspection.', 400);
  }

  const bank = cleanBank(body);
  const choices = cleanChoices(body);
  if (!encryptionAvailable()) {
    throw fail('Bank details cannot be saved safely right now (encryption is not set up). Tell the admin.', 503);
  }

  // The SERVER's figure for exactly these choices — the same preview the refund uses.
  const { preview } = await previewRefund(id, { serviceLines: choices.serviceLines });
  const amount = money(preview.refundNow);
  if (!(amount > 0)) throw fail('Nothing is left to refund on this return.', 422);
  const expected = body.expectedAmount;
  if (expected != null && expected !== '' && money(Number(expected)) !== amount) {
    throw fail(`The refund amount changed to ${rupees(amount)} since you opened it (you saw ${rupees(Number(expected) || 0)}). Check the new figure and send again.`, 409);
  }
  if (!can.refund(actor, amount)) {
    throw fail(`Refunds above ${rupees(ACCOUNTS_REFUND_LIMIT_RUPEES)} need the accounts head or an admin.`, 403);
  }

  const editing = rr.payoutStatus === 'waiting_admin';
  if (editing && rr.payout?.revealedAt) throw fail(ADMIN_PAYING, 409);
  if (editing && Number(body.rev) !== Number(rr.payout?.rev || 1)) throw fail(CHANGED, 409);
  const rev = editing ? Number(rr.payout.rev || 1) + 1 : 1;

  const payout = {
    accountName: bank.accountName,
    accountNumber: encryptField(bank.accountNumber),
    accountLast4: bank.accountNumber.slice(-4),
    ifsc: bank.ifsc,
    bankName: bank.bankName,
    upiId: bank.upiId,
    amount,
    serviceLines: choices.serviceLines,
    creditNoteNo: choices.creditNoteNo,
    requestedBy: actor._id,
    requestedByName: actorName(actor),
    requestedAt: new Date(),
    formKey,
    rev,
  };
  const expect = editing
    ? { payoutStatus: 'waiting_admin', 'payout.rev': rr.payout.rev ?? 1, 'payout.revealedAt': null }
    : { status: 'received', 'inspection.passed': true, 'refund.status': { $nin: ['processing', 'completed'] }, payoutStatus: { $ne: 'waiting_admin' } };
  const done = await returnRequestRepository.transitionPayoutIf(id, expect, {
    $set: { payoutStatus: 'waiting_admin', payout },
    $push: { timeline: timeline(`${editing ? 'Bank details changed' : 'Sent to the admin for payment'} — ${rupees(amount)} by bank transfer (${actorName(actor)})`, actor) },
  });
  if (!done) {
    // Lost a race. If it was our own double-click, answer with what it made.
    const now = await returnRequestRepository.findWithPayout(id);
    if (now?.payoutStatus === 'waiting_admin' && formKey && now.payout?.formKey === formKey) return view(actor, now);
    throw fail(CHANGED, 409);
  }

  auditLogger.logAction(req, editing ? 'RETURN_PAYOUT_EDITED' : 'RETURN_PAYOUT_REQUESTED', 'ReturnRequest', done._id, {
    amount, last4: payout.accountLast4, ifsc: payout.ifsc, rev,
  });
  tellChat(editing ? 'payout_edited' : 'payout_requested', done._id, { amount });
  return view(actor, done);
}

/** Accounts (or the admin): withdraw a request the admin has not paid. */
export async function cancelPayout(actor, id, body = {}, req) {
  if (!can.accounts(actor)) throw fail('Only accounts sends return refunds.', 403);
  if (body.rev == null || body.rev === '' || !Number.isFinite(Number(body.rev))) {
    throw fail('Refresh the page and try again (the request version is missing).', 400);
  }
  const rr = await loadForPayout(actor, id);
  if (rr.payoutStatus !== 'waiting_admin') throw fail('There is no refund waiting for the admin to pay.', 409);
  if (rr.payout?.revealedAt) throw fail(ADMIN_PAYING, 409);
  if (Number(body.rev) !== Number(rr.payout?.rev || 1)) throw fail(CHANGED, 409);
  // Compare-and-set on the version shown AND on the admin not having opened it since.
  const done = await returnRequestRepository.transitionPayoutIf(id, { payoutStatus: 'waiting_admin', 'payout.rev': rr.payout?.rev ?? 1, 'payout.revealedAt': null }, {
    $set: { payoutStatus: 'cancelled', 'payout.decidedBy': actor._id, 'payout.decidedByName': actorName(actor), 'payout.decidedAt': new Date() },
    $push: { timeline: timeline(`Bank-transfer refund request cancelled by ${actorName(actor)}`, actor) },
  });
  if (!done) {
    const now = await returnRequestRepository.findWithPayout(id);
    throw fail(now?.payout?.revealedAt ? ADMIN_PAYING : CHANGED, 409);
  }
  auditLogger.logAction(req, 'RETURN_PAYOUT_CANCELLED', 'ReturnRequest', done._id, { reason: str(body.reason, 300) });
  tellChat('payout_cancelled', done._id);
  return view(actor, done);
}

/** The admin: send it back to Accounts with a reason (wrong details, not now…). */
export async function rejectPayout(actor, id, body = {}, req) {
  if (!isAdmin(actor)) throw fail('Only the admin pays these refunds.', 403);
  const reason = str(body.reason, 500);
  if (reason.length < 3) throw fail('Say why, so Accounts can fix it.', 400);
  const rr = await loadForPayout(actor, id);
  if (rr.payoutStatus !== 'waiting_admin') throw fail('There is no refund waiting for you to pay.', 409);
  if (body.rev != null && Number(body.rev) !== Number(rr.payout?.rev || 1)) throw fail(CHANGED, 409);
  const done = await returnRequestRepository.transitionPayoutIf(id, { payoutStatus: 'waiting_admin', 'payout.rev': rr.payout?.rev ?? 1 }, {
    $set: {
      payoutStatus: 'rejected', 'payout.rejectReason': reason,
      'payout.decidedBy': actor._id, 'payout.decidedByName': actorName(actor), 'payout.decidedAt': new Date(),
    },
    $push: { timeline: timeline(`Admin sent the bank-transfer refund back — ${reason}`, actor) },
  });
  if (!done) throw fail(CHANGED, 409);
  auditLogger.logAction(req, 'RETURN_PAYOUT_REJECTED', 'ReturnRequest', done._id, { reason });
  tellChat('payout_rejected', done._id, { requesterId: idOf(rr.payout?.requestedBy) });
  return view(actor, done);
}

/**
 * The admin paid it from the bank: record the UTR and date. Runs the SAME offline
 * refund as before (initiateRefund), replaying Accounts' choices, at the amount Accounts
 * sent — the refund's own atomic claim makes a second press a 409, never a second payout.
 */
export async function payPayout(actor, id, body = {}, req) {
  if (!isAdmin(actor)) throw fail('Only the admin pays these refunds.', 403);
  const rr = await loadForPayout(actor, id);
  if (rr.payoutStatus === 'paid' || ['processing', 'completed'].includes(rr.refund?.status)) {
    throw fail('This refund has already been paid.', 409);
  }
  if (rr.payoutStatus !== 'waiting_admin') throw fail('There is no refund waiting for you to pay.', 409);
  // The version the admin looked at is mandatory: a pay without it could record a
  // payment against bank details Accounts changed after the admin read them.
  if (body.rev == null || body.rev === '' || !Number.isFinite(Number(body.rev))) {
    throw fail('Refresh the page and try again (the request version is missing).', 400);
  }
  if (Number(body.rev) !== Number(rr.payout?.rev || 1)) throw fail(CHANGED, 409);
  const reference = str(body.reference, 120);
  if (reference.length < 4) throw fail('Enter the UTR / reference of the transfer — it is the proof the money moved.', 400);
  const via = PAYOUT_VIA.includes(body.via) ? body.via : 'bank_transfer';

  const p = rr.payout;
  // The same request object (actor, IP for the audit log), with the refund body the
  // offline refund expects — built here from what Accounts sent, never from the client.
  req.params = { ...req.params, id: idOf(rr._id) };
  req.user = actor;
  req.body = {
    method: 'offline',
    offlineMethod: via,
    reference,
    paidAt: body.paidAt || undefined,
    expectedAmount: p.amount,
    serviceLines: (p.serviceLines || []).map((l) => ({ orderItemId: idOf(l.orderItemId) })),
    creditNoteNo: p.creditNoteNo || undefined,
  };
  let out;
  try {
    out = await initiateRefund(req, { payout: true });
  } catch (err) {
    if (err?.statusCode === 409 && /amount changed/i.test(err.message)) {
      throw fail(`The refund amount on this return changed since Accounts sent ${rupees(p.amount)}. Nothing was recorded — send it back to Accounts to resend it.`, 409);
    }
    throw err;
  }

  // The refund is recorded: the money moved, so the request is paid whatever else happened.
  await markPaid(id, actor);
  auditLogger.logAction(req, 'RETURN_PAYOUT_PAID', 'ReturnRequest', rr._id, { amount: p.amount, via, last4: p.accountLast4 });
  return out;
}

/**
 * Flip the request to paid after the refund is recorded. Retried once; if it still fails
 * the refund itself is safe (refund.status completed blocks any second payout and drops
 * the request from the admin's list), but the request would read "waiting" — so it pages.
 */
async function markPaid(id, actor) {
  const write = () => returnRequestRepository.transitionPayoutIf(id, { payoutStatus: { $in: ['waiting_admin', 'cancelled', 'rejected'] } }, {
    $set: { payoutStatus: 'paid', 'payout.decidedBy': actor._id, 'payout.decidedByName': actorName(actor), 'payout.decidedAt': new Date() },
  });
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const done = await write();
      if (done) return true;
      const now = await returnRequestRepository.findWithPayout(id);
      if (now?.payoutStatus === 'paid') return true;
      lastErr = new Error(`payout status is ${now?.payoutStatus ?? 'missing'}`);
    } catch (err) {
      lastErr = err;
    }
  }
  console.error(`[ReturnPayout] refund recorded for return ${idOf(id)} but the request could not be marked paid: ${lastErr?.message}`);
  Sentry.withScope((scope) => {
    scope.setContext('return_payout', { returnId: idOf(id) });
    scope.setTag('payment_action', 'return_payout_paid');
    scope.setTag('severity', 'high');
    Sentry.captureMessage('Return payout refund recorded but request not marked paid');
  });
  return false;
}

/** Accounts / the admin: the full account number, to make the transfer. Audit-logged; never cached. */
export async function revealBank(actor, id, req) {
  const rr = await loadForPayout(actor, id);
  if (!rr.payout) throw fail('No bank details on this return.', 404);
  const accountNumber = decryptField(rr.payout.accountNumber);
  // The admin opening the number means they may be paying it now: Accounts can no longer
  // edit or cancel it (only the admin's "send back" reopens it). First reveal wins.
  if (isAdmin(actor) && rr.payoutStatus === 'waiting_admin' && !rr.payout.revealedAt) {
    await returnRequestRepository.transitionPayoutIf(id, { payoutStatus: 'waiting_admin', 'payout.revealedAt': null }, {
      $set: { 'payout.revealedAt': new Date(), 'payout.revealedByName': actorName(actor) },
    });
  }
  auditLogger.logAction(req, 'RETURN_PAYOUT_BANK_REVEALED', 'ReturnRequest', rr._id, { last4: rr.payout.accountLast4 });
  return {
    accountName: rr.payout.accountName,
    accountNumber,
    ifsc: rr.payout.ifsc,
    bankName: rr.payout.bankName || '',
    upiId: rr.payout.upiId || '',
  };
}

export default { requestPayout, cancelPayout, rejectPayout, payPayout, revealBank, cleanBank };
