/**
 * Partial cancellation — killing individual order lines before they are delivered, and
 * paying that money back.
 *
 * The pre-delivery twin of a return. Nothing physically moves, so the whole job is:
 * record which units died, stop them counting anywhere, and refund exactly what those
 * units were worth. This service owns the writes to `Order.cancellations[]`; it does
 * NOT own the money maths (services/refundMathService.js) or what a whole-order status
 * change means (services/orderStatusService.js), so there stays exactly one place that
 * decides each of those.
 *
 * ── THE ORDER IS NEVER REWRITTEN ──────────────────────────────────────────────────
 * `totalAmount`, `subtotal` and `discount` are untouched. An order is an immutable
 * record of what was charged; the refund is the adjustment, and the pair is the truth.
 * Rewriting the totals would leave the order disagreeing with the invoice AND with what
 * Razorpay captured, and would silently rewrite historical revenue.
 *
 * ── ROLL-UP, ONCE ─────────────────────────────────────────────────────────────────
 * `Order.status` stays where it is while ANY line is still live. Only when the last one
 * dies does the order become `cancelled`, through orderStatusService, so the whole-order
 * side effects — coupon release, karma clawback, spin-prize clawback, CRM detach,
 * customer email — fire exactly once. Firing them per line would release the coupon
 * four times and email the customer four times for one decision.
 *
 * ── MONEY ─────────────────────────────────────────────────────────────────────────
 * Every amount comes from refundMathService. Σ(price × qty) is the LIST value before
 * coupon and karma; refunding it over-refunds every discounted order — a live bug in
 * this repo until 2026-08-03. The headroom cap additionally stops a cancellation
 * drawing money a return has already taken.
 */

import { isConfirmedPreOrder, PRE_ORDER_CANCEL_MESSAGE } from '../utils/preOrder.js';
import mongoose from 'mongoose';
import orderRepository from '../repositories/orderRepository.js';
import paymentRepository from '../repositories/paymentRepository.js';
import { applyCancellationRefundSideEffectsOnce } from './cancellationRefundSideEffects.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import orderStatusService from './orderStatusService.js';
import { advanceBlockReason, withdrawWaitingSupplierPayments } from './supplierAdvanceGuard.js';
import { closeExtrasBestEffort, closeProductChangeExtras } from './extraChargeEffects.js';
import razorpayService from './razorpayService.js';
import { refundableForLines, remainingRefundable } from './refundMathService.js';
import { reconcileOrderRefunds } from './refundReconcileService.js';
import { knownGatewayRefundIds } from '../utils/refundReconcile.js';
import {
  remainingCancellable,
  validateProposedCancellation,
  isFullyCancelled,
  cancellationSummary, liveQuantityByItem,
} from '../utils/orderCancellation.js';
import { SHIPMENT_STATUS } from '../utils/orderFulfilment.js';
import { supportsPartialRefund } from '../utils/paymentMethodDetails.js';
import { toPaise, fromPaise } from '../utils/money.js';
import * as Sentry from '@sentry/node';
import { isSplitPaid, SPLIT_REFUND_MESSAGE } from '../utils/splitPayment.js';
import { refundableValuePaise } from '../utils/orderTransfer.js';

// Bounded retries for the compare-and-set. A conflict means another admin cancelled
// something while we validated; re-reading resolves it. More than a couple of rounds
// means sustained contention on one order, which is not a real workflow.
const MAX_PUSH_ATTEMPTS = 4;

/**
 * Order states in which lines may be cancelled.
 *
 * `shipped` is included on purpose: a split order sits at `shipped` as soon as ONE
 * parcel goes, while other lines may not be in a box at all — and those are exactly the
 * ones an admin needs to cancel when stock never arrives. Per-line eligibility is
 * decided by utils/orderCancellation.js, which refuses anything already gone; this set
 * only rules out orders where cancellation makes no sense at all.
 */
const CANCELLABLE_ORDER_STATUSES = new Set(['awaiting_payment', 'processing', 'shipped']);

