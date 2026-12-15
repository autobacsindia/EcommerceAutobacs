/**
 * "Check Razorpay" — record refunds that Razorpay holds but this system does not.
 *
 * The case it exists for: an admin's Refund press fails (Razorpay refused the API call),
 * the admin refunds by hand in the Razorpay dashboard, and the order page keeps saying
 * "Refund due" for ever, because a dashboard refund carries no order note and its
 * webhook resolves to nothing. Pressing Refund again would then pay the customer twice
 * wherever the capture still had room.
 *
 * What it does, all from Razorpay's own data (never from a person's say-so):
 *   1. read the payment's refunds from Razorpay;
 *   2. match each one we have no record of to an owed item (utils/refundReconcile.js —
 *      exact amounts only, keyed on the Razorpay refund id);
 *   3. record each match with one compare-and-set, then run the same once-only side
 *      effects (Payment.refundAmount, customer LTV) a normal refund runs;
 *   4. report anything it could not match — a partial refund, say — without guessing.
 *
 * IDEMPOTENT: a refund id already stored on the order is never matched again, and the
 * writes themselves refuse a refund id the order already carries. A second run does
 * nothing.
 *
 * SILENT TO THE CUSTOMER: the money went back by hand and Razorpay itself told them; a
 * "your refund is processed" email days later would only confuse. A refund it records
 * as `processing` is settled later by its webhook or the next run, like any other.
 */

import orderRepository from '../repositories/orderRepository.js';
import paymentRepository from '../repositories/paymentRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import razorpayService from './razorpayService.js';
import { applyCancellationRefundSideEffectsOnce } from './cancellationRefundSideEffects.js';
import { remainingRefundable } from './refundMathService.js';
import {
  knownGatewayRefundIds,
  planReconcile,
  localStatusFor,
  sumPaise,
  DUE_STATUSES,
  cancellationOwedPaise,
} from '../utils/refundReconcile.js';
import { gatewayDescription, isTransientGatewayError } from '../utils/gatewayRefundErrors.js';
import { isSplitPaid, SPLIT_REFUND_MESSAGE } from '../utils/splitPayment.js';
import { toPaise, fromPaise } from '../utils/money.js';
import * as Sentry from '@sentry/node';

const toDate = (unixSeconds) => (unixSeconds ? new Date(Number(unixSeconds) * 1000) : null);

const describeRefund = (r) => ({
  refundId: r.id,
  amountRupees: fromPaise(Number(r.amount) || 0),
  gatewayStatus: r.status,
  createdAt: toDate(r.created_at),
});

/** What this order still owes, in paise, from its own records. */
const stillOwedPaise = (order, orderOwedPaise) => {
  const cancellations = order?.cancellations || [];
  if (cancellations.length) {
    return cancellations
      .filter((c) => DUE_STATUSES.has(c?.refund?.status))
      .reduce((n, c) => n + cancellationOwedPaise(c), 0);
  }
  const due = order?.status === 'cancelled' && order?.paymentStatus === 'paid'
    && (!order.refundDetails?.status || DUE_STATUSES.has(order.refundDetails.status));
  return due ? orderOwedPaise : 0;
};

/**
 * @param {string} orderId
 * @param {object} [opts]
 * @param {string} [opts.userId] - who pressed Check Razorpay (null for automatic runs)
 * @param {boolean} [opts.automatic] - the scheduled sweep: it re-checks the same order every
 *   run, so an unmatched refund is counted by the sweep instead of alerting each time
 * @returns {Promise<{ success: boolean, statusCode?: number, message: string,
 *   recorded: Array, settled: Array, unmatched: Array,
 *   gateway?: { capturedRupees: number, refundedRupees: number },
 *   stillOwedRupees?: number }>}
 */
