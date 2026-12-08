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
 *   markNotRefunded  — a refund recorded as paid by hand was a mistake; put it back to
 *                      "refund due". Needs a reason.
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

const itemOf = (order, cancellationId) =>
  (order.workflow?.lines || []).find((l) => idOf(l.cancellationId) === String(cancellationId))?.itemId;

/**
 * Record that this cancellation's refund was paid outside the website.
 * @param {object} input - { offlineMethod, reference, paidAt?, amount? } — `amount` is a
 *   request: the server caps it at what this cancellation is owed and refuses more.
 */
export async function markRefunded(actor, orderId, cancellationId, input = {}, req) {
  const { order, record } = await load(actor, orderId, cancellationId);

  const offlineMethod = String(input.offlineMethod || '');
  const reference = String(input.reference || '').trim();
  if (!OFFLINE_METHODS.includes(offlineMethod)) throw fail('Choose how the refund was paid.', 400);
  if (reference.length < 3) throw fail('Enter the payment reference (UTR, UPI ref, Razorpay refund id).', 400);
  const paidAt = input.paidAt ? new Date(input.paidAt) : null;
  if (paidAt && (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 60_000)) {
    throw fail('The payment date cannot be in the future.', 400);
  }

  const payment = order.payment ? await paymentRepository.findById(order.payment) : null;
  // The claim inside is the idempotency — a second press finds the record already
  // completed and gets a 409. The amount is bounded there too, never trusted.
  const result = await offlineRefundService.markCancellationRefundOffline(req, {
    order, record, payment, amount: input.amount ?? null, offlineMethod, reference, paidAt,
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
    const now = (after?.cancellations || []).find((c) => idOf(c._id) === String(cancellationId))?.refund?.status;
    if (check.success && now === 'failed') return getOrder(actor, orderId); // Razorpay itself says it failed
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