/** Cancellation refund states that still owe the customer money and may be sent. */
const REFUND_DUE = new Set(['pending', 'failed']);

/**
 * An order that a whole-order admin cancel moved to `cancelled` AFTER some lines were
 * cancelled individually — before that path learned to route the remainder per line.
 * Its still-live lines carry no refund record anywhere: orderStatusService skipped the
 * order-level flag (cancellations exist) and no cancellation covers them.
 *
 * Deliberately narrow. A real order-level refund record (`requestedAt`) or a payment
 * no longer `paid` means the money is accounted for some other way — never repaired.
 */
export const needsRefundRepair = (order) =>
  order?.status === 'cancelled'
  && order.paymentStatus === 'paid'
  && (order.cancellations || []).length > 0
  && !order.refundDetails?.requestedAt
  && remainingCancellable(order).length > 0;

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

class CancellationService {
  /**
   * Cancel some units, and refund them.
   *
   * @param {string} orderId
   * @param {object} payload
   * @param {Array<{itemId: string, quantity: number}>} payload.lines
   * @param {string} [payload.reason]
   * @param {string} [payload.notes]
   * @param {object} [opts]
   * @param {string} [opts.userId] - the admin doing it
   * @param {boolean} [opts.repairCancelledOrder] - record lines on an order ALREADY at
   *   `cancelled` whose live lines never got a refund record. Only refundAllDue passes
   *   this, after checking the order is in exactly that broken shape.
   * @returns {Promise<{success: boolean, message: string, order?, cancellation?, refund?}>}
   */
  async cancelLines(orderId, payload = {}, opts = {}) {
    const { userId, repairCancelledOrder = false, byCustomer = false } = opts;

    for (let attempt = 0; attempt < MAX_PUSH_ATTEMPTS; attempt += 1) {
      const order = await orderRepository.findById(orderId);
      if (!order) return { success: false, message: 'Order not found' };
      if (isConfirmedPreOrder(order)) return { success: false, message: PRE_ORDER_CANCEL_MESSAGE };

      const repairing = repairCancelledOrder && needsRefundRepair(order);
      if (!CANCELLABLE_ORDER_STATUSES.has(order.status) && !repairing) {
        return {
          success: false,
          message: `Cannot cancel lines on an order in '${order.status}'.`,
        };
      }

      const lines = (payload.lines || []).map((l) => ({
        itemId: String(l.itemId),
        quantity: Number(l.quantity),
      }));

      const check = validateProposedCancellation(order, { lines });
      if (!check.valid) return { success: false, message: check.message };

      // A made-to-order item with a supplier advance approved or paid cannot be
      // cancelled (owner decision 2026-11-05). A repair records refunds for lines
      // already cancelled, so it is not a new cancellation and is not blocked.
      if (!repairing) {
        const blocked = await advanceBlockReason(order._id, lines.map((l) => l.itemId), { customer: byCustomer });
        if (blocked) return { success: false, blocked: 'supplier_advance', message: blocked };
      }

      const willBeFull = this._isFullAfter(order, lines);
      const planned = this._plannedRefund(order, lines);

      /*
        Debit-card EMI cannot be partially refunded — the issuer will only unwind the
        whole plan. Refusing here, rather than letting Razorpay reject it later with an
        opaque error, means the admin is told the actual remedy.

        ⚠️ The test is MONEY, not line coverage. "Every line cancelled" is not the same
        as "the whole capture goes back": shipping is never refunded, so cancelling all
        the goods on an order with a delivery charge still sends a PARTIAL refund, which
        the issuer rejects. Comparing the refund against what was captured is the only
        honest test — the same one partialRefundBlockReason applies on the return path.
      */
      if (order.paymentStatus === 'paid') {
        const payment = order.payment ? await paymentRepository.findById(order.payment) : null;
        if (payment && !supportsPartialRefund(payment)
            && planned.productValuePaise < toPaise(order.totalAmount || 0)) {
          const shortfall = fromPaise(toPaise(order.totalAmount || 0) - planned.productValuePaise);
          return {
            success: false,
            message: 'This order was paid by debit-card EMI, which the bank can only refund in full. '
              + `Cancelling these lines refunds ₹${fromPaise(planned.productValuePaise)} of the `
              + `₹${order.totalAmount} captured (₹${shortfall} short — shipping is never refunded), `
              + 'and the bank will reject that. Refund the full amount manually in the Razorpay dashboard.',
          };
        }
      }

      const parcelEdits = this._parcelEditsFor(order, lines);

      const cancellation = {
        _id: new mongoose.Types.ObjectId(),
        sequence: (order.cancellations?.length || 0) + 1,
        lines,
        reason: payload.reason || 'admin_cancellation',
        notes: payload.notes,
        cancelledAt: new Date(),
        cancelledBy: userId,
        refund: planned,
      };

      const updated = await orderRepository.pushCancellationIfUnchanged(
        orderId,
        order.cancellations?.length || 0,
        cancellation,
        parcelEdits,
        // Pin the parcels too: a concurrent createShipment could otherwise commit the
        // very units this call just validated as free, shipping and refunding them both.
        order.shipments?.length || 0,
      );
      if (!updated) continue; // lost the race — re-read and re-validate

      const created = updated.cancellations[updated.cancellations.length - 1];

      // Roll the ORDER up only when nothing is left alive. Attribution belongs to this
      // call, so the userId is passed through — unlike the shipment roll-up, whose
      // caller records the action itself.
      await this._syncOrderStatus(updated, userId, payload.reason, payload.notes);
      // A supplier payment still waiting for accounts on an item now fully cancelled is withdrawn.
      await withdrawWaitingSupplierPayments(updated, `item cancelled (${payload.reason || 'no reason given'})`);
      // The whole order just rolled up to cancelled: a paid extra charge is now owed back.
      if (willBeFull) await closeExtrasBestEffort(updated._id, 'Order cancelled');
      else {
        const live = liveQuantityByItem(updated);
        await closeProductChangeExtras(updated, [...live].filter(([, left]) => left === 0).map(([id]) => id));
      }

      return {
        success: true,
        message: willBeFull
          ? 'Every remaining line cancelled — the order is now cancelled.'
          : `Cancelled ${lines.reduce((n, l) => n + l.quantity, 0)} unit(s).`,
        order: updated,
        cancellation: created,
        refund: {
          status: created.refund.status,
          amountRupees: fromPaise(created.refund.productValuePaise),
        },
      };
    }

    return {
      success: false,
      message: 'Another cancellation was recorded on this order at the same time. Please review and try again.',
    };
  }