export async function reconcileOrderRefunds(orderId, { userId = null, automatic = false } = {}) {
  const empty = { recorded: [], settled: [], unmatched: [] };

  const order = await orderRepository.findById(orderId);
  if (!order) return { success: false, statusCode: 404, message: 'Order not found', ...empty };

  if (isSplitPaid(order)) {
    return { success: false, statusCode: 422, message: SPLIT_REFUND_MESSAGE, ...empty };
  }
  const payment = order.payment ? await paymentRepository.findById(order.payment) : null;
  if (!payment?.gatewayPaymentId) {
    return {
      success: false,
      statusCode: 422,
      message: 'This order has no Razorpay payment to check.',
      ...empty,
    };
  }

  let state;
  try {
    state = await razorpayService.fetchPaymentRefundState(payment.gatewayPaymentId);
  } catch (error) {
    const desc = gatewayDescription(error);
    console.error(`[RefundReconcile] could not read Razorpay for order ${orderId}:`, desc);
    return {
      success: false,
      statusCode: 502,
      message: `Could not reach Razorpay — nothing was changed. Try again in a minute. (${desc})`,
      // false = Razorpay answered with a permanent refusal (e.g. an unknown payment id):
      // trying again will not help, so the scheduled sweep skips this order, not the run.
      transient: isTransientGatewayError(error),
      ...empty,
    };
  }

  const siblingReturns = await returnRequestRepository.find({ order: order._id }).select('refund').lean();
  const known = knownGatewayRefundIds(order, siblingReturns);
  const headroom = remainingRefundable(order, siblingReturns, null, payment);
  const orderOwedPaise = toPaise(headroom.capturedRupees);
  const plan = planReconcile(order, state.refunds, known, { orderOwedPaise });

  const recorded = [];
  const settled = [];

  // Refunds we already held as `processing` that Razorpay has since finished.
  for (const s of plan.settle) {
    const done = await orderRepository.settleCancellationRefund(
      order._id, s.cancellationId, s.status,
      s.status === 'failed'
        ? { razorpayRefundId: s.refund.id, failureReason: 'Razorpay marked this refund as failed. Press Refund to try again.' }
        : { razorpayRefundId: s.refund.id },
    );
    if (!done) continue;
    if (s.status === 'completed') {
      await applyCancellationRefundSideEffectsOnce(order._id, s.cancellationId, payment._id, Number(s.refund.amount) || 0);
    }
    settled.push({ cancellationId: s.cancellationId, status: s.status, ...describeRefund(s.refund) });
  }

  for (const a of plan.adopt) {
    const r = a.refund;
    const amountPaise = Number(r.amount) || 0;
    const status = localStatusFor(r.status);
    const common = { refundId: r.id, status, createdAt: toDate(r.created_at), userId };

    if (a.kind === 'cancellations') {
      const saved = await orderRepository.adoptCancellationsGatewayRefund(order._id, a.lines, common);
      if (!saved) continue; // someone else recorded it first — that is the idempotency
      for (const line of a.lines) {
        await applyCancellationRefundSideEffectsOnce(order._id, line.cancellationId, payment._id, line.amountPaise);
      }
      recorded.push({
        target: 'cancellations', cancellationIds: a.lines.map((l) => l.cancellationId), status, ...describeRefund(r),
      });
    } else if (a.kind === 'cancellation') {
      const saved = await orderRepository.adoptCancellationGatewayRefund(
        order._id, a.cancellationId, { ...common, amountPaise });
      if (!saved) continue; // someone else recorded it first — that is the idempotency
      if (status === 'completed') {
        await applyCancellationRefundSideEffectsOnce(order._id, a.cancellationId, payment._id, amountPaise);
      }
      recorded.push({ target: 'cancellation', cancellationId: a.cancellationId, status, ...describeRefund(r) });
    } else {
      const saved = await orderRepository.adoptOrderGatewayRefund(
        order._id, { ...common, amountRupees: fromPaise(amountPaise) });
      if (!saved) continue;
      if (status === 'completed' && await orderRepository.claimRefundPaymentRecord(order._id)) {
        await paymentRepository.recordRefund(payment._id, fromPaise(amountPaise), 'order_cancelled');
      }
      recorded.push({ target: 'order', status, ...describeRefund(r) });
    }

    console.log(`[RefundReconcile] recorded Razorpay refund ${r.id} (₹${fromPaise(amountPaise)}, ${r.status}) on order ${order._id}`
      + `${a.kind === 'cancellation' ? ` cancellation ${a.cancellationId}` : ''}`
      + `${a.kind === 'cancellations' ? ` cancellations ${a.lines.map((l) => l.cancellationId).join(', ')}` : ''}`
      + ` by ${userId || 'automatic check'}`);
  }

  const unmatched = plan.unmatched.map(describeRefund);
  if (unmatched.length && !automatic) {
    // Money Razorpay sent that we cannot place. Not an error on our side, but someone
    // has to look: the Refund button stays blocked until it is sorted.
    Sentry.captureMessage(
      `[RefundReconcile] order ${order._id}: ${unmatched.length} Razorpay refund(s) not matched `
      + `(${unmatched.map((u) => `${u.refundId} ₹${u.amountRupees}`).join(', ')})`, 'warning');
  }

  const after = (recorded.length || settled.length) ? await orderRepository.findById(order._id) : order;
  const owedPaise = stillOwedPaise(after, orderOwedPaise);
  const gateway = {
    capturedRupees: fromPaise(state.amountPaise),
    refundedRupees: fromPaise(state.amountRefundedPaise || sumPaise(state.refunds.filter((r) => r.status !== 'failed'))),
  };

  return {
    success: true,
    message: summarise({ recorded, settled, unmatched, owedPaise }),
    recorded,
    settled,
    unmatched,
    gateway,
    stillOwedRupees: fromPaise(owedPaise),
  };
}

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');

function summarise({ recorded, settled, unmatched, owedPaise }) {
  const parts = [];
  for (const r of recorded) {
    parts.push(`Found ₹${r.amountRupees} refunded on Razorpay (${r.refundId}, ${fmtDate(r.createdAt)})`
      + `${r.status === 'processing' ? ' — still settling at Razorpay' : ''} and recorded it.`);
  }
  for (const s of settled) {
    parts.push(s.status === 'completed'
      ? `Refund ${s.refundId} (₹${s.amountRupees}) has now completed.`
      : s.status === 'processing'
        ? `Refund ${s.refundId} (₹${s.amountRupees}) reached Razorpay and is still settling there — recorded.`
        : `Refund ${s.refundId} (₹${s.amountRupees}) failed at Razorpay — it is owed again.`);
  }
  if (unmatched.length) {
    const total = unmatched.reduce((n, u) => n + toPaise(u.amountRupees), 0);
    parts.push(`Razorpay shows ₹${fromPaise(total)} more refunded (${unmatched.map((u) => u.refundId).join(', ')}) `
      + 'that does not match any amount owed here, so it was NOT recorded automatically. '
      + 'Check it in the Razorpay dashboard; Refund stays blocked until it is sorted.');
  }
  if (!recorded.length && !settled.length && !unmatched.length) {
    parts.push(owedPaise > 0
      ? `Razorpay shows no refund for this order yet — ₹${fromPaise(owedPaise)} is still owed.`
      : 'Everything already matches Razorpay. Nothing to change.');
  } else if (owedPaise > 0) {
    parts.push(`Still owed: ₹${fromPaise(owedPaise)}.`);
  } else {
    parts.push('Nothing is owed on this order now.');
  }
  return parts.join(' ');
}

export default { reconcileOrderRefunds };
