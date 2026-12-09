/**
 * Setting a refund's status BY HAND from the team panel (owner request 2026-12-08).
 *
 * The website checks Razorpay by itself (refundSweepService) and that is the normal
 * way a refund becomes "Refunded". These two actions are for what Razorpay cannot tell
 * us:
 *
 *   markRefunded     — the money went back outside the website (bank transfer, UPI,
 *                      cash, or a Razorpay dashboard refund the check could not match).
 *                      Needs HOW and a REFERENCE: that string is the only evidence.
 *                      Always the FULL amount owed on the line — a line is either
 *                      refunded or still owed, never "refunded" with money still due.
 *                      Asks Razorpay FIRST (read-only): a dashboard refund nobody has
 *                      recorded yet must not be left for the automatic check to pin on
 *                      a different line of the same amount later. So when Razorpay shows
 *                      a refund this order has no record of, a hand mark is refused
 *                      unless its reference IS that refund's id (rfnd_…).
 *   markNotRefunded  — a refund recorded as paid by hand was a mistake; put it back to
 *                      "refund due". Needs a reason. Also the way out for a refund stuck
 *                      "being sent" with no Razorpay refund id: once Razorpay confirms it
 *                      holds nothing for it, it is owed again.
 *
 * WHAT A PERSON CANNOT DO: overrule Razorpay. A refund Razorpay itself reports is never
 * un-marked here — the money has genuinely left the account. For those, this asks
 * Razorpay again and records whatever it says.
 *
 * Both reuse the admin order page's routines (offlineRefundService), so a status set
 * here leaves the books — Payment row, customer value, affiliate clawback, the order's
 * payment status — exactly as one set there, and each press is claimed once: a
 * double-click or a retry records one refund. Neither sends the customer anything.
 */

import orderRepository from '../repositories/orderRepository.js';
import paymentRepository from '../repositories/paymentRepository.js';
import offlineRefundService from './offlineRefundService.js';
import { reconcileOrderRefunds } from './refundReconcileService.js';
import { getOrder, workflowEvent, canViewWorkflowOrder } from './teamWorkflowService.js';
import { maySetRefundStatus, refundOwedRupees as owedRupees } from '../utils/refundCheckAccess.js';
import { OFFLINE_METHODS, offlineMethodLabel } from '../config/offlineRefund.js';
import { toPaise, fromPaise } from '../utils/money.js';
import { ACCOUNTS_REFUND_LIMIT_RUPEES } from '../config/returnPolicy.js';
import AppError from '../utils/AppError.js';