  /**
   * Send a recorded cancellation's refund to Razorpay.
   *
   * Split from `cancelLines` deliberately. Recording the cancellation is a local,
   * always-correct write; talking to the gateway can fail, time out, or succeed while
   * the response is lost. Keeping them apart means a failed refund leaves the
   * cancellation intact and retryable from the same button, instead of forcing the
   * whole thing to be undone.
   *
   * Idempotent by construction: the claim is matched on `refund.status === 'pending'`,
   * so a double-click or a retried job finds nothing to claim and is told the refund is
   * already running rather than sending a second one.
   *
   * @returns {Promise<{success: boolean, message: string, refund?, statusCode?: number}>}
   */
  async refundCancellation(orderId, cancellationId) {
    const order = await orderRepository.findById(orderId);
    if (!order) return { success: false, message: 'Order not found', statusCode: 404 };

    const record = (order.cancellations || []).find((c) => idOf(c._id) === String(cancellationId));
    if (!record) {
      return { success: false, message: 'Cancellation not found on this order', statusCode: 404 };
    }

    if (record.refund?.status === 'completed') {
      return { success: true, message: 'This cancellation has already been refunded.', alreadyRefunded: true };
    }
    if (record.refund?.status === 'processing') {
      return { success: false, message: 'A refund for this cancellation is already being processed.', statusCode: 409 };
    }

    if (order.paymentStatus !== 'paid') {
      return {
        success: false,
        message: 'No captured payment to refund — the lines are cancelled and nothing is owed.',
        statusCode: 400,
      };
    }

    const payment = order.payment ? await paymentRepository.findById(order.payment) : null;
    if (isSplitPaid(order)) {
      return { success: false, message: SPLIT_REFUND_MESSAGE, statusCode: 422 };
    }
    if (!payment?.gatewayPaymentId) {
      return {
        success: false,
        message: 'No Razorpay payment id on file for this order — refund manually in the dashboard.',
        statusCode: 422,
      };
    }

    /*
      Recompute from the ORDER rather than trusting the snapshot taken when the lines
      were cancelled. The snapshot is a record of intent; between then and now a return
      may have drawn part of the same capture, and the cap has to be applied against
      what is left TODAY. Same rule the return refund path follows.
    */
    const siblingReturns = await returnRequestRepository.find({ order: order._id }).select('refund').lean();
    const headroom = remainingRefundable(order, siblingReturns, null, payment, record._id);
    // Less anything moved to another order (utils/orderTransfer.js).
    const wantedPaise = refundableValuePaise(record);
    const amountPaise = Math.min(wantedPaise, toPaise(headroom.remainingRupees));

    if (amountPaise <= 0) {
      // Nothing left to send. Recording it as not_applicable (rather than failing) stops
      // the admin retrying a button that can never succeed — e.g. a ₹0 line, or an
      // order whose capture has already been fully refunded by a return.
      await orderRepository.claimCancellationRefund(orderId, record._id, 0, order.refundSeq);
      await orderRepository.settleCancellationRefund(orderId, record._id, 'not_applicable', {
        failureReason: wantedPaise > 0
          ? `No refundable balance left on this order (₹${headroom.alreadyRefundedRupees} of ₹${headroom.capturedRupees} already refunded).`
          : 'These lines carried no refundable value.',
      });
      return {
        success: true,
        message: wantedPaise > 0
          ? `Nothing left to refund — ₹${headroom.alreadyRefundedRupees} of ₹${headroom.capturedRupees} has already gone back. Check the Razorpay dashboard.`
          : 'These lines carried no refundable value; nothing to refund.',
        refund: { status: 'not_applicable', amountRupees: 0 },
      };
    }

    // Race-safe claim: only the first caller proceeds to the gateway. Fenced on the
    // order's refundSeq as read above, so a refund on ANOTHER line or return of this
    // order committed since that read (which the cap could not see) also refuses it.
    const claimed = await orderRepository.claimCancellationRefund(orderId, record._id, amountPaise, order.refundSeq);
    if (!claimed) {
      return {
        success: false,
        message: 'A refund for this cancellation is already being processed, or another refund on this order just went through. Refresh and check the amount.',
        statusCode: 409,
      };
    }

    try {
      const result = await razorpayService.refundPayment(payment.gatewayPaymentId, amountPaise, {
        orderId: order._id.toString(),
        cancellationId: String(record._id),
        reason: 'order_line_cancelled',
        // Refuse if Razorpay holds a refund on this payment we have no record of —
        // typically one issued by hand in the dashboard. Never pay twice.
        knownRefundIds: knownGatewayRefundIds(order, siblingReturns),
      });

      // Instant refunds come back already `processed`; normal ones settle later via the
      // refund.processed webhook.
      const completed = result.status === 'processed';

      await orderRepository.settleCancellationRefund(
        orderId, record._id, completed ? 'completed' : 'processing',
        { razorpayRefundId: result.refundId },
      );

      /*
        Accumulate onto the payment row rather than assigning, so a prior partial refund
        is not erased. Gated on a once-only claim because that write is an atomic $inc:
        an instant refund's webhook can land before this line runs and would otherwise
        count the same money twice. Same guard shape as the return refund path.
      */
      if (completed) await this._recordRefundSideEffects(orderId, record._id, payment, amountPaise);

      return {
        success: true,
        message: completed
          ? 'Refund completed.'
          : 'Refund initiated — funds typically settle in 5-9 business days.',
        refund: {
          id: result.refundId,
          status: completed ? 'completed' : 'processing',
          amountRupees: fromPaise(amountPaise),
        },
      };
    } catch (err) {
      // Roll the claim back so the admin can retry from the same button. Conditional on
      // still-processing, so a webhook that completed it in the meantime is not undone.
      await orderRepository.settleCancellationRefund(orderId, record._id, 'failed', {
        failureReason: err.message,
      });

      if (process.env.SENTRY_DSN) {
        Sentry.withScope((scope) => {
          scope.setContext('cancellation_refund', {
            orderId: String(orderId),
            cancellationId: String(record._id),
            paymentId: payment.gatewayPaymentId,
            amountPaise,
          });
          scope.setTag('payment_action', 'cancellation_refund');
          scope.setTag('severity', 'high');
          Sentry.captureException(err);
        });
      }

      return {
        success: false,
        message: err.code === 'unrecorded_gateway_refund' ? err.message : `Refund failed: ${err.message}`,
        statusCode: err.code === 'unrecorded_gateway_refund' ? 409 : 502,
      };
    }
  }

