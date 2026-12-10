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
 * The sum is its OWN strict arithmetic, deliberately NOT `refundMathService
 * .remainingRefundable`. That function answers "how much may still be refunded" and is
 * built to OVER-count (processing refunds, approved price corrections, the Payment-row
 * floor) because for headroom too much is the safe side. Here the safe side is the
 * opposite: an under-count leaves a refunded order reading "paid" until the next call,
 * an over-count tells staff and the customer that money went back when it did not. Only
 * the definition of "captured" is shared.
 */

import orderRepository from '../repositories/orderRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import { remainingRefundable } from './refundMathService.js';
import { toPaise } from '../utils/money.js';
import * as Sentry from '@sentry/node';

const COMPLETED = 'completed';

/** Price corrections (Order.priceCorrections) count only once the payout is recorded. */
const CORRECTION_PAID = 'paid';
const RETURN_NOTE_PREFIX = 'Return ';
const wholePaise = (n) => Math.max(0, Math.floor(Number(n) || 0));

/**
 * Is `order.refundDetails` only the MIRROR of a return's refund?
 *
 * A return keeps its own record (ReturnRequest.refund) and also copies itself onto the
 * order summary. Counting both would double the money. Two independent signs, either is
 * enough:
 *   - the `notes: "Return <id>"` stamp every mirror write carries;
 *   - its transaction id is the gateway refund id / payout reference of one of the
 *     order's returns. This is the belt to the note's braces: a mirror written by a
 *     path that forgot the stamp is still recognised by the refund it points at.
 */
function isReturnMirror(rd, returns) {
  if (typeof rd?.notes === 'string' && rd.notes.startsWith(RETURN_NOTE_PREFIX)) return true;
  const tx = rd?.transactionId ? String(rd.transactionId) : '';
  if (!tx) return false;
  return (returns || []).some((r) => [r?.refund?.razorpayRefundId, r?.refund?.offlineReference]
    .some((ref) => ref && String(ref) === tx));
}

/**
 * Has every captured rupee gone back, by completed refunds only? Pure.
 *
 * Counted, each exactly once:
 *   - a return whose refund is completed (`ReturnRequest.refund.finalAmount`, rupees);
 *   - a cancelled line whose refund is completed (`cancellations[].refund.amountPaise`);
 *   - the order-level refund when completed AND not a return's mirror;
 *   - a price correction whose payout is recorded (`paid`). An APPROVED correction is
 *     money promised, not money moved — it never counts, so cancelling one changes
 *     nothing here.
 *
 * @param {object} order - needs totalAmount, gatewayOffer, cancellations, refundDetails, priceCorrections
 * @param {Array} returns - the order's ReturnRequests (`refund.status`, `refund.finalAmount`,
 *   `refund.razorpayRefundId`, `refund.offlineReference`)
 * @returns {{ capturedPaise: number, settledPaise: number, fullyRefunded: boolean }}
 */
export function settledRefundState(order, returns = []) {
  // "Captured" is the one figure shared with the refund buttons: total less a gateway offer.
  const { capturedRupees } = remainingRefundable(
    { totalAmount: order?.totalAmount, gatewayOffer: order?.gatewayOffer }, [],
  );
  const capturedPaise = toPaise(capturedRupees);

  let settledPaise = 0;
  for (const r of returns || []) {
    if (r?.refund?.status === COMPLETED) settledPaise += toPaise(r.refund.finalAmount || 0);
  }
  for (const c of order?.cancellations || []) {
    if (c?.refund?.status === COMPLETED) settledPaise += wholePaise(c.refund.amountPaise);
  }
  const rd = order?.refundDetails;
  if (rd?.status === COMPLETED && !isReturnMirror(rd, returns)) settledPaise += toPaise(rd.amount || 0);
  for (const pc of order?.priceCorrections || []) {
    if (pc?.status === CORRECTION_PAID) settledPaise += wholePaise(pc.amountPaise);
  }
  return { capturedPaise, settledPaise, fullyRefunded: capturedPaise > 0 && settledPaise >= capturedPaise };
}

/** The ReturnRequest fields settledRefundState reads. */
export const RETURN_REFUND_FIELDS = 'refund.status refund.finalAmount refund.razorpayRefundId refund.offlineReference';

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

    const returns = await returnRequestRepository.find({ order: order._id }).select(RETURN_REFUND_FIELDS).lean();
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

export default { settledRefundState, syncOrderPaymentStatus, RETURN_REFUND_FIELDS };
