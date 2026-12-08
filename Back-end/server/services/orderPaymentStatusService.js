/**
 * Keep `Order.paymentStatus` in line with the money that has actually gone back.
 *
 * `refunded` means ONE thing: every rupee the order captured has been returned, and
 * each of those refunds is COMPLETED — Razorpay processed it, or an offline payout was
 * recorded with its reference. A refund that is approved, pending, processing or failed
 * never counts.
 *
 * Why this exists: the whole-order refund and a single full return each flipped the
 * status themselves, but a refund made line by line (`cancellations[].refund`) never
 * did, nor did a mix of the two. Such an order stayed `paid` for ever after all its
 * money had gone back — "Paid" on every list, "your refund has started" to the customer.
 *
 * IDEMPOTENT and safe to call from anywhere, any number of times: it recomputes from the
 * durable refund records and writes with one compare-and-set on the current status. Two
 * callers racing make one transition; a replayed webhook makes none. It sends nothing —
 * no email, no WhatsApp — and never touches `Order.status`, totals or the refund records.
 *
 * The sum is `refundMathService.remainingRefundable` over the COMPLETED records only, so
 * "fully refunded" here and "nothing left to refund" at the refund buttons are the same
 * arithmetic and cannot drift.
 */

import orderRepository from '../repositories/orderRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import { remainingRefundable } from './refundMathService.js';
import { toPaise } from '../utils/money.js';
import { CORRECTION_STATUS } from '../config/priceCorrection.js';
import * as Sentry from '@sentry/node';

const COMPLETED = 'completed';

/**
 * Has every captured rupee gone back, by completed refunds only? Pure.
 *
 * @param {object} order - needs totalAmount, gatewayOffer, cancellations, refundDetails,
 *   priceCorrections
 * @param {Array} returns - the order's ReturnRequests (`refund.status`, `refund.finalAmount`)
 * @returns {{ capturedPaise: number, settledPaise: number, fullyRefunded: boolean }}
 */
export function settledRefundState(order, returns = []) {
  const rd = order?.refundDetails;
  const completedOnly = {
    ...order,
    cancellations: (order?.cancellations || []).filter((c) => c?.refund?.status === COMPLETED),
    refundDetails: rd?.status === COMPLETED ? rd : undefined,
    // A price correction counts once its payout is RECORDED. `approved` is money still
    // owed: remainingRefundable counts it (right for headroom), so it is dropped here.
    priceCorrections: (order?.priceCorrections || []).filter((c) => c?.status === CORRECTION_STATUS.PAID),
  };
  const done = (returns || []).filter((r) => r?.refund?.status === COMPLETED);
  // No Payment row passed: its `refundAmount` is a floor that also counts refunds still
  // in flight on some paths, which is right for headroom and wrong for "money has moved".
  const { capturedRupees, alreadyRefundedRupees } = remainingRefundable(completedOnly, done, null, null);
  const capturedPaise = toPaise(capturedRupees);
  const settledPaise = toPaise(alreadyRefundedRupees);
  return { capturedPaise, settledPaise, fullyRefunded: capturedPaise > 0 && settledPaise >= capturedPaise };
}

/**
 * Bring one order's payment status in line with its completed refunds.
 *
 *   paid     → refunded   when the completed refunds cover the whole capture
 *   refunded → paid       ONLY with `allowDemote` (a refund record was just withdrawn)
 *                         and the completed refunds no longer cover it
 *
 * Never throws: a refund that has already left the gateway must not fail because this
 * bookkeeping step did. A failure is logged for repair and the next call fixes it.
 *
 * @param {string|object} orderId
 * @param {{ allowDemote?: boolean }} [opts]
 * @returns {Promise<{ changed: boolean, paymentStatus?: string, reason?: string }>}
 */
export async function syncOrderPaymentStatus(orderId, { allowDemote = false } = {}) {
  try {
    const order = await orderRepository.findRefundPictureById(orderId);
    if (!order) return { changed: false, reason: 'order_not_found' };
    const from = order.paymentStatus;
    if (from !== 'paid' && !(allowDemote && from === 'refunded')) return { changed: false, paymentStatus: from };

    const returns = await returnRequestRepository.find({ order: order._id }).select('refund.status refund.finalAmount').lean();
    const { fullyRefunded } = settledRefundState(order, returns);
    const to = fullyRefunded ? 'refunded' : 'paid';
    if (to === from) return { changed: false, paymentStatus: from };

    const changed = await orderRepository.movePaymentStatus(order._id, from, to);
    return { changed, paymentStatus: changed ? to : from };
  } catch (err) {
    const message = `[Refund] Could not bring paymentStatus of order ${orderId} in line with its refunds. `
      + 'The refund itself is unaffected; the order may still read "paid" after a full refund.';
    console.error(message, err.message);
    Sentry.captureMessage(message, 'error');
    return { changed: false, reason: 'error' };
  }
}

export default { settledRefundState, syncOrderPaymentStatus };