  /**
   * Refund everything this order still owes for its cancelled lines — the order page's
   * single "Refund" button.
   *
   * An orchestrator only: every send goes through `refundCancellation`, whose atomic
   * claim is what makes a double-click or two admins at once pay ONCE. Sequential on
   * purpose, so each send's headroom check sees the previous one's claim.
   *
   *   - completed / processing / not_applicable records are skipped
   *   - a failure leaves its record `failed`; pressing again retries only that one
   *   - an order the old whole-order cancel left without records is repaired first
   *
   * @returns {Promise<{success: boolean, message: string, statusCode?: number,
   *   repaired: boolean, results: Array, refundedRupees: number}>}
   */
  async refundAllDue(orderId, opts = {}) {
    let order = await orderRepository.findById(orderId);
    if (!order) return { success: false, message: 'Order not found', statusCode: 404 };

    // Fully refunded already (the payment axis follows completed refunds —
    // orderPaymentStatusService). A second press is a no-op, not an error.
    if (order.paymentStatus === 'refunded') {
      return {
        success: true, message: 'Nothing left to refund on this order.', repaired: false, results: [], refundedRupees: 0,
      };
    }

    if (order.paymentStatus !== 'paid') {
      return {
        success: false,
        message: 'No captured payment to refund on this order.',
        statusCode: 400,
      };
    }

    /*
      Check Razorpay first. A refund issued by hand in the dashboard is invisible to our
      records; recording it here means this press sends only what is truly still owed,
      instead of failing (or worse) on money already gone back. Best-effort: if
      Razorpay cannot be read, the per-refund guard in razorpayService.refundPayment
      still refuses to send on top of an unrecorded refund.
    */
    try {
      const check = await reconcileOrderRefunds(String(orderId), { userId: opts.userId });
      if (check.success && (check.recorded.length || check.settled.length)) {
        order = await orderRepository.findById(orderId);
      }
      if (check.success && check.unmatched.length) {
        return { success: false, statusCode: 409, message: check.message, repaired: false, results: [], refundedRupees: 0 };
      }
    } catch (err) {
      console.error(`[Cancellation] Razorpay check before refund failed for order ${orderId}:`, err.message);
    }

    let repaired = false;
    if (needsRefundRepair(order)) {
      const live = remainingCancellable(order);
      const res = await this.cancelLines(
        String(orderId),
        {
          lines: live.map((l) => ({ itemId: l.itemId, quantity: l.quantity })),
          reason: 'refund_repair',
          notes: 'Recorded by Refund: these lines were cancelled with the order but had no refund record',
        },
        { userId: opts.userId, repairCancelledOrder: true },
      );
      if (!res.success) return { success: false, message: res.message, statusCode: 400 };
      repaired = true;
      order = res.order;
    }

    const due = (order.cancellations || []).filter((c) => REFUND_DUE.has(c.refund?.status));
    if (!due.length) {
      const inFlight = (order.cancellations || []).some((c) => c.refund?.status === 'processing');
      return {
        success: true,
        message: inFlight
          ? 'Nothing new to refund — a refund is already on its way and will settle automatically.'
          : 'Nothing left to refund on this order.',
        repaired,
        results: [],
        refundedRupees: 0,
      };
    }

    const results = [];
    for (const record of due) {
      const res = await this.refundCancellation(String(orderId), String(record._id));
      results.push({
        cancellationId: String(record._id),
        sequence: record.sequence,
        success: res.success,
        // 409 = another click already claimed it: in progress, not a failure.
        inProgress: !res.success && res.statusCode === 409,
        status: res.refund?.status || (res.statusCode === 409 ? 'processing' : 'failed'),
        amountRupees: res.refund?.amountRupees ?? 0,
        message: res.message,
      });
    }

    const failed = results.filter((r) => !r.success && !r.inProgress);
    const refundedRupees = results
      .filter((r) => r.success && ['completed', 'processing'].includes(r.status))
      .reduce((sum, r) => fromPaise(toPaise(sum) + toPaise(r.amountRupees)), 0);

    if (failed.length) {
      return {
        success: false,
        statusCode: 502,
        message: `${refundedRupees > 0 ? `₹${refundedRupees} sent. ` : ''}`
          + `${failed.length} refund(s) failed: ${failed[0].message}. `
          + 'Press Refund again to retry only the failed one(s).',
        repaired,
        results,
        refundedRupees,
      };
    }

    return {
      success: true,
      message: refundedRupees > 0
        ? `Refund of ₹${refundedRupees} sent to the customer's original payment method.`
        : 'Nothing left to refund on this order.',
      repaired,
      results,
      refundedRupees,
    };
  }