const fail = (message, statusCode) => new AppError(message, statusCode, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const NOT_ALLOWED = 'Only Admin, Accounts and the Marketing head can change a refund\'s status.';
const limitMessage = (rupees) => `This refund is ₹${Number(rupees).toLocaleString('en-IN')}. Refunds above `
  + `₹${ACCOUNTS_REFUND_LIMIT_RUPEES.toLocaleString('en-IN')} need the accounts head, the marketing head or an admin.`;

async function load(actor, orderId, cancellationId) {
  // Role first, so a person with no business here learns nothing about the order.
  if (!maySetRefundStatus(actor, 0)) throw fail(NOT_ALLOWED, 403);
  const order = await orderRepository.findById(orderId);
  if (!order || !canViewWorkflowOrder(actor, order)) throw fail('Order not found.', 404);
  const record = (order.cancellations || []).find((c) => idOf(c._id) === String(cancellationId));
  if (!record) throw fail('That refund is not on this order.', 404);
  if (!maySetRefundStatus(actor, owedRupees(record))) throw fail(limitMessage(owedRupees(record)), 403);
  return { order, record };
}

const RAZORPAY_REFUND_ID = /^rfnd_[A-Za-z0-9]+$/;
// A refund press holds its claim for the length of one Razorpay call. Older than this
// with no refund id, it is not in flight any more.
const STUCK_AFTER_MS = 15 * 60 * 1000;
const recordOf = (order, cancellationId) =>
  (order?.cancellations || []).find((c) => idOf(c._id) === String(cancellationId));

const itemOf = (order, cancellationId) =>
  (order.workflow?.lines || []).find((l) => idOf(l.cancellationId) === String(cancellationId))?.itemId;

/**
 * Record that this cancellation's refund was paid outside the website.
 * @param {object} input - { offlineMethod, reference, paidAt?, amount? } — `amount` is a
 *   request: the server caps it at what this cancellation is owed and refuses more.
 */
export async function markRefunded(actor, orderId, cancellationId, input = {}, req) {
  const { order, record } = await load(actor, orderId, cancellationId);

  // Only a refund still owed can be marked. A line already being sent or already
  // refunded BEFORE this press says so in its own words — not "Razorpay already shows…",
  // which is only true when the check below has just found and recorded it.
  const before = record.refund?.status;
  if (before === 'completed') {
    throw fail('This refund is already marked refunded — nothing was recorded. Reload to see it.', 409);
  }
  if (before === 'processing') {
    throw fail('This refund is already being sent'
      + `${record.refund?.razorpayRefundId ? ` (${record.refund.razorpayRefundId})` : ''}, so nothing was recorded. `
      + 'Press Check Razorpay to see where it is. If it is stuck with no Razorpay refund id, use '
      + '"Not refunded" to free it first.', 409);
  }
  if (!['pending', 'failed'].includes(before)) {
    throw fail('This line has no refund owed, so nothing was recorded.', 409);
  }

  const offlineMethod = String(input.offlineMethod || '');
  const reference = String(input.reference || '').trim();
  if (!OFFLINE_METHODS.includes(offlineMethod)) throw fail('Choose how the refund was paid.', 400);
  if (reference.length < 3) throw fail('Enter the payment reference (UTR, UPI ref, Razorpay refund id).', 400);
  const paidAt = input.paidAt ? new Date(input.paidAt) : null;
  if (paidAt && (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 60_000)) {
    throw fail('The payment date cannot be in the future.', 400);
  }

  // The full amount owed on this line, or nothing. A smaller figure would mark the line
  // "Refunded" while part of its money is still owed, and nothing would chase the rest.
  const owedPaise = toPaise(owedRupees(record));
  if (input.amount != null && input.amount !== '' && toPaise(Number(input.amount)) !== owedPaise) {
    throw fail(`Mark as refunded records the full ₹${fromPaise(owedPaise)} owed on this line. `
      + 'If less went back, leave it owed until the rest is paid.', 400);
  }

  // Ask Razorpay first — read-only, the same check the "Check Razorpay" button runs.
  const check = await reconcileOrderRefunds(String(order._id), { userId: idOf(actor._id) });
  if (!check.success && check.statusCode !== 422) {
    // 422 = no Razorpay payment on this order (bank transfer, split payment): nothing to ask.
    throw fail(`Could not check Razorpay first, so nothing was recorded. ${check.message}`, check.statusCode || 502);
  }
  if (check.success) {
    const fresh = await orderRepository.findById(order._id);
    const now = recordOf(fresh, cancellationId)?.refund;
    if (['processing', 'completed'].includes(now?.status)) {
      // The line was owed when the press started (checked above), so this change is the
      // check's own doing: Razorpay already held a refund for exactly this amount, and
      // the check has just recorded it on this line. Say so plainly instead of recording a second payout.
      throw fail(`Razorpay already shows ₹${fromPaise(now.amountPaise || owedPaise)} refunded`
        + `${now.razorpayRefundId ? ` (${now.razorpayRefundId})` : ''} — it has now been recorded on this line, `
        + 'so nothing was recorded by hand. Reload to see it. If your payment was for a different line, mark that one.', 409);
    }
    const unknown = check.unmatched || [];
    if (unknown.length && !unknown.some((u) => u.refundId === reference)) {
      throw fail(
        `Razorpay shows ${unknown.map((u) => `₹${u.amountRupees} (${u.refundId})`).join(', ')} refunded on this `
        + 'order that is not recorded anywhere. If that is this refund, enter its rfnd_ id as the reference; '
        + 'otherwise sort it out in the Razorpay dashboard first, so it is never counted against the wrong line.',
        409,
      );
    }
  }
  if (RAZORPAY_REFUND_ID.test(reference)) {
    // A Razorpay refund id is only evidence if Razorpay holds it, unrecorded, for this
    // exact amount. Recording it here also takes it out of the automatic check's reach.
    const r = (check.unmatched || []).find((u) => u.refundId === reference);
    if (!r) {
      throw fail(`Razorpay shows no unrecorded refund ${reference} on this order's payment.`, 400);
    }
    if (toPaise(r.amountRupees) !== owedPaise) {
      throw fail(`Razorpay refund ${reference} is ₹${r.amountRupees}, but ₹${fromPaise(owedPaise)} is owed on this line.`, 409);
    }
  } else if (offlineMethod === 'other' && /razorpay|rfnd|dashboard/i.test(reference)) {
    throw fail('For a refund made in the Razorpay dashboard, enter its Razorpay refund id (rfnd_…) as the reference.', 400);
  }

  const payment = order.payment ? await paymentRepository.findById(order.payment) : null;
  // The claim inside is the idempotency — a second press finds the record already
  // completed and gets a 409. The amount is bounded there too, never trusted.
  // Re-read: the check above may have changed the order (and its refund fence).
  const latest = (await orderRepository.findById(order._id)) || order;
  const result = await offlineRefundService.markCancellationRefundOffline(req, {
    order: latest, record: recordOf(latest, cancellationId) || record,
    payment, amount: null, offlineMethod, reference, paidAt,
  });

  await orderRepository.pushWorkflowEvent(order._id, workflowEvent(actor, 'refund_marked_paid', {
    itemId: itemOf(order, cancellationId),
    note: `₹${result.amountRupees} by ${offlineMethodLabel(offlineMethod)} — ref ${reference}`,
  }));
  return getOrder(actor, orderId);
}

/**
 * "This was not refunded after all."
 *   • recorded by hand  → withdraw the record; the refund is owed again.
 *   • reported by Razorpay → never overruled: ask Razorpay again and say what it shows.
 */
export async function markNotRefunded(actor, orderId, cancellationId, input = {}, req) {
  const { order, record } = await load(actor, orderId, cancellationId);
  const reason = String(input.reason || '').trim();
  if (reason.length < 5) throw fail('Say why this refund is being marked as not refunded.', 400);

  const status = record.refund?.status;
  if (!['completed', 'processing'].includes(status)) {
    throw fail('This refund is not recorded as paid, so there is nothing to undo.', 409);
  }

  if (record.refund?.razorpayRefundId || status === 'processing') {
    const check = await reconcileOrderRefunds(String(order._id), { userId: idOf(actor._id) });
    const after = await orderRepository.findById(order._id);
    const nowRefund = recordOf(after, cancellationId)?.refund;
    const now = nowRefund?.status;
    if (check.success && now === 'failed') return getOrder(actor, orderId); // Razorpay itself says it failed

    // Stuck "being sent" with no Razorpay refund id, and Razorpay holds nothing we cannot
    // place: the request never reached Razorpay. Owed again — never left at 409 for ever.
    if (check.success && now === 'processing' && !nowRefund?.razorpayRefundId && !(check.unmatched || []).length) {
      const initiatedAt = nowRefund?.initiatedAt ? new Date(nowRefund.initiatedAt).getTime() : 0;
      if (Date.now() - initiatedAt < STUCK_AFTER_MS) {
        throw fail('This refund was sent moments ago and may still be on its way to Razorpay. Try again in 15 minutes.', 409);
      }
      const released = await orderRepository.releaseStuckCancellationRefund(order._id, cancellationId, {
        olderThan: new Date(Date.now() - STUCK_AFTER_MS),
        reason: `Razorpay has no refund for this — marked as not refunded by ${actor.name || 'staff'}: ${reason}`,
      });
      if (released) {
        await orderRepository.pushWorkflowEvent(order._id, workflowEvent(actor, 'refund_marked_unpaid', {
          itemId: itemOf(order, cancellationId),
          note: `Stuck refund freed (Razorpay has none) — ${reason}`,
        }));
        return getOrder(actor, orderId);
      }
    }
    throw fail(
      check.success
        ? `Razorpay shows this refund ${now === 'processing' ? 'is still being processed' : 'went through'}`
          + `${record.refund?.razorpayRefundId ? ` (${record.refund.razorpayRefundId})` : ''}, so it cannot be marked as not refunded here.`
        : check.message,
      check.success ? 409 : (check.statusCode || 502),
    );
  }

  const result = await offlineRefundService.revertCancellationRefund(req, {
    orderId: String(order._id), cancellationId: String(cancellationId), reason,
  });
  await orderRepository.pushWorkflowEvent(order._id, workflowEvent(actor, 'refund_marked_unpaid', {
    itemId: itemOf(order, cancellationId),
    note: `₹${result.amountRupees} — ${reason}`,
  }));
  return getOrder(actor, orderId);
}

export default { markRefunded, markNotRefunded };