  /**
   * Read-only view for the admin/customer screens.
   */
  async getCancellations(orderId) {
    const order = await orderRepository.findById(orderId);
    if (!order) return null;
    return {
      cancellations: order.cancellations || [],
      remaining: remainingCancellable(order),
      summary: cancellationSummary(order),
    };
  }

  /**
   * What these lines are worth, priced by refundMathService.
   *
   * `itemId` is passed through so the matcher can resolve the exact order line rather
   * than guessing from product+variant — the same product can legitimately appear as
   * two separate lines.
   * @private
   */
  _plannedRefund(order, lines) {
    const byItem = new Map((order.items || []).map((i) => [idOf(i._id), i]));
    const priced = lines.map((l) => {
      const item = byItem.get(l.itemId);
      return {
        itemId: l.itemId,
        product: item?.product,
        variantId: item?.variantId,
        quantity: l.quantity,
        unitPrice: item?.price,
      };
    });

    const { netRupees } = refundableForLines(order, priced);
    const productValuePaise = toPaise(netRupees);

    return {
      productValuePaise,
      amountPaise: 0,
      // An unpaid order owes nothing back: the lines simply die. Marking it pending
      // would leave a refund button that can never legitimately fire.
      status: order.paymentStatus === 'paid' && productValuePaise > 0 ? 'pending' : 'not_applicable',
      ltvAdjusted: false,
      paymentIncremented: false,
    };
  }

  /**
   * Would this cancellation leave nothing alive?
   * @private
   */
  _isFullAfter(order, lines) {
    const projected = {
      items: order.items,
      cancellations: [...(order.cancellations || []), { lines }],
    };
    return isFullyCancelled(projected);
  }

  /**
   * Pull cancelled units out of any parcel that has not shipped.
   *
   * A `packed` box has not left, so its contents can be edited. Without this the same
   * unit would be cancelled and refunded while still sitting in a box a packer is about
   * to hand over. Parcels that are shipped/delivered are untouched — their units were
   * refused by validation before we got here.
   *
   * @returns {Array<{shipmentId: string, lines: Array}>} replacement `lines` per parcel
   * @private
   */
  _parcelEditsFor(order, lines) {
    const toRemove = new Map();
    for (const l of lines) toRemove.set(l.itemId, (toRemove.get(l.itemId) || 0) + l.quantity);

    const edits = [];
    for (const shipment of order.shipments || []) {
      if (shipment.status !== SHIPMENT_STATUS.PACKED) continue;

      let touched = false;
      const nextLines = [];
      for (const line of shipment.lines || []) {
        const id = idOf(line.itemId);
        const owed = toRemove.get(id) || 0;
        if (owed <= 0) { nextLines.push({ itemId: line.itemId, quantity: line.quantity }); continue; }

        const take = Math.min(owed, line.quantity || 0);
        toRemove.set(id, owed - take);
        touched = true;

        const left = (line.quantity || 0) - take;
        // A line emptied to zero is dropped entirely: `quantity` has `min: 1`, so
        // writing 0 would fail schema validation on the next save of this document.
        if (left > 0) nextLines.push({ itemId: line.itemId, quantity: left });
      }

      /*
        A parcel emptied to zero lines is left in place, not deleted. MongoDB refuses
        $pull and $push on the same array in one update, so removing it would need a
        second write — and a crash between the two would lose the cancellation itself.
        An empty `packed` parcel is inert (it ships nothing and blocks nothing); the
        admin UI hides it. Deleting it is a separate, safe follow-up.
      */
      if (touched) edits.push({ shipmentId: shipment._id, lines: nextLines });
    }

    return edits;
  }

  /**
   * The two non-idempotent side effects of a completed refund, each behind a once-only
   * claim: the cumulative `$inc` on Payment.refundAmount, and the customer's LTV
   * decrement. Both must survive an instant refund whose webhook races this call.
   * @private
   */
  async _recordRefundSideEffects(orderId, cancellationId, payment, amountPaise) {
    await applyCancellationRefundSideEffectsOnce(
      orderId, cancellationId, payment?._id, amountPaise);
  }

  /**
   * Bring `Order.status` in line with its cancellations.
   *
   * Fires ONLY when the last live unit dies. Routed through orderStatusService so a
   * full cancellation keeps every meaning it has always had — status history, the
   * coupon release, the karma and spin-prize clawbacks, the CRM detach, the admin alert
   * and the customer email — and gets them exactly once.
   * @private
   */
  async _syncOrderStatus(order, userId, reason, notes) {
    if (!isFullyCancelled(order)) return;
    if (order.status === 'cancelled') return;

    const attempt = () => orderStatusService.updateOrderStatus(order._id.toString(), 'cancelled', {
      userId,
      isAdmin: true,
      cancelledBy: 'admin',
      rollUp: true,
      reason: reason || 'customer_request',
      notes: notes || 'Every remaining line was cancelled individually',
    });

    /*
      No transaction here, for the same reasons as the shipment roll-up: both writes
      target the SAME document, and this repo has already paid once for wrapping
      orderStatusService in a session — a session-less write to a document an open
      transaction had itself written self-deadlocked until Mongo's 60-second reaper and
      broke every Razorpay capture.

      What makes the gap safe is that the roll-up is DERIVED: the cancellations are the
      source of truth and `Order.status` is a cached conclusion about them, recomputed on
      the next cancellation. So: retry once, then say so loudly enough to be repaired.
    */
    let result = await attempt();
    if (!result?.success) result = await attempt();

    if (!result?.success) {
      const message =
        `[Cancellation] Roll-up to 'cancelled' FAILED for order ${order._id}: `
        + `${result?.message || 'unknown error'}. Every line is cancelled and the refund is `
        + 'recorded, but Order.status is stale — the coupon release, karma/spin clawback and '
        + 'customer email have NOT run. Needs manual repair.';
      console.error(message);
      Sentry.captureMessage(message, 'error');
    }
  }
}

export default new CancellationService();
