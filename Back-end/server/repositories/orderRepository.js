import { CORRECTION_ELIGIBLE_ORDER_STATUSES, CORRECTION_STATUS } from '../config/priceCorrection.js';
import mongoose from 'mongoose';
import BaseRepository from './baseRepository.js';
import Order from '../models/Order.js';
import userRepository from './userRepository.js';
import { istRange, readSummary, summaryPipeline } from '../utils/listQuery.js';

/**
 * "This array is still exactly N long" — as a compare-and-set condition that also works
 * on documents written before the field existed.
 *
 * ⚠️ `{ field: { $size: 0 } }` does NOT match a document that LACKS the field. Every
 * order written before `cancellations` was added to the schema has no such key, so the
 * naive guard matched 0 of 1,599 production orders and the FIRST cancellation on every
 * existing order would have failed with "another cancellation was recorded at the same
 * time". Tests could not see it: `Order.create()` materialises `cancellations: []` from
 * the schema, so the field is always present in a freshly-seeded document.
 *
 * @param {string} field
 * @param {number} expected
 * @returns {object} a query fragment
 */
const arrayUnchanged = (field, expected) => (
  expected === 0
    ? { $or: [{ [field]: { $size: 0 } }, { [field]: { $exists: false } }] }
    : { [field]: { $size: expected } }
);

/**
 * MONEY: the refund fence (Order.refundSeq) as a compare-and-set condition — "no refund
 * has been claimed on this order since I read it". Every claim that draws on the order's
 * capture matches on the value it read WITH the order it computed "what is left" from,
 * and advances it in the same write ($inc), so two refunds computed from one snapshot
 * cannot both commit.
 *
 * `seen` missing counts as 0, and 0 also matches an order written before the field
 * existed (the arrayUnchanged trap above): `{ refundSeq: 0 }` alone would match none.
 * There is no "skip the fence" value on purpose — a caller that forgets to pass it fails
 * closed on any order that has had a refund, instead of quietly racing.
 *
 * @param {number|undefined|null} seen - order.refundSeq as read with the order
 * @returns {object} a query fragment
 */
export const refundFence = (seen) => {
  const n = Number(seen) || 0;
  return n === 0 ? { refundSeq: { $in: [0, null] } } : { refundSeq: n };
};

/** What utils/onTheRoad.js and utils/noExtraPayment.js read, on top of the status and dispatch fields each query selects. */
const ROAD_FIELDS = 'paymentStatus emailUpdatesOptIn roadUpdates estimatedDelivery deliveryNotice.sentAt '
  + 'fulfillmentMetrics.shippedAt trackingEvents.status refundDetails.status refundDetails.refundType '
  + 'returnRequest.status returnRequest.requestedAt shipments.estimatedDelivery shipments.eta.day '
  + 'shipments.etaHistory.from shipments.etaHistory.to shipments.delayNotice.key shipments.delayNotice.day '
  + 'shipments.delayNotice.kind shipments.deliveryNotice.sentAt shipments.trackingSteps.status '
  + 'shipments.courierSync.lastStatus noExtraPaymentAt notifiedStatuses whatsappNotified whatsappOptIn';

class OrderRepository extends BaseRepository {
  constructor() {
    super(Order);
  }

  /**
   * A user's orders, newest first.
   *
   * @param {object} [options]
   * @param {string|null} [options.select=null] - projection. Null means the whole
   *   document, which is what every caller got before and what an un-migrated caller
   *   keeps getting. Opt in to a narrower shape explicitly.
   * @param {boolean} [options.withProducts=true] - join `items.product` for name/images.
   *   The CRM timeline sets this false: it never renders a line item, so the lookup is
   *   pure cost.
   */
  async findByUser(userId, options = {}) {
    const {
      limit = 10,
      skip = 0,
      session = null,
      select = null,
      withProducts = true,
    } = options;
    // .lean() stays TERMINAL: every conditional clause is applied to the query first.
    // Chaining after it works in Mongoose but reads as though lean were just another
    // modifier, and it is the step that stops returning a query you can keep building.
    let q = Order.find({ user: userId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
    if (select) q = q.select(select);
    if (withProducts) q = q.populate('items.product', 'name images');
    if (session) q = q.session(session);
    return q.lean();
  }

  /**
   * The customer's newest ₹0 (free with coupon) order made since `since`, for the
   * double-click guard in orderService.createOrder. Uses the {user, createdAt} index.
   */
  async findRecentFreeOrder(userId, since) {
    return Order.findOne({ user: userId, createdAt: { $gte: since }, 'freeCheckout.confirmedAt': { $exists: true } })
      .sort({ createdAt: -1 })
      .lean();
  }

  async countByUser(userId, session = null) {
    let q = Order.countDocuments({ user: userId });
    if (session) q = q.session(session);
    return q;
  }

  /** How many orders match a team list's query and their total, counted over at most `cap` rows. */
  async listSummary(query, cap) {
    const [row] = await Order.aggregate(summaryPipeline(query, cap, 'totalAmount')).option({ maxTimeMS: 5000 });
    return readSummary(row, cap, true);
  }

  // Full populate for getOrderById — returns lean object (read-only)
  async findWithPopulated(id) {
    return Order.findById(id)
      // wpId + variants (id/wpVariationId) are needed to derive the Meta catalogue
      // content_id per line item (utils/metaCatalogId.js) for CAPI + the order API.
      // The order API strips `variants` before responding (see getOrderById).
      // shippingSize/listedSize/shippingClass: the delivery window on the order page
      // (utils/customerOrderProgress.js → deliveryWindowFor). A few small fields.
      .populate('items.product', 'name images price wpId variants._id variants.wpVariationId shippingSize listedSize shippingClass')
      .populate('user', 'name email phone')
      .populate('payment')
      .lean();
  }

  /**
   * Load a user's own order with product docs populated (savable Mongoose doc).
   * Used by the return flow to snapshot line prices + read Product.returnPolicy.
   *
   * PROJECTED deliberately. An unprojected `populate('items.product')` pulls whole
   * catalogue documents — description, gallery, variants, SEO — for every line, and the
   * return flow reads exactly two fields off them: `name` (for messages) and
   * `returnPolicy` (the non-returnable gate). Line price, quantity and variant all come
   * from the ORDER, which is the record of what was charged. Measured on a realistic
   * 3-line order: 20,070 B → 1,917 B (−90%).
   */
  /** Just what the staff WhatsApp status line needs (services/whatsapp/whatsappStatusService.js). */
  async findForWhatsAppStatus(orderId) {
    return this.model.findById(orderId).select('whatsappOptIn shippingAddress.phone').lean();
  }

  /** Who each order is for — fills message-history rows written before that was stored on the row. */
  findForMessageHistory(orderIds) {
    return this.model.find({ _id: { $in: orderIds } })
      .select('user guestEmail shippingAddress.fullName shippingAddress.phone')
      .lean();
  }

  /** Just what the customer service rating needs (services/orderRatingService.js). */
  async findForRating(orderId) {
    return this.model.findById(orderId).select('status user salesUser source shippingAddress.phone shippingAddress.fullName').lean();
  }

  async findOwnedWithProducts(orderId, userId) {
    return Order.findOne({ _id: orderId, user: userId }).populate('items.product', 'name returnPolicy');
  }

  /**
   * Same savable, product-populated shape as findOwnedWithProducts, but WITHOUT the
   * ownership filter — for an admin recording a return that was handled off-platform.
   * The ownership check is deliberately absent, not forgotten: the caller is behind
   * `protect + admin`, and the orders most likely to be settled over the counter are
   * legacy WooCommerce / guest orders that have no `user` to match on at all.
   */
  async findByIdWithProducts(orderId) {
    // `name` only: the offline path skips the non-returnable gate, so `returnPolicy` is
    // never read. Same measurement as above — 20,070 B → 1,728 B (−91%) on a 3-line order.
    return Order.findById(orderId).populate('items.product', 'name');
  }

  /**
   * An order as a STAFF-raised return needs it: the whole document — parcels,
   * cancellations and workflow lines decide which units are still returnable and where
   * each line came from. No ownership filter: the caller is team staff raising it on the
   * customer's behalf (guest and legacy orders included).
   *
   * NOT populated on purpose: populating `items.product` turns a line whose product has
   * since left the catalogue into `product: null`, and the line would then look like a
   * custom (non-catalogue) line that can never be returned. The caller looks the
   * products up by id instead (productRepository.findReturnPolicies).
   */
  async findForReturn(orderId) {
    return Order.findById(orderId).lean();
  }

  /** The same, for the customer who owns the order (a storefront return). */
  async findOwnedForReturn(orderId, userId) {
    return Order.findOne({ _id: orderId, user: userId }).lean();
  }

  /**
   * Replace the order's one-return summary (the legacy `returnRequest` field older admin
   * views read). Replaced whole, so a previous return's leaves (approvedAt, rejectedReason…)
   * can never be read as this one's.
   */
  async setReturnRequestSummary(orderId, summary) {
    return Order.updateOne({ _id: orderId }, { $set: { returnRequest: summary } });
  }

  /** Mirror the return-request status onto the order summary subdoc. */
  async setReturnRequestStatus(orderId, status) {
    return Order.findByIdAndUpdate(orderId, { 'returnRequest.status': status });
  }

  /**
   * Move the FULFILLMENT axis to `returned` the moment operations approves a return,
   * so the admin Orders column stops reading "Delivered" while a return is in flight.
   *
   * Deliberately NOT routed through orderStatusService.updateOrderStatus(): that path
   * treats `returned` as "the money is back" — it maps paymentStatus → `refunded`,
   * claws back earned karma, releases the coupon, and emails the customer that their
   * order was returned. None of that is true at approval: the goods are still with the
   * customer and the refund amount is decided by hand after inspection. So we move the
   * fulfillment axis ONLY; the payment axis stays `paid` until the real refund lands
   * (returnController.initiateReturnRefund / the refund.* webhook), and the customer
   * already gets the "return approved" email from the return flow.
   *
   * Compare-and-set on `status: 'delivered'` is what makes it idempotent and race-safe:
   * a double-approval, or an order an admin has already moved by hand, matches zero
   * docs and no-ops instead of appending a duplicate history entry.
   *
   * @returns {Promise<boolean>} true when THIS call flipped the order.
   */
  async markReturnedOnReturnApproval(orderId, userId, note = 'Return approved — order marked returned') {
    const res = await Order.updateOne(
      { _id: orderId, status: 'delivered' },
      {
        $set: { status: 'returned' },
        $push: {
          statusHistory: {
            status: 'returned',
            timestamp: new Date(),
            updatedBy: userId,
            reason: 'return_completed',
            notes: note,
          },
        },
      }
    );
    return res.modifiedCount === 1;
  }

  /**
   * Undo the approval-time flip above when the return does NOT go through (failed
   * inspection, or the customer withdrew an approved request) — the order was in fact
   * delivered and kept, so it must not be stranded in the terminal `returned` state.
   *
   * Guarded on `status: 'returned'` AND a payment axis that hasn't been refunded, so a
   * return that already paid money back can never be walked backwards by a late call.
   *
   * @returns {Promise<boolean>} true when THIS call reverted the order.
   */
  async revertReturnToDelivered(orderId, userId, note = 'Return did not complete — order restored to delivered') {
    const res = await Order.updateOne(
      { _id: orderId, status: 'returned', paymentStatus: { $ne: 'refunded' }, 'refundDetails.status': { $ne: 'completed' } },
      {
        $set: { status: 'delivered' },
        $push: {
          statusHistory: {
            status: 'delivered',
            timestamp: new Date(),
            updatedBy: userId,
            reason: 'customer_received',
            notes: note,
          },
        },
      }
    );
    return res.modifiedCount === 1;
  }

  /**
   * Resolve an order by the Razorpay refund id we stored at initiation. Fallback path
   * for the refund webhook when notes.orderId is absent.
   */
  async findOneByRefundId(refundId, session = null) {
    let q = Order.findOne({ 'refundDetails.transactionId': refundId });
    if (session) q = q.session(session);
    return q;
  }

  /**
   * Atomically claim a cancelled, paid order's refund for processing. Compare-and-set is
   * the serialization point that makes refund initiation idempotent under a double-click
   * or concurrent admin requests: only the first caller transitions the order into
   * `processing` and gets `true`; every racing caller gets `false` and must not call the
   * gateway.
   *
   * The match also accepts an order with NO refundDetails (legacy / WooCommerce-imported
   * orders cancelled before the auto-flag existed), stamping a full-refund record so those
   * are refundable too — never a `processing`/`completed` order.
   *
   * @param {Object} order - Hydrated order (needs _id + totalAmount for a fresh record)
   * @param {string} userId - Admin performing the refund
   */
  async markRefundProcessing(order, userId, session = null) {
    const res = await Order.updateOne(
      {
        _id: order._id,
        status: 'cancelled',
        paymentStatus: 'paid',
        // The refund fence, read from the SAME order the caller computed the cap from.
        ...refundFence(order.refundSeq),
        $or: [
          { 'refundDetails.status': { $in: ['pending', 'failed'] } },
          { refundDetails: { $exists: false } },
          { 'refundDetails.status': { $exists: false } }
        ]
      },
      {
        $set: {
          'refundDetails.amount': order.refundDetails?.amount ?? order.totalAmount,
          'refundDetails.refundType': order.refundDetails?.refundType || 'full',
          'refundDetails.refundMethod': order.refundDetails?.refundMethod || 'original_payment',
          'refundDetails.requestedAt': order.refundDetails?.requestedAt || new Date(),
          'refundDetails.status': 'processing',
          'refundDetails.processedBy': userId,
          'refundDetails.failureReason': null,
          // Re-arm the once-only Payment.refundAmount claim for this fresh attempt.
          'refundDetails.paymentRecorded': false,
          // Drop any note left by a PRIOR return refund that mirrored itself onto this
          // subdoc. refundMathService.remainingRefundable treats a "Return <id>" note as
          // "already counted via the ReturnRequest", so a stale one surviving into a
          // genuine cancellation refund would hide that refund from the running total.
          'refundDetails.notes': null,
          // Clear any id/timestamp from a prior attempt so a late webhook for the OLD
          // refund can't be mis-attributed to this new one (the mismatch guard in
          // applyRefundWebhook rejects a webhook whose id ≠ the freshly stored one).
          'refundDetails.transactionId': null,
          'refundDetails.processedAt': null
        },
        $inc: { refundSeq: 1 },
      },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Record the outcome of a gateway refund call WITHOUT a read-modify-write. Conditioning
   * the update on `refundDetails.status === 'processing'` makes it a no-op if a concurrent
   * refund.processed/failed webhook already advanced the order to a terminal state, so the
   * controller can never clobber the webhook (or vice-versa).
   *
   * @param {string} orderId
   * @param {Object} opts
   * @param {string} opts.refundId   - Razorpay refund id to stamp
   * @param {boolean} opts.completed - true when the gateway already returned `processed`
   *                                   (instant speed); false leaves it `processing` for the
   *                                   webhook to complete.
   */
  async recordRefundResult(orderId, { refundId, completed }, session = null) {
    const set = { 'refundDetails.transactionId': refundId };
    if (completed) {
      set['refundDetails.status'] = 'completed';
      set['refundDetails.processedAt'] = new Date();
      set['paymentStatus'] = 'refunded';
    }
    const res = await Order.updateOne(
      { _id: orderId, 'refundDetails.status': 'processing' },
      { $set: set },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Flag an in-flight refund as failed (gateway threw). Conditional on `processing` for the
   * same anti-clobber reason as recordRefundResult; an admin can retry from the button.
   */
  /**
   * Atomically claim the cumulative Payment.refundAmount write for this order, once.
   * Twin of returnRequestRepository.claimPaymentRecord — see there for why the $inc
   * needs a claim at all (controller racing its own refund.processed webhook).
   */
  async claimRefundPaymentRecord(orderId, session = null) {
    const res = await Order.updateOne(
      { _id: orderId, 'refundDetails.paymentRecorded': { $ne: true } },
      { $set: { 'refundDetails.paymentRecorded': true } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  async markRefundFailed(orderId, reason, session = null) {
    const res = await Order.updateOne(
      { _id: orderId, 'refundDetails.status': 'processing' },
      { $set: { 'refundDetails.status': 'failed', 'refundDetails.failureReason': reason } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Record a whole-order refund that was settled OUTSIDE the gateway — cash at the
   * counter, NEFT, UPI, cheque, or a refund an admin issued by hand in the Razorpay
   * dashboard (which writes nothing here, because its webhook resolves to no order).
   *
   * ⚠️ CLAIM AND RESULT IN ONE WRITE, unlike the gateway path's
   * markRefundProcessing → recordRefundResult pair. The gateway path needs two because
   * something fallible happens between them; here the money moved BEFORE the request
   * arrived, so there is nothing to fail in the middle and a `processing` state would
   * only be a window in which a crash strands the record. One compare-and-set is still
   * the serialization point: two admins submitting together, only one matches.
   *
   * Accepts the same claimable states as markRefundProcessing — including an order with
   * no refundDetails at all, which is the legacy/imported case offline recording exists
   * for — and never an order already `processing` or `completed`.
   *
   * @param {string} orderId
   * @param {Object} opts
   * @param {number} opts.amount          - rupees, already capped against headroom by the caller
   * @param {string} opts.refundType      - 'full' | 'partial'
   * @param {string} opts.offlineMethod   - cash | bank_transfer | upi | cheque | other
   * @param {string} opts.offlineReference
   * @param {Date}   opts.paidAt
   * @param {string} opts.userId
   * @param {boolean} opts.markRefunded - flip paymentStatus in this SAME write when the
   *   payout covers the order. Set here rather than as a follow-up step for the reason
   *   recordRefundResult does it: the payment axis and the refund record must never be
   *   observable in disagreement, and no webhook is coming to reconcile them.
   * @returns {Promise<boolean>} true only for the caller that won the claim
   */
  async markRefundOfflineCompleted(orderId, opts, session = null) {
    const {
      amount, refundType, offlineMethod, offlineReference, paidAt, userId, markRefunded, refundSeq,
    } = opts;
    const now = new Date();
    const res = await Order.updateOne(
      {
        _id: orderId,
        status: 'cancelled',
        paymentStatus: 'paid',
        ...refundFence(refundSeq),
        $or: [
          { 'refundDetails.status': { $in: ['pending', 'failed'] } },
          { refundDetails: { $exists: false } },
          { 'refundDetails.status': { $exists: false } }
        ]
      },
      {
        $set: {
          'refundDetails.amount': amount,
          'refundDetails.refundType': refundType,
          'refundDetails.refundMethod': 'offline',
          'refundDetails.requestedAt': now,
          'refundDetails.status': 'completed',
          'refundDetails.processedBy': userId,
          'refundDetails.processedAt': now,
          'refundDetails.offlineMethod': offlineMethod,
          'refundDetails.offlineReference': offlineReference,
          'refundDetails.paidAt': paidAt,
          'refundDetails.offlineRecordedAt': now,
          'refundDetails.offlineRecordedBy': userId,
          'refundDetails.failureReason': null,
          // Re-arm the once-only Payment.refundAmount claim, exactly as the gateway
          // claim does: this is a fresh payout to account for.
          'refundDetails.paymentRecorded': false,
          // Same reason markRefundProcessing clears these — see there.
          'refundDetails.notes': null,
          'refundDetails.transactionId': null,
          ...(markRefunded ? { paymentStatus: 'refunded' } : {})
        },
        /*
          Wipe the previous cycle's reversal stamp. Without this, an order that was
          marked → reverted → marked again would still carry `revertedAt` from cycle
          one and read, to anyone looking at the document, as though the refund standing
          against it had been withdrawn.
        */
        $unset: {
          'refundDetails.revertedAt': '',
          'refundDetails.revertedBy': '',
          'refundDetails.revertReason': '',
          'refundDetails.affiliateClawbackPaise': '',
          'refundDetails.paymentRecordedPaise': '',
          'refundDetails.ltvDecrementedPaise': ''
        },
        $inc: { refundSeq: 1 },
      },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Withdraw an offline refund record an admin says was a mistake, putting the order
   * back to "refund due".
   *
   * ⚠️ `refundMethod: 'offline'` IS THE WHOLE SAFETY GATE. Money that genuinely left
   * through Razorpay cannot be un-refunded by writing fields, so a gateway refund must
   * never match here — if it did, the order would read "not refunded" with the money
   * actually gone, and the next admin to look at it would refund it a second time.
   * `transactionId` being absent is asserted alongside as belt and braces: the offline
   * path never sets it and the gateway path always does.
   *
   * Matching on `completed` + `offline` (rather than on a `revertedAt` sentinel) is what
   * makes repeated mark → revert → mark cycles work: after this write the status is
   * `pending`, so a second revert finds nothing to claim.
   *
   * The record's own offline fields are cleared because markRefundProcessing CARRIES
   * FORWARD `refundDetails.refundMethod` when it claims — leave it as `offline` and the
   * next genuine Razorpay refund on this order would be filed as an offline payout.
   *
   * @returns {Promise<Object|null>} the pre-update order (so the caller can read the
   *   amount and affiliateClawbackPaise it must now reverse), or null if not claimable.
   */
  async claimRefundRevert(orderId, { userId, reason }, session = null) {
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        'refundDetails.status': 'completed',
        'refundDetails.refundMethod': 'offline',
        $or: [
          { 'refundDetails.transactionId': { $exists: false } },
          { 'refundDetails.transactionId': null }
        ],
        /*
          NOT a return's mirror. A return refund also writes `refundMethod: 'offline'`
          onto this same subdoc, tagged with a `Return <id>` note — the marker
          refundMathService.remainingRefundable keys off. Without this clause the
          whole-order revert would silently withdraw a RETURN's refund record, leaving
          the ReturnRequest (which is the authoritative record) saying `completed` while
          the order said `pending`. Returns are reverted through their own endpoint.
        */
        $nor: [{ 'refundDetails.notes': { $regex: '^Return ' } }]
      },
      /*
        An aggregation pipeline, not a plain update, so the payment axis moves back in
        the SAME atomic write.

        It used to be a best-effort follow-up step, and that was a trap: a full offline
        refund sets `paymentStatus: 'refunded'`, and BOTH refund entry points
        (markRefundProcessing and markRefundOfflineCompleted) require `paid`. So if the
        follow-up failed, the order was left advertising a refund button that every path
        behind it would refuse — unreachable without a manual database edit. Caught by
        the mark → revert → mark test, which could not pass until this moved in here.

        Conditional on refundType so a PARTIAL record, which never moved the axis, does
        not resurrect an order something else legitimately marked refunded.
      */
      [
        {
          $set: {
            'refundDetails.status': 'pending',
            'refundDetails.refundMethod': 'original_payment',
            'refundDetails.revertedAt': new Date(),
            'refundDetails.revertedBy': userId,
            'refundDetails.revertReason': reason,
            'refundDetails.processedAt': null,
            // Re-arm so a subsequent genuine refund can record against the payment row.
            'refundDetails.paymentRecorded': false,
            paymentStatus: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$paymentStatus', 'refunded'] },
                    { $eq: ['$refundDetails.refundType', 'full'] }
                  ]
                },
                'paid',
                '$paymentStatus'
              ]
            }
          }
        },
        {
          $unset: [
            'refundDetails.offlineMethod',
            'refundDetails.offlineReference',
            'refundDetails.paidAt',
            'refundDetails.offlineRecordedAt',
            'refundDetails.offlineRecordedBy',
            /*
              The applied-amount record goes too. It describes what THIS cycle's effects
              moved; leaving it behind would let a later mark whose effects FAIL inherit
              these figures, and the revert after that would reverse money the second
              mark never applied.
            */
            'refundDetails.affiliateClawbackPaise',
            'refundDetails.paymentRecordedPaise',
            'refundDetails.ltvDecrementedPaise'
          ]
        }
      ],
      // `before` so the caller gets the amount and clawback figure this refund recorded —
      // they are cleared/needed for the inverse side effects it is about to run.
      { new: false, updatePipeline: true, ...(session && { session }) }
    );
  }

  /**
   * Remove the order's refund SUMMARY when the refund it described has been withdrawn.
   *
   * Guarded on the `Return <id>` note so it can only ever clear the mirror of the return
   * being reverted — an order can carry several returns and this single subdoc holds only
   * the most recent, so an unguarded clear would erase a different return's summary.
   *
   * ⚠️ UNSET, NOT `status: 'pending'`. `pending` plus a surviving `requestedAt` is exactly
   * what findWithRefunds treats as an actionable refund, so a reverted return left a
   * DELIVERED order sitting in /admin/refunds as a refund owed — where every action
   * (Process Refund, Mark offline) 400s on `status !== 'cancelled'`. Permanently stuck,
   * un-actionable and un-dismissable. Clearing the subdoc also drops the offline fields,
   * so the whole-order Revert control cannot appear against a withdrawn return mirror.
   */
  async clearRefundMirror(orderId, notesMarker, session = null) {
    const res = await Order.updateOne(
      { _id: orderId, 'refundDetails.notes': notesMarker },
      { $unset: { refundDetails: '' } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Persist what an offline refund's side effects ACTUALLY applied, in paise.
   *
   * Written only on the success path, so a revert reverses exactly what was added. The
   * claim flags cannot serve this purpose — see models/shared/offlineRefundFields.js.
   *
   * @param {object} applied - any of affiliateClawbackPaise / paymentRecordedPaise /
   *   ltvDecrementedPaise. Keys omitted are left untouched.
   */
  async setRefundAppliedAmounts(orderId, applied = {}, session = null) {
    const set = {};
    for (const key of ['affiliateClawbackPaise', 'paymentRecordedPaise', 'ltvDecrementedPaise']) {
      if (applied[key] !== undefined) set[`refundDetails.${key}`] = applied[key];
    }
    if (!Object.keys(set).length) return false;

    const res = await Order.updateOne(
      { _id: orderId },
      { $set: set },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Drop a status-email idempotency stamp so the event can be notified again.
   *
   * Used when reverting a refund: `notifiedStatuses` carries `'refunded'` once the
   * customer has been told, and that stamp is what stops a duplicate. Leave it and the
   * customer would never be emailed about the REAL refund when it later goes out.
   */
  /**
   * Record that a status email went out. `$addToSet`, not a whole-array save: the
   * notification worker runs several jobs at once, and two emails for the same order
   * (a cancellation and its refund-started email, say) each saving the array they
   * read would drop the other's stamp — and a dropped stamp is a duplicate email the
   * next time that job runs.
   */
  async addNotifiedStatus(orderId, key) {
    const res = await Order.updateOne({ _id: orderId }, { $addToSet: { notifiedStatuses: key } });
    return res.modifiedCount === 1;
  }

  /**
   * Claim one "on the road" email BEFORE sending, so a crash or a second worker can never
   * send it twice. Lands only when none of `keys` was used AND `roadUpdates` still has
   * the `seen` entries the caller decided from (its next slot is empty).
   * @param {{ entries: Array<{parcel: string, n: number, last?: boolean}>, keys: string[], at: Date, seen: number }} claim
   * @returns {Promise<boolean>} true when this caller claimed it
   */
  async claimRoadUpdate(orderId, { entries, keys, at, seen }) {
    const rows = entries.map(({ parcel, n, last }) => ({ parcel, n, at, ...(last ? { last: true } : {}) }));
    const res = await Order.updateOne(
      {
        _id: orderId,
        status: { $in: ['processing', 'shipped'] },
        notifiedStatuses: { $nin: keys },
        [`roadUpdates.${seen}`]: { $exists: false },
      },
      { $addToSet: { notifiedStatuses: { $each: keys } }, $push: { roadUpdates: { $each: rows } } },
    );
    return res.modifiedCount === 1;
  }

  /** Give a claim back after the provider refused, so a retry can send it. */
  async releaseRoadUpdate(orderId, { entries, keys, at }) {
    await Order.updateOne({ _id: orderId }, {
      $pull: {
        notifiedStatuses: { $in: keys },
        roadUpdates: { at, parcel: { $in: entries.map((e) => e.parcel) } },
      },
    });
  }

  /**
   * Claim the "please do not pay the delivery agent" email BEFORE sending: of several
   * workers exactly one gets `true`. Lands only while the order is still moving.
   * @returns {Promise<boolean>}
   */
  async claimNoExtraPayment(orderId, key, at) {
    const res = await Order.updateOne(
      { _id: orderId, status: { $in: ['processing', 'shipped'] }, notifiedStatuses: { $ne: key } },
      { $addToSet: { notifiedStatuses: key }, $set: { noExtraPaymentAt: at } },
    );
    return res.modifiedCount === 1;
  }

  /** Give that claim back after the provider refused, so a retry can send it. */
  async releaseNoExtraPayment(orderId, key) {
    await Order.updateOne({ _id: orderId }, { $pull: { notifiedStatuses: key }, $unset: { noExtraPaymentAt: '' } });
  }

  /**
   * Claim a WhatsApp notification key BEFORE sending. Atomic: of two workers racing on
   * the same event, exactly one sees `true` and sends. Separate from notifiedStatuses
   * (the email stamp) so the two channels never suppress each other.
   * @returns {Promise<boolean>} true when this caller claimed the key
   */
  async claimWhatsAppNotified(orderId, key) {
    const res = await Order.updateOne(
      { _id: orderId, whatsappNotified: { $ne: key } },
      { $addToSet: { whatsappNotified: key } },
    );
    return res.modifiedCount === 1;
  }

  /** Give a claimed WhatsApp key back after a send failed, so the retry can send. */
  async releaseWhatsAppNotified(orderId, key) {
    await Order.updateOne({ _id: orderId }, { $pull: { whatsappNotified: key } });
  }

  async clearNotifiedStatus(orderId, key, session = null) {
    const res = await Order.updateOne(
      { _id: orderId },
      { $pull: { notifiedStatuses: key } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * The fields that say how much of an order's money has gone back — and nothing else.
   * Read by orderPaymentStatusService.
   */
  async findRefundPictureById(orderId) {
    return Order.findById(orderId)
      .select('paymentStatus totalAmount gatewayOffer cancellations._id cancellations.refund refundDetails priceCorrections')
      .lean();
  }

  /**
   * Move the payment axis between `paid` and `refunded`, compare-and-set on the status
   * the caller read. A racing caller (a webhook beside an admin press) loses cleanly.
   */
  async movePaymentStatus(orderId, from, to) {
    if (!['paid', 'refunded'].includes(from) || !['paid', 'refunded'].includes(to) || from === to) return false;
    const res = await Order.updateOne({ _id: orderId, paymentStatus: from }, { $set: { paymentStatus: to } });
    return res.modifiedCount === 1;
  }

  /**
   * Move the payment axis back to `paid` after an offline refund record is withdrawn.
   * Conditional on it currently being `refunded` so this can never resurrect an order
   * that was moved on by something else.
   */
  async restorePaidAfterRevert(orderId, session = null) {
    const res = await Order.updateOne(
      { _id: orderId, paymentStatus: 'refunded' },
      { $set: { paymentStatus: 'paid' } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Append a failed payment attempt, once per Razorpay payment id, keeping only the
   * newest `cap` entries. The id check lives in the filter, so the check-and-push is a
   * single atomic update: a replayed or concurrent `payment.failed` adds nothing.
   * Matches on _id, so no new index. Returns true when an entry was added.
   */
  /**
   * Mark an UNPAID order's payment as failed / cancelled — in one conditional write.
   *
   * The old read → set → save let a capture that landed in between be overwritten:
   * save() writes the changed path, so `paymentStatus: 'paid'` became 'failed' on an
   * order the webhook had just moved to processing. The filter re-checks "still
   * awaiting payment and not paid" at write time, so a late failure is a no-op.
   *
   * @param {string} orderId
   * @param {'failed'|'cancelled'} paymentStatus
   * @param {object} [historyEntry] pushed onto statusHistory in the same write
   * @returns {Promise<object|null>} the updated order, or null when it was paid/moved on
   */
  async markPaymentUnsuccessfulIfUnpaid(orderId, paymentStatus, historyEntry = null) {
    const update = { $set: { paymentStatus } };
    if (historyEntry) update.$push = { statusHistory: historyEntry };
    return Order.findOneAndUpdate(
      { _id: orderId, status: 'awaiting_payment', paymentStatus: { $ne: 'paid' } },
      update,
      { new: true },
    );
  }

  async recordPaymentAttempt(orderId, attempt, cap) {
    const res = await Order.updateOne(
      { _id: orderId, 'paymentAttempts.razorpayPaymentId': { $ne: attempt.razorpayPaymentId } },
      { $push: { paymentAttempts: { $each: [attempt], $slice: -cap } } }
    );
    return res.modifiedCount === 1;
  }

  /**
   * The admin refunds queue: orders with a refund recorded, due, or in flight.
   *
   * ⚠️ BOUNDED AND CURSOR-PAGINATED (2026-09 optimisation pass). It previously returned
   * EVERY matching order as a full hydrated document with the user populated, and the
   * screen filtered them in the browser. Measured on 2,000 queued orders: 322 ms and
   * 5.2 MB of JSON for 2,000 documents, against 6.1 ms and 17 KB for one bounded,
   * projected page — ~53x faster, ~300x smaller.
   *
   * The unbounded form was also a latent outage, not just slow. `explain` shows a
   * collection scan feeding an in-memory SORT (docsExamined 2,000, keysExamined 0), and
   * MongoDB aborts a blocking sort above 32 MB — so at roughly 12,000 queued orders the
   * screen would stop loading entirely rather than merely getting slower.
   *
   * ── WHY THE CURSOR IS (createdAt, _id) ────────────────────────────────────────────
   * Not `refundDetails.requestedAt`, the field this used to sort by, for two reasons:
   *   1. Legacy/imported orders have no `requestedAt` at all, and `$lt: <Date>` does not
   *      match a missing field (MongoDB brackets comparisons by type). Paginating on it
   *      would make exactly those rows — the ones offline recording exists for —
   *      unreachable past page one.
   *   2. `createdAt` is IMMUTABLE, so a row cannot move between pages while an admin
   *      pages through. A mutable sort key lets a row being edited jump backwards and be
   *      served twice, or jump forwards and be skipped.
   * `_id` breaks ties, so the ordering is total and the keyset needs no offset.
   *
   * NO INDEX IS ADDED HERE. The measured win is entirely from bounding and projecting;
   * there is no evidence yet that the scan itself is the bottleneck at the collection's
   * real size, and `autoIndex` is off in production so an index would need its own
   * migration. If this queue ever grows past a few thousand rows, re-measure with
   * `explain` first — that is the measurement that would justify one.
   *
   * @param {string} statusFilter - 'all' | pending | processing | completed | failed
   * @param {object} [opts]
   * @param {string} [opts.search]  - order-id fragment or buyer name/email/phone
   * @param {number} [opts.limit]   - page size, clamped to 1..100
   * @param {object} [opts.cursor]  - { createdAt, id } from the previous page
   * @param {string} [opts.from]    - YYYY-MM-DD, India time: orders placed on or after
   * @param {string} [opts.to]      - YYYY-MM-DD, India time: orders placed on or before
   * @param {string} [opts.sort]    - 'oldest' (waiting longest first); anything else newest
   * @returns {Promise<{orders: object[], nextCursor: object|null}>}
   */
  async findWithRefunds(statusFilter, opts = {}) {
    const { search = '', limit: rawLimit = 50, cursor = null, session = null, from = '', to = '', sort = 'newest' } = opts;
    const dir = sort === 'oldest' ? 1 : -1;
    const limit = Math.min(Math.max(Number(rawLimit) || 50, 1), 100);

    // Legacy / WooCommerce-imported orders cancelled while paid never got a refundDetails
    // subdoc but are still refundable — surface them as effectively 'pending' so they're
    // actionable from the refunds screen, not just the order detail page.
    const legacyDue = {
      status: 'cancelled',
      paymentStatus: 'paid',
      'refundDetails.status': { $exists: false },
      /*
        NOT an order cancelled line by line. Its money lives in `cancellations[].refund`
        (the lane below, one row per cancellation); listing it here offered a whole-order
        "Process Refund" for the full total that processRefund refuses with a 409.
      */
      'cancellations.0': { $exists: false }
    };

    /*
      Per-line cancellation refunds. `not_applicable` (unpaid order, ₹0 line) is never
      listed — nothing is owed. `repairDue` catches an order the old whole-order admin
      cancel left with live lines and no refund record (cancellationService.
      needsRefundRepair); the query cannot see "live lines", so it over-matches and
      getRefunds emits a row only when the repair is really needed.
    */
    const LISTED_CX = ['pending', 'processing', 'completed', 'failed'];
    const repairDue = {
      status: 'cancelled',
      paymentStatus: 'paid',
      'cancellations.0': { $exists: true },
      'refundDetails.requestedAt': { $exists: false }
    };

    // A *real* refund is always stamped with `refundDetails.requestedAt` at write
    // time. Requiring it excludes phantom subdocs (the removed `status: 'pending'`
    // schema default left every order with an empty refundDetails), so the queue is
    // correct even before the cleanup migration has run.
    const realRefund = { 'refundDetails.requestedAt': { $exists: true } };

    let base;
    if (statusFilter && statusFilter !== 'all') {
      const cxLane = { 'cancellations.refund.status': statusFilter };
      base = statusFilter === 'pending'
        ? { $or: [{ ...realRefund, 'refundDetails.status': 'pending' }, legacyDue, cxLane, repairDue] }
        : { $or: [{ ...realRefund, 'refundDetails.status': statusFilter }, cxLane] };
    } else {
      base = { $or: [realRefund, legacyDue, { 'cancellations.refund.status': { $in: LISTED_CX } }, repairDue] };
    }

    // Every additional predicate is $and-ed on, never merged into `base` — the status
    // branches above already own a top-level `$or`, and a second one would silently
    // replace it and widen the queue to rows the admin filtered out.
    const clauses = [base];

    if (search) {
      clauses.push({ $or: await this._refundSearchLanes(search) });
    }

    // The day the order was placed — a narrowing only; it never changes which lane a row is in.
    const placed = istRange(from, to);
    if (placed) clauses.push({ createdAt: placed });

    /*
      Keyset page predicate for the (createdAt, _id) sort: strictly past the cursor, or
      the same instant with a further id — older for newest-first, newer for oldest-first.
      No `skip`, so cost does not grow with depth.
    */
    if (cursor?.createdAt && cursor?.id) {
      const at = new Date(cursor.createdAt);
      const id = new mongoose.Types.ObjectId(String(cursor.id));
      const op = dir < 0 ? '$lt' : '$gt';
      clauses.push({
        $or: [
          { createdAt: { [op]: at } },
          { createdAt: at, _id: { [op]: id } },
        ],
      });
    }

    const query = clauses.length === 1 ? clauses[0] : { $and: clauses };

    let q = Order.find(query)
      /*
        Exactly the fields getRefunds maps into a row. A projection this tight can only
        stay correct while it carries everything the mapper reads — the contract is
        pinned by tests/unit/repositories/refundsQueue.test.js against a real database,
        because a mocked repository returns whatever the test hands it and would never
        notice a field going missing.
      */
      // status/paymentStatus/items/cancellations/shipments: the per-line rows, and the
      // live-lines check behind the repair row (remainingCancellable reads all three).
      .select('totalAmount createdAt updatedAt refundDetails user status paymentStatus '
        + 'items._id items.name items.variantLabel items.quantity cancellations shipments.status shipments.lines '
        // The Procurement head's refunds list names the order and a guest customer.
        + 'wpId shippingAddress.fullName')
      .populate('user', 'name email')
      .sort({ createdAt: dir, _id: dir })
      // One extra row is the "is there another page?" probe — cheaper and race-free
      // compared with a separate countDocuments.
      .limit(limit + 1)
      .lean();
    if (session) q = q.session(session);

    const rows = await q;
    const hasMore = rows.length > limit;
    const orders = hasMore ? rows.slice(0, limit) : rows;
    const last = orders[orders.length - 1];

    return {
      orders,
      nextCursor: hasMore && last
        ? { createdAt: last.createdAt, id: String(last._id) }
        : null,
    };
  }

  /** A page of orders as payment records (services/customerMoneyService.js): no contact details. */
  moneyPage = (query, { sort, limit }) => Order.find(query)
    .select('wpId shippingAddress.fullName user totalAmount gatewayOffer paymentStatus paidAt listDate createdAt offlinePayment paymentVerification bankTransferPendingAt freeCheckout')
    .populate('user', 'name')
    .sort(sort).limit(limit).lean();

  /**
   * Search lanes for the refunds queue.
   *
   * Deliberately the SAME two lanes the admin orders list uses (order-id fragment, and
   * buyer resolved through userRepository.findIdsByNameOrEmail) rather than a second
   * search implementation — an admin who searches "Priya" in two admin screens must not
   * get two different answers.
   *
   * This moved off the client in the same change that bounded the query. It had to:
   * the screen filtered the full result set in the browser, which only worked because
   * every row was loaded, so bounding alone would have quietly reduced search to
   * "search within the first page".
   */
  async _refundSearchLanes(term) {
    const or = [];

    /*
      Orders have no separate order number — the admin table renders the last 8 hex
      chars of `_id` behind a '#'. So the value an admin copies off the screen arrives
      as "#7f3a91b2"; strip the display prefix or the id lane silently never matches.
      Same normalisation as getAllOrdersAdmin's `orderIdTerm`.
    */
    const idTerm = String(term).replace(/^#+/, '').replace(/\s+/g, '');
    if (mongoose.Types.ObjectId.isValid(idTerm) && idTerm.length === 24) {
      or.push({ _id: new mongoose.Types.ObjectId(idTerm) });
    } else if (/^[a-fA-F0-9]+$/.test(idTerm)) {
      or.push({ $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${idTerm}$`, options: 'i' } } });
    }

    const userIds = await userRepository.findIdsByNameOrEmail(term);
    if (userIds.length > 0) or.push({ user: { $in: userIds } });

    // Never return an empty $or — MongoDB rejects it. An unmatchable clause makes a
    // search that matches nothing return nothing, rather than everything.
    return or.length ? or : [{ _id: null }];
  }


  /**
   * Order ids for an order number as staff type it (Sprocket's order lookup):
   * "#5ADAB5BF", "AB-5ADAB5BF", "5adab5bf" (last hex chars of the id, as every
   * panel shows it), a full 24-char id, or "#10234" (a migrated WooCommerce
   * order's wpId). Newest first, at most `limit`. A hex fragment shorter than 6
   * characters is refused — it would match half the collection.
   *
   * Same id lane as the admin orders search (getAllOrdersAdmin / _refundSearchLanes),
   * so both answer the same order. Only ids come back: the caller opens each one
   * through the permission-checked service.
   */
  async findIdsByNumber(term, limit = 3) {
    const raw = String(term ?? '').trim().replace(/^#+/, '').replace(/^AB-/i, '').replace(/\s+/g, '');
    if (!raw) return [];
    const suffix = /^[a-fA-F0-9]{6,23}$/.test(raw)
      ? { $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${raw}$`, options: 'i' } } }
      : null;
    let filter;
    if (mongoose.Types.ObjectId.isValid(raw) && raw.length === 24) filter = { _id: new mongoose.Types.ObjectId(raw) };
    // All digits: a WooCommerce number, or an id ending that happens to have no letters.
    else if (/^\d{1,9}$/.test(raw)) filter = suffix ? { $or: [{ wpId: Number(raw) }, suffix] } : { wpId: Number(raw) };
    else if (suffix) filter = suffix;
    else return [];
    const rows = await Order.find(filter).sort({ createdAt: -1 }).limit(Math.min(Math.max(limit, 1), 5)).select({ _id: 1 }).lean();
    return rows.map((r) => r._id);
  }

  /**
   * The newest orders whose DELIVERY phone is exactly this number — the customer
   * WhatsApp assistant's "where is my order?" (services/rexa/tools.js). The match is
   * the whole point: an order is only ever read for the number that is messaging us.
   *
   * Exact match on the spellings a phone is stored in (10 digits, +91…, 91…, 0…),
   * so it uses the `order_shipping_phone` index — no regex, no scan. A number saved
   * with spaces or dashes is not found; the assistant then hands over to a person,
   * which is the safe side to fail on.
   *
   * Only what a customer may be told comes back: no address, email, payment ids or
   * amounts. Lean, bounded.
   *
   * @param {string} e164 - "+91XXXXXXXXXX"
   * @param {number} [limit]
   */
  /**
   * A caller's orders, for staff (the Calls page and a lead's calls): the newest
   * orders whose delivery phone is this number. Same exact-match spellings and the same
   * `order_shipping_phone` index as findForDeliveryPhone; staff see the name and total.
   * @param {string} digits10 - 10 significant digits (utils/identity.js normalizePhone)
   */
  async findForCallerPhone(digits10, limit = 5) {
    const national = String(digits10 ?? '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(national)) return [];
    const spellings = [national, `+91${national}`, `91${national}`, `0${national}`, `+91 ${national}`];
    return Order.find({ 'shippingAddress.phone': { $in: spellings } })
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 10))
      .select({ status: 1, createdAt: 1, totalAmount: 1, 'shippingAddress.fullName': 1 })
      .maxTimeMS(5000)
      .lean();
  }

  async findForDeliveryPhone(e164, limit = 3) {
    const national = String(e164 ?? '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(national)) return [];
    const spellings = [national, `+91${national}`, `91${national}`, `0${national}`, `+91 ${national}`];
    return Order.find({ 'shippingAddress.phone': { $in: spellings } })
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 5))
      .select({
        status: 1, paymentStatus: 1, createdAt: 1, estimatedDelivery: 1, deliveredAt: 1,
        trackingNumber: 1, 'carrier.name': 1,
        'items.name': 1, 'items.quantity': 1,
        'shipments.sequence': 1, 'shipments.status': 1, 'shipments.trackingNumber': 1,
        'shipments.carrier.name': 1, 'shipments.shippedAt': 1, 'shipments.deliveredAt': 1,
        'shipments.estimatedDelivery': 1,
      })
      .lean();
  }

  /**
   * The line items of the given orders, for the GTM leads sheet ("which product
   * did they leave at checkout?"). One query by _id; lean; only what the card
   * shows. Map of order id → items.
   */
  /**
   * The orders behind checkout-rescue attempts: what the queue needs to judge them
   * (website or sales, consent, still unpaid) and what a fresh order copies (lines,
   * address, contact). Bounded by the caller (one page of the queue).
   */
  async findRescueSources(ids) {
    if (!ids?.length) return new Map();
    const rows = await Order.find({ _id: { $in: ids } })
      .select('source salesUser user guestEmail status paymentStatus whatsappOptIn totalAmount createdAt shippingAddress '
        + 'items.product items.variantId items.quantity items.name items.variantLabel items.custom')
      .populate('user', 'name email phone')
      .lean();
    return new Map(rows.map((o) => [String(o._id), o]));
  }

  /**
   * Which of these customers have paid for ANY order since their attempt? `phones` =
   * { tenDigits → { since, spellings[] } }; `userIds` = { tenDigits → [userId] }.
   * Matched on the delivery phone (every stored spelling) or the customer's account.
   * Returns the set of 10-digit numbers that have paid. Two bounded, indexed reads
   * (order_shipping_phone; user + createdAt).
   */
  async paidSinceByPhone({ phones, userIds }) {
    const paid = new Set();
    const entries = Object.entries(phones);
    if (!entries.length) return paid;
    const oldest = new Date(Math.min(...entries.map(([, v]) => new Date(v.since).getTime())));
    const spellingToPhone = new Map();
    for (const [ten, v] of entries) for (const sp of v.spellings) spellingToPhone.set(sp, ten);
    const userToPhone = new Map();
    for (const [ten, ids] of Object.entries(userIds || {})) for (const id of ids) userToPhone.set(String(id), ten);
    const PAID = { paymentStatus: { $in: ['paid', 'refunded'] }, createdAt: { $gte: oldest } };
    const [byPhone, byUser] = await Promise.all([
      Order.find({ ...PAID, 'shippingAddress.phone': { $in: [...spellingToPhone.keys()] } })
        .select('shippingAddress.phone createdAt').limit(500).lean(),
      userToPhone.size
        ? Order.find({ ...PAID, user: { $in: [...userToPhone.keys()] } }).select('user createdAt').limit(500).lean()
        : [],
    ]);
    for (const o of byPhone) {
      const ten = spellingToPhone.get(o.shippingAddress?.phone);
      if (ten && new Date(o.createdAt) >= new Date(phones[ten].since)) paid.add(ten);
    }
    for (const o of byUser) {
      const ten = userToPhone.get(String(o.user));
      if (ten && new Date(o.createdAt) >= new Date(phones[ten].since)) paid.add(ten);
    }
    return paid;
  }

  async findLeadItemsByIds(ids) {
    if (!ids?.length) return new Map();
    const rows = await Order.find({ _id: { $in: ids } })
      .select('items.name items.variantLabel items.quantity items.product items.variantId')
      .lean();
    return new Map(rows.map((o) => [String(o._id), o.items || []]));
  }

  async findAllAdmin(query, options = {}) {
    // Same opt-in rule as findByUser: null = the whole document.
    const {
      limit = 20, skip = 0, sort = { createdAt: -1 }, session = null, select = null,
    } = options;
    let q = Order.find(query)
      .populate('user', 'name email')
      .populate('salesUser', 'name') // "Sold by" — Website when empty
      .populate('items.product', 'name')
      .sort(sort)
      .skip(skip)
      .limit(limit);
    if (select) q = q.select(select);
    if (session) q = q.session(session);
    return q.lean();
  }

  /**
   * Point an UNPAID order at a freshly issued payment link. Conditional on the
   * order still awaiting payment, so a capture that lands meanwhile is never
   * overwritten. Returns the updated order, or null if it was paid/closed.
   */
  async setPaymentLinkIfUnpaid(orderId, { linkId, url, expiresAt, attempt }) {
    return Order.findOneAndUpdate(
      { _id: orderId, status: 'awaiting_payment', paymentStatus: { $ne: 'paid' } },
      { $set: { paymentLinkId: linkId, paymentLinkUrl: url, paymentLinkExpiresAt: expiresAt, paymentLinkAttempts: attempt } },
      { new: true }
    );
  }

  /**
   * Orders that may have paid but were never confirmed — the reconciliation sweep's
   * candidate set. Still in the pre-payment fulfillment state, not yet marked paid,
   * carrying a gateway order id (so there is something to ask Razorpay about), and
   * created inside the [maxAge, minAge] window: old enough that a webhook would
   * normally have arrived, young enough that chasing it is still worthwhile.
   * Returns full docs (not lean) — reconcileOrder mutates + saves them.
   * @param {{ minCutoff: Date, maxCutoff: Date, limit?: number }} args
   */
  /**
   * Orders with a refund that has not finished (owed, sent-but-unconfirmed, failed) —
   * the automatic Razorpay refund check's candidate set. Ids only, keyset-paged on _id,
   * bounded by `since` so an order nobody will ever settle is not asked about for ever.
   * @param {{ since: Date, afterId?: any, limit?: number }} args
   */
  async findOpenRefundOrderIds({ since, afterId = null, limit = 20 }) {
    return Order.find(this.openRefundOrderFilter({ since, afterId }))
      .select('_id').sort({ _id: 1 }).limit(limit).lean();
  }

  /** The filter behind findOpenRefundOrderIds — exposed so a test can explain() it. */
  openRefundOrderFilter({ since, afterId = null }) {
    const open = ['pending', 'processing', 'failed'];
    const q = {
      createdAt: { $gte: since },
      payment: { $ne: null },
      $or: [
        // index: cancellation_refund_status. Its partialFilterExpression is
        // `cancellations.0 exists`, and the planner only uses a partial index when the
        // query itself implies that filter — so it is repeated here on purpose.
        { 'cancellations.0': { $exists: true }, 'cancellations.refund.status': { $in: open } },
        // index: refundDetails.status
        { 'refundDetails.status': { $in: open }, status: 'cancelled', paymentStatus: 'paid' },
      ],
    };
    if (afterId) q._id = { $gt: afterId };
    return q;
  }

  async findStuckAwaitingPayment({ minCutoff, maxCutoff, limit = 50 }) {
    return Order.find({
      status: 'awaiting_payment',
      // Chase anything not yet paid (incl. failed/cancelled — the client can report a
      // failure that the gateway actually captured), but never an `expired` order: the
      // abandoned-sweep only sets that AFTER this window closes, so it is a settled
      // "customer walked away", not a webhook to recover.
      paymentStatus: { $nin: ['paid', 'expired'] },
      razorpayOrderId: { $ne: null },
      createdAt: { $lt: minCutoff, $gt: maxCutoff },
    })
      // Least-recently-checked first (never-checked sort before any date), then
      // oldest. Sorting by createdAt alone re-read the SAME oldest `limit` orders
      // every run, so with more than `limit` dismissed/failed checkouts in the
      // window a newer captured order waited up to 24 h. The candidate set is the
      // 24-hour awaiting_payment window, so the in-memory sort stays small.
      .sort({ paymentSweepCheckedAt: 1, createdAt: 1 })
      .limit(limit);
  }

  /** Stamp that the reconciliation sweep has asked the gateway about this order. */
  async markPaymentSweepChecked(orderId, at = new Date()) {
    return Order.updateOne({ _id: orderId }, { $set: { paymentSweepCheckedAt: at } });
  }

  // Status-history fetch for orderStatusService (special populate + select)
  async findForStatusHistory(id, session = null) {
    let q = Order.findById(id)
      .populate('statusHistory.updatedBy', 'name email role')
      .select('statusHistory status');
    if (session) q = q.session(session);
    return q;
  }

  /** What the delivery-address lock reads (services/orderAddressService.js). */
  async findForAddressEdit(id) {
    return Order.findById(id)
      .select('status trackingNumber shipments.status shipments.trackingNumber shippingAddress salesUser workflow.enteredAt')
      .lean();
  }

  /** Compare-and-set address correction: null when `filter` no longer matches. */
  async applyAddressEdit(filter, update) {
    return Order.findOneAndUpdate(filter, update, {
      new: true,
      projection: { shippingAddress: 1, addressChanges: 1, status: 1, trackingNumber: 1, 'shipments.status': 1, 'shipments.trackingNumber': 1 },
      lean: true,
    });
  }

  /** Plain lean read — for eligibility checks that only inspect fields. */
  async findLean(id, session = null) {
    let q = Order.findById(id).lean();
    if (session) q = q.session(session);
    return q;
  }

  /**
   * The order fields the spin eligibility check actually reads — and nothing else.
   *
   * `user` is included so this single read serves BOTH the ownership check and the
   * eligibility check. The storefront polls the spin status every 3s for up to 90s
   * while the payment webhook lands, and the two used to be separate reads of the same
   * document, the second of them unprojected: a full order carries its items array,
   * both addresses and the payment snapshot, so that was several KB pulled from Atlas
   * thirty times to answer "is it paid yet".
   *
   * Keep this projection in step with checkEligibility — a field read there but missing
   * here reads as undefined, which for `paymentStatus` would fail CLOSED (no spin) and
   * for `source` or `state` would fail OPEN. tests/spinService.test.js pins it.
   */
  async findForSpinEligibility(id) {
    return Order.findById(id)
      .select('user paymentStatus status source createdAt totalAmount shippingAddress.state')
      .lean();
  }

  /**
   * Mark the denormalised Spin-to-Win reward as withdrawn, so the packing screen shows
   * DO NOT PACK. Matched on the result id too, so a stale clawback cannot stamp a
   * reward the order no longer carries.
   */
  async markSpinRewardVoided(orderId, resultId, session = null) {
    return Order.updateOne(
      { _id: orderId, 'spinReward.result': resultId },
      { $set: { 'spinReward.voidedAt': new Date() } },
      { session },
    );
  }

  /** Mirror the "packed it" tick onto the order snapshot. */
  async markSpinRewardFulfilled(orderId, resultId, fulfilledAt) {
    return Order.updateOne(
      { _id: orderId, 'spinReward.result': resultId },
      { $set: { 'spinReward.fulfilledAt': fulfilledAt } },
    );
  }

  /**
   * Push a parcel onto an order, but ONLY if its shipment list is still exactly as the
   * caller saw it when validating.
   *
   * This is the over-ship guard, and it has to be a compare-and-set rather than a
   * read-then-write: two admins shipping the same order at the same time each read
   * "1 unit left", each validate happily, and each push — committing two units of a
   * one-unit line. The array-length precondition means the second push matches no document,
   * so the caller re-reads and re-validates against the parcel that actually landed.
   *
   * @param {string} orderId
   * @param {number} expectedShipmentCount - shipments.length observed during validation
   * @param {object} shipment - the subdocument to append
   * @param {object|null} [mirror] - legacy order-level tracking fields to $set in the
   *   SAME write (first parcel only), so the flat trackingNumber/carrier readers stay
   *   consistent with the parcel rather than drifting behind a second round trip.
   * @returns {Promise<object|null>} the updated order, or null if it lost the race
   */
  /**
   * Projected, lean read for the fulfilment views (parcels + what is still owed).
   *
   * MEASURED, not assumed: on a mature order (~37 KB, 60 statusHistory +
   * 60 trackingEvents entries) the full hydrated `findById` cost 1.43 ms against
   * 0.24 ms for this — 83% faster; 55% even on a fresh 5 KB order. The gap widens over
   * an order's life because `statusHistory` and `trackingEvents` grow without bound and
   * are pulled back on every read, while nothing in the fulfilment view reads either.
   *
   * This path runs on EVERY customer order-page view and every admin order-page view,
   * which is why it was worth the projection.
   *
   * `user` is projected deliberately — getShipments authorises on it, and dropping it
   * would turn the ownership check into a silent deny.
   *
   * Read-only: the returned object is a plain document, never saved.
   */
  async findForFulfilment(orderId) {
    return Order.findById(orderId)
      // `cancellations` is NOT optional here: remainingToShip / isFullyDelivered /
      // fulfilmentSummary all subtract cancelled units. Omitting it would make this
      // read see zero cancellations and offer already-refunded units for shipping.
      .select('user items shipments cancellations status deliveredAt fulfillmentMetrics.deliveredAt spinReward')
      .lean();
  }

  /**
   * @param {object} [guard]
   * @param {number} [guard.cancellationCount] the cancellations the caller validated
   *   against. A line cancelled between that read and this push may have taken the very
   *   units this parcel carries (refunded AND shipped). The cancel side already fences on
   *   the shipments count; this fences the other direction.
   * @param {string[]} [guard.statuses] order statuses the parcel may be pushed in, so a
   *   whole-order cancel that lands in between is not followed by a parcel.
   */
  async pushShipmentIfUnchanged(orderId, expectedShipmentCount, shipment, mirror = null, guard = {}) {
    const update = { $push: { shipments: shipment } };
    if (mirror) {
      const set = {};
      for (const [k, v] of Object.entries(mirror)) if (v !== undefined) set[k] = v;
      if (Object.keys(set).length) update.$set = set;
    }
    /*
      ⚠️ `arrayUnchanged`, NOT a bare `$size` — see its note at the top of this file.
      `{ shipments: { $size: 0 } }` matches no order written before `shipments` was
      added to the schema, because those documents have no such key. That is every
      pre-split-shipment order in production, so the FIRST parcel on each of them
      failed all four attempts and surfaced as "Another parcel was created for this
      order at the same time" — a phantom race on an order nobody else was touching.
      The identical bug was caught and fixed for `cancellations`; this call site was
      missed because its guard predates the helper.
    */
    const filter = { _id: orderId, ...arrayUnchanged('shipments', expectedShipmentCount) };
    const and = [];
    if (guard.cancellationCount != null) and.push(arrayUnchanged('cancellations', guard.cancellationCount));
    if (Array.isArray(guard.statuses)) filter.status = { $in: guard.statuses };
    if (and.length) filter.$and = and;
    return Order.findOneAndUpdate(filter, update, { new: true });
  }

  /**
   * Move one parcel to a new status, stamping the matching timestamp.
   *
   * Matched on the parcel's CURRENT status as well as its id, so a double-click or a
   * retried job cannot re-stamp `deliveredAt` — a second call matches nothing and the
   * caller sees `null`, which is the signal that the transition already happened.
   *
   * @param {string} orderId
   * @param {string} shipmentId
   * @param {string} fromStatus - the status the parcel must currently hold
   * @param {string} toStatus
   * @param {object} [extra] - additional $set fields, keyed WITHOUT the array prefix
   * @returns {Promise<object|null>} updated order, or null if it was not in `fromStatus`
   */
  /**
   * Change fields on one parcel (already-prefixed `shipments.$.…` keys) only if it
   * still matches `expect` (e.g. still in transit); with a workflow history event.
   */
  /**
   * Compare-and-set on a parcel's `deliveryNotice` (what the customer was last emailed
   * about its tracking details — services/deliveryUpdateEmailService.js). The parcel
   * must still be in transit. With no `shipmentId` it targets a legacy order shipped
   * without parcels. `cond` and the `set`/`unset` keys are relative to deliveryNotice.
   * @returns {Promise<boolean>} whether a document was changed
   */
  async updateDeliveryNoticeIf(orderId, shipmentId, cond, { set = {}, unset = {} } = {}) {
    const rel = Object.fromEntries(Object.entries(cond).map(([k, v]) => (k === '$or'
      ? [k, v.map((c) => Object.fromEntries(Object.entries(c).map(([ck, cv]) => [`deliveryNotice.${ck}`, cv])))]
      : [`deliveryNotice.${k}`, v])));
    const filter = shipmentId
      ? { _id: orderId, shipments: { $elemMatch: { _id: new mongoose.Types.ObjectId(String(shipmentId)), status: 'shipped', ...rel } } }
      : { _id: orderId, status: 'shipped', 'shipments.0': { $exists: false }, ...rel };
    const prefix = shipmentId ? 'shipments.$.deliveryNotice' : 'deliveryNotice';
    const path = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [`${prefix}.${k}`, v]));
    const update = {
      ...(Object.keys(set).length ? { $set: path(set) } : {}),
      ...(Object.keys(unset).length ? { $unset: path(unset) } : {}),
    };
    const res = await Order.updateOne(filter, update);
    return res.modifiedCount > 0;
  }

  /**
   * Conditional write to one in-transit parcel's `delayNotice`
   * (services/parcelDelayNoticeService.js). `cond` keys are relative to
   * delayNotice ('$or' allowed, one level); true when the parcel matched and changed.
   */
  async updateDelayNoticeIf(orderId, shipmentId, cond, { set = {}, unset = {} } = {}) {
    const rel = (c) => Object.fromEntries(Object.entries(c).map(([k, v]) => (k === '$or'
      ? [k, v.map(rel)]
      : [`delayNotice.${k}`, v])));
    const filter = {
      _id: orderId,
      shipments: { $elemMatch: { _id: new mongoose.Types.ObjectId(String(shipmentId)), status: 'shipped', ...rel(cond) } },
    };
    const path = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [`shipments.$.delayNotice.${k}`, v]));
    const update = {
      ...(Object.keys(set).length ? { $set: path(set) } : {}),
      ...(Object.keys(unset).length ? { $unset: path(unset) } : {}),
    };
    const res = await Order.updateOne(filter, update);
    return res.modifiedCount > 0;
  }

  async updateShipmentIf(orderId, shipmentId, expect, set, event, { unset = {} } = {}) {
    const match = Object.fromEntries(Object.entries(expect).map(([k, v]) => [k, v]));
    return Order.findOneAndUpdate(
      { _id: orderId, shipments: { $elemMatch: { _id: shipmentId, ...match } } },
      {
        $set: set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        ...(event ? { $push: { 'workflow.history': { $each: [event], $slice: -300 } } } : {}),
      },
      { new: true },
    ).lean();
  }

  /**
   * Put a delivered parcel back in transit (operations marked it delivered by
   * mistake). Compare-and-set on `delivered`, so a double click acts once.
   */
  async undoShipmentDelivery(orderId, shipmentId) {
    return Order.findOneAndUpdate(
      { _id: orderId, shipments: { $elemMatch: { _id: shipmentId, status: 'delivered' } } },
      { $set: { 'shipments.$.status': 'shipped' }, $unset: { 'shipments.$.deliveredAt': '' } },
      { new: true },
    );
  }

  /** The order is no longer fully delivered: drop its delivered date(s). */
  async clearOrderDeliveredAt(orderId) {
    return Order.updateOne(
      { _id: orderId, status: { $ne: 'delivered' } },
      { $unset: { deliveredAt: '', 'fulfillmentMetrics.deliveredAt': '' } },
    );
  }

  async transitionShipment(orderId, shipmentId, fromStatus, toStatus, extra = {}) {
    const stamp = { shipped: 'shippedAt', delivered: 'deliveredAt' }[toStatus];
    const set = { 'shipments.$.status': toStatus };
    if (stamp) set[`shipments.$.${stamp}`] = new Date();
    for (const [k, v] of Object.entries(extra)) set[`shipments.$.${k}`] = v;

    const filter = { _id: orderId, shipments: { $elemMatch: { _id: shipmentId, status: fromStatus } } };
    // A packed parcel on a CANCELLED order never leaves: dispatching it would email
    // "shipped" for an order that is being refunded. (A parcel already with the
    // courier may still arrive, so packed → shipped is the only move refused.)
    if (fromStatus === 'packed' && toStatus === 'shipped') filter.status = { $ne: 'cancelled' };
    return Order.findOneAndUpdate(filter, { $set: set }, { new: true });
  }

  /**
   * Record a partial cancellation, and in the SAME atomic write pull the cancelled
   * units back out of any unshipped parcel they were sitting in.
   *
   * ── WHY BOTH IN ONE WRITE ────────────────────────────────────────────────────────
   * A `packed` parcel has not left, so its units are cancellable — but they are also
   * still counted as committed by remainingToShip. Cancelling without editing the
   * parcel would leave the same unit both cancelled-and-refunded AND in a box a packer
   * is about to hand to a courier. Two writes would leave a window where exactly that
   * is true, and a crash between them would make it permanent.
   *
   * Conditional on the cancellations array being unchanged since validation, so two
   * admins cancelling the same line concurrently cannot both pass — the loser re-reads
   * and re-validates against the winner's write rather than over-cancelling.
   *
   * @param {string} orderId
   * @param {number} expectedCancellationCount - array length seen at validation time
   * @param {object} cancellation - the record to push
   * @param {Array<{shipmentId: string, lines: Array}>} [parcelEdits] - replacement
   *   `lines` for each packed parcel the cancellation touches. An empty `lines` array
   *   is legitimate: the whole box was cancelled and the parcel is now empty.
   * @returns {Promise<object|null>} updated order, or null if it lost the race
   */
  async pushCancellationIfUnchanged(
    orderId, expectedCancellationCount, cancellation, parcelEdits = [], expectedShipmentCount = null,
  ) {
    const update = { $push: { cancellations: cancellation } };
    /*
      Conditions are combined under $and, not spread into one object.

      Both fragments can be an `$or` (the empty-array case), and a second `$or` key
      would simply overwrite the first — silently dropping one of the two guards. $and
      keeps both.
    */
    const conditions = [arrayUnchanged('cancellations', expectedCancellationCount)];

    /*
      The guard covers the SHIPMENTS array too, not just cancellations.

      Both arrays consume the same pool of units. Validating "2 units are free", then
      conditioning the write only on `cancellations` being unchanged, leaves a
      concurrent createShipment free to commit those very units between the two — so the
      order both ships and refunds them. Pinning the shipment count as well means that
      race loses here and re-validates, exactly as a competing cancellation does.

      Null keeps the old single-array behaviour for any caller that has not been updated.
    */
    if (expectedShipmentCount !== null) {
      conditions.push(arrayUnchanged('shipments', expectedShipmentCount));
    }

    const filter = { _id: orderId, $and: conditions };

    if (parcelEdits.length) {
      /*
        Positional-filtered update: `shipments.$[p].lines` for each edited parcel.
        arrayFilters is what lets ONE write touch several parcels; `shipments.$` would
        only reach the first match, silently leaving the rest holding cancelled units.

        Each filter pins `status: 'packed'` as well as the id. Without it, a parcel
        dispatched between our read and this write would have its lines rewritten while
        in transit — units removed from a box the courier already has, and refunded.
        With it, the filter matches nothing, the parcel is left intact, and the
        shipment-count guard above has already failed the write anyway.
      */
      update.$set = {};
      const arrayFilters = [];
      parcelEdits.forEach((edit, i) => {
        update.$set[`shipments.$[p${i}].lines`] = edit.lines;
        arrayFilters.push({ [`p${i}._id`]: edit.shipmentId, [`p${i}.status`]: 'packed' });
      });
      return Order.findOneAndUpdate(filter, update, { new: true, arrayFilters });
    }

    return Order.findOneAndUpdate(filter, update, { new: true });
  }

  /**
   * Claim one cancellation's refund for processing — the serialization point that makes
   * refund initiation idempotent.
   *
   * Matched on the refund still being `pending`, so a double-clicked "Refund" or a
   * retried job matches nothing and returns null rather than sending a SECOND refund to
   * Razorpay for the same lines. Same compare-and-set shape as the whole-order refund
   * claim, for the same reason.
   *
   * @returns {Promise<object|null>} updated order, or null if it was not pending
   */
  async claimCancellationRefund(orderId, cancellationId, amountPaise, refundSeq) {
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        // The refund fence — see refundFence. `refundSeq` is the value read with the order.
        ...refundFence(refundSeq),
        cancellations: {
          $elemMatch: {
            _id: cancellationId,
            /*
              `failed` is claimable, not just `pending`. A gateway failure rolls the
              record back to `failed` precisely so it can be retried — the admin panel
              shows a "Retry refund" button for it. Matching only `pending` made that
              button permanently return "already being processed", which is both wrong
              and the opposite of what happened. Excluded by name rather than by
              matching a list of allowed values, so a status added later fails closed.
            */
            'refund.status': { $nin: ['processing', 'completed', 'not_applicable'] },
          },
        },
      },
      {
        $set: {
          'cancellations.$.refund.status': 'processing',
          'cancellations.$.refund.amountPaise': amountPaise,
          'cancellations.$.refund.initiatedAt': new Date(),
        },
        $inc: { refundSeq: 1 },
      },
      { new: true },
    );
  }

  /**
   * Settle a claimed cancellation refund.
   *
   * Matched on `processing` so only the claim above can be settled — a stray call
   * against an already-completed record no-ops instead of re-stamping it.
   *
   * @param {string} status - 'completed' or 'failed'
   * @param {object} [extra] - refund subfields, keyed WITHOUT the array prefix
   */
  async settleCancellationRefund(orderId, cancellationId, status, extra = {}) {
    const set = { 'cancellations.$.refund.status': status };
    if (status === 'completed') set['cancellations.$.refund.completedAt'] = new Date();
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined) set[`cancellations.$.refund.${k}`] = v;
    }
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        cancellations: { $elemMatch: { _id: cancellationId, 'refund.status': 'processing' } },
      },
      { $set: set },
      { new: true },
    );
  }

  /**
   * Free a cancellation refund stuck in `processing` with NO Razorpay refund id — a
   * Refund press whose request never reached Razorpay (the server died mid-call). Moves
   * it to `failed`, i.e. owed again, so it can be retried or paid another way.
   *
   * The caller must already have asked Razorpay and found nothing for it. Matched only
   * on a claim older than `olderThan`, so a refund press still in flight is never freed
   * under it, and only while no Razorpay refund id is recorded. Bumps `refundSeq` like
   * every refund write, so a Refund press that read the order before this is fenced out.
   * @returns {Promise<object|null>} the updated order, or null when nothing matched
   */
  async releaseStuckCancellationRefund(orderId, cancellationId, { olderThan, reason }) {
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        cancellations: {
          $elemMatch: {
            _id: cancellationId,
            'refund.status': 'processing',
            'refund.razorpayRefundId': { $in: [null, ''] },
            'refund.initiatedAt': { $lt: olderThan },
          },
        },
      },
      {
        $set: {
          'cancellations.$.refund.status': 'failed',
          'cancellations.$.refund.failureReason': reason,
        },
        $inc: { refundSeq: 1 },
      },
      { new: true },
    );
  }

  /**
   * Record a refund FOUND on Razorpay (Check Razorpay) against one owed cancellation.
   *
   * One compare-and-set, keyed on the Razorpay refund id: matches only while the record
   * still owes (`pending`/`failed`) AND no cancellation on the order already carries
   * this refund id. So a second Check Razorpay, or two admins pressing it together,
   * records it once. Bumps `refundSeq` like every other refund write, so a Refund press
   * that read the order before this landed is fenced out.
   *
   * @returns {Promise<object|null>} the updated order, or null when nothing matched
   */
  async adoptCancellationGatewayRefund(orderId, cancellationId, {
    refundId, amountPaise, status, createdAt, userId,
  }) {
    const now = new Date();
    const set = {
      'cancellations.$.refund.status': status,
      'cancellations.$.refund.amountPaise': amountPaise,
      'cancellations.$.refund.razorpayRefundId': refundId,
      'cancellations.$.refund.initiatedAt': createdAt || now,
      'cancellations.$.refund.reconciledAt': now,
      ...(userId ? { 'cancellations.$.refund.reconciledBy': userId } : {}),
      ...(status === 'completed' ? { 'cancellations.$.refund.completedAt': now } : {}),
    };
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        'cancellations.refund.razorpayRefundId': { $ne: refundId },
        cancellations: {
          $elemMatch: { _id: cancellationId, 'refund.status': { $in: ['pending', 'failed'] } },
        },
      },
      {
        $set: set,
        $unset: { 'cancellations.$.refund.failureReason': '' },
        $inc: { refundSeq: 1 },
      },
      { new: true },
    );
  }

  /**
   * adoptCancellationGatewayRefund for ONE Razorpay refund that settled SEVERAL lines
   * (Accounts refunded the total in the dashboard after the per-line presses failed).
   * Every line is written in ONE conditional update: it matches only while no line yet
   * carries this refund id AND every named line is still owed, so a second or racing
   * check writes nothing, and the lines can never be half-recorded. Each line keeps its
   * own share (`amountPaise`), so the side effects add up to the refund, not N × it.
   * Only ever called for a refund Razorpay has processed, hence `completed`.
   *
   * @param {Array<{ cancellationId: string, amountPaise: number }>} lines
   * @returns {Promise<object|null>} the updated order, or null when nothing matched
   */
  async adoptCancellationsGatewayRefund(orderId, lines, { refundId, createdAt, userId }) {
    if (!Array.isArray(lines) || lines.length < 2) return null;
    const now = new Date();
    const set = {};
    const arrayFilters = [];
    lines.forEach((line, i) => {
      const at = `cancellations.$[c${i}].refund`;
      Object.assign(set, {
        [`${at}.status`]: 'completed',
        [`${at}.amountPaise`]: line.amountPaise,
        [`${at}.razorpayRefundId`]: refundId,
        [`${at}.initiatedAt`]: createdAt || now,
        [`${at}.reconciledAt`]: now,
        [`${at}.completedAt`]: now,
        ...(userId ? { [`${at}.reconciledBy`]: userId } : {}),
      });
      arrayFilters.push({ [`c${i}._id`]: new mongoose.Types.ObjectId(String(line.cancellationId)) });
    });
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        'cancellations.refund.razorpayRefundId': { $ne: refundId },
        $and: lines.map((line) => ({
          cancellations: {
            $elemMatch: { _id: line.cancellationId, 'refund.status': { $in: ['pending', 'failed'] } },
          },
        })),
      },
      {
        $set: set,
        $unset: Object.fromEntries(lines.map((_, i) => [`cancellations.$[c${i}].refund.failureReason`, ''])),
        $inc: { refundSeq: 1 },
      },
      { new: true, arrayFilters },
    );
  }

  /**
   * Whole-order twin of adoptCancellationGatewayRefund, for an order cancelled in one go.
   * Flips the payment axis to `refunded` in the same write when the refund is processed,
   * as recordRefundResult does, so the two are never seen disagreeing.
   *
   * @returns {Promise<object|null>} the updated order, or null when nothing matched
   */
  async adoptOrderGatewayRefund(orderId, {
    refundId, amountRupees, status, createdAt, userId,
  }) {
    const now = new Date();
    const set = {
      'refundDetails.status': status,
      'refundDetails.transactionId': refundId,
      'refundDetails.amount': amountRupees,
      'refundDetails.refundMethod': 'original_payment',
      'refundDetails.requestedAt': createdAt || now,
      'refundDetails.reconciledAt': now,
      ...(userId ? { 'refundDetails.reconciledBy': userId } : {}),
      ...(status === 'completed' ? { 'refundDetails.processedAt': now, paymentStatus: 'refunded' } : {}),
    };
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        status: 'cancelled',
        paymentStatus: 'paid',
        'refundDetails.transactionId': { $ne: refundId },
        $or: [
          { 'refundDetails.status': { $in: ['pending', 'failed'] } },
          { 'refundDetails.status': { $exists: false } },
        ],
      },
      {
        $set: set,
        $unset: { 'refundDetails.failureReason': '' },
        $inc: { refundSeq: 1 },
      },
      { new: true },
    );
  }

  /**
   * Once-only claim for a completed cancellation refund's non-idempotent side effects:
   * the atomic `$inc` on Payment.refundAmount and the customer's LTV decrement.
   *
   * Both flags flip in ONE conditional write, matched on them still being false, so an
   * instant refund whose `refund.processed` webhook races the controller cannot count
   * the same money twice. Returns null when someone else already claimed.
   */
  async claimCancellationRefundSideEffects(orderId, cancellationId) {
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        cancellations: {
          $elemMatch: {
            _id: cancellationId,
            'refund.paymentIncremented': { $ne: true },
          },
        },
      },
      {
        $set: {
          'cancellations.$.refund.paymentIncremented': true,
          'cancellations.$.refund.ltvAdjusted': true,
        },
      },
      { new: true },
    );
  }

  /**
   * Per-line twin of markRefundOfflineCompleted: record that ONE cancellation's refund
   * was settled outside the gateway. Claim and result in a single compare-and-set, for
   * the same reason given there.
   *
   * The claimable set is copied from claimCancellationRefund — `failed` is claimable
   * (a failed gateway attempt is exactly what an admin settles by hand afterwards),
   * and `processing`/`completed`/`not_applicable` are excluded by name so a status
   * added later fails closed.
   */
  async markCancellationRefundOffline(orderId, cancellationId, opts) {
    const { amountPaise, offlineMethod, offlineReference, paidAt, userId, refundSeq } = opts;
    const now = new Date();
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        ...refundFence(refundSeq),
        cancellations: {
          $elemMatch: {
            _id: cancellationId,
            'refund.status': { $nin: ['processing', 'completed', 'not_applicable'] }
          }
        }
      },
      {
        $set: {
          'cancellations.$.refund.status': 'completed',
          'cancellations.$.refund.amountPaise': amountPaise,
          'cancellations.$.refund.initiatedAt': now,
          'cancellations.$.refund.completedAt': now,
          'cancellations.$.refund.offlineMethod': offlineMethod,
          'cancellations.$.refund.offlineReference': offlineReference,
          'cancellations.$.refund.paidAt': paidAt,
          'cancellations.$.refund.offlineRecordedAt': now,
          'cancellations.$.refund.offlineRecordedBy': userId,
          'cancellations.$.refund.failureReason': null,
          // Re-arm the once-only side-effect claim for this fresh payout.
          'cancellations.$.refund.paymentIncremented': false,
          'cancellations.$.refund.ltvAdjusted': false
        },
        $unset: {
          'cancellations.$.refund.revertedAt': '',
          'cancellations.$.refund.revertedBy': '',
          'cancellations.$.refund.revertReason': '',
          'cancellations.$.refund.affiliateClawbackPaise': '',
          'cancellations.$.refund.paymentRecordedPaise': '',
          'cancellations.$.refund.ltvDecrementedPaise': ''
        },
        $inc: { refundSeq: 1 },
      },
      { new: false }
    );
  }

  // ── Price corrections (Order.priceCorrections) ─────────────────────────────────────
  // Every write is ONE compare-and-set on the order document, so a double click, a
  // retried request or two people acting at once can change a record only once.

  /**
   * Add a correction, waiting for approval. Raising commits no money, so it does not
   * touch the refund fence — approving does.
   *
   * Matches only while the array is exactly as the caller read it (`expectedCount`) and
   * the form key is new, so the sequence number and the per-order limit computed from
   * that read still hold. Null means the caller must re-read: either this key already
   * made a record (return it) or someone else added one meanwhile.
   *
   * @returns {Promise<object|null>} the updated order (lean), or null
   */
  async pushPriceCorrection(orderId, record, expectedCount) {
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        status: { $in: CORRECTION_ELIGIBLE_ORDER_STATUSES },
        paymentStatus: 'paid',
        'priceCorrections.clientKey': { $ne: record.clientKey },
        ...arrayUnchanged('priceCorrections', expectedCount),
      },
      { $push: { priceCorrections: record } },
      { new: true },
    ).lean();
  }

  /**
   * MONEY: approve a correction. From here the amount counts against what the order
   * can still refund (refundMathService), so this is a claim on the capture like any
   * refund: fenced on `refundSeq` as read with the order the ceiling was computed
   * from, and advancing it in the same write.
   *
   * @returns {Promise<object|null>} the updated order (lean), or null if the record was
   *   no longer waiting, the order closed, or another refund committed meanwhile
   */
  async approvePriceCorrection(orderId, correctionId, { refundSeq, userId, userName, note }) {
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        status: { $in: CORRECTION_ELIGIBLE_ORDER_STATUSES },
        paymentStatus: 'paid',
        ...refundFence(refundSeq),
        priceCorrections: { $elemMatch: { _id: correctionId, status: CORRECTION_STATUS.AWAITING_APPROVAL } },
      },
      {
        $set: {
          'priceCorrections.$.status': CORRECTION_STATUS.APPROVED,
          'priceCorrections.$.decidedBy': userId,
          'priceCorrections.$.decidedByName': userName,
          'priceCorrections.$.decidedAt': new Date(),
          'priceCorrections.$.decisionNote': note || '',
        },
        $inc: { refundSeq: 1 },
      },
      { new: true },
    ).lean();
  }

  /**
   * Move a correction between states that do NOT claim money: reject, cancel, paid.
   * Compare-and-set on the state(s) it may leave; `set` is the fields of the record to
   * write (already prefixed by the caller with nothing — keys are record field names).
   *
   * @param {string[]} from - states the record may be in
   * @param {object} set - record fields to write, e.g. { status, cancelledAt }
   * @param {ClientSession|null} [session] - when the move is one step of a transaction
   * @returns {Promise<object|null>} the updated order (lean), or null if it had moved on
   */
  async movePriceCorrection(orderId, correctionId, from, set, session = null) {
    const $set = {};
    for (const [field, value] of Object.entries(set)) $set[`priceCorrections.$.${field}`] = value;
    return Order.findOneAndUpdate(
      { _id: orderId, priceCorrections: { $elemMatch: { _id: correctionId, status: { $in: from } } } },
      { $set },
      { new: true, ...(session && { session }) },
    ).lean();
  }

  /**
   * Once-only claim for adding a paid correction to Payment.refundAmount (an $inc, so
   * not idempotent by itself). True only for the caller that may do the write. Pass the
   * `session` of the transaction that also does the $inc, so the two land together.
   */
  async claimPriceCorrectionPaymentRecord(orderId, correctionId, session = null) {
    const res = await Order.updateOne(
      {
        _id: orderId,
        priceCorrections: {
          $elemMatch: { _id: correctionId, status: CORRECTION_STATUS.PAID, paymentIncremented: { $ne: true } },
        },
      },
      { $set: { 'priceCorrections.$.paymentIncremented': true } },
      session ? { session } : {},
    );
    return res.modifiedCount === 1;
  }

  /**
   * Orders with a correction in one of `statuses`, newest order first — the Accounts
   * queue. Keyset on `_id`, bounded; walks the partial index price_correction_status.
   *
   * @param {string[]} statuses
   * @param {{ after?: string|null, limit: number }} page
   */
  async findWithPriceCorrections(statuses, { after = null, limit }) {
    return Order.find({
      'priceCorrections.status': { $in: statuses },
      ...(after ? { _id: { $lt: after } } : {}),
    })
      .sort({ _id: -1 })
      .limit(limit)
      .select('orderNumber totalAmount status paymentStatus createdAt shippingAddress.fullName priceCorrections')
      .lean();
  }

  /**
   * Advance the refund fence for a claim recorded on ANOTHER document — a return's
   * refund is claimed on the ReturnRequest, so it cannot move the counter in the same
   * write. The caller claims first and advances second: a reader who sees the new value
   * therefore also sees the claim. False means another refund on this order committed
   * since `seen` was read; the caller must release its claim and pay nothing.
   *
   * @param {string} orderId
   * @param {number|undefined|null} seen - order.refundSeq as read with the order
   * @returns {Promise<boolean>}
   */
  async advanceRefundSeq(orderId, seen) {
    const res = await Order.updateOne({ _id: orderId, ...refundFence(seen) }, { $inc: { refundSeq: 1 } });
    return res.modifiedCount === 1;
  }

  /**
   * Withdraw ONE cancellation's offline refund record, putting it back to `pending`.
   *
   * ⚠️ Same safety gate as claimRefundRevert, expressed with the fields this subdoc
   * actually has: `cancellations[].refund` carries no `refundMethod`, so the marker for
   * "this was settled by hand" is the presence of `offlineMethod`, and the marker for
   * "this went through Razorpay" is `razorpayRefundId`. BOTH are asserted — a gateway
   * refund must never be revertible, and requiring the positive marker as well as the
   * absence of the negative one means a half-written legacy record fails closed.
   *
   * @returns {Promise<Object|null>} the pre-update order, so the caller can read the
   *   amountPaise and affiliateClawbackPaise it must now reverse.
   */
  async claimCancellationRefundRevert(orderId, cancellationId, { userId, reason }) {
    return Order.findOneAndUpdate(
      {
        _id: orderId,
        cancellations: {
          $elemMatch: {
            _id: cancellationId,
            'refund.status': 'completed',
            'refund.offlineMethod': { $exists: true },
            $or: [
              { 'refund.razorpayRefundId': { $exists: false } },
              { 'refund.razorpayRefundId': null }
            ]
          }
        }
      },
      {
        $set: {
          'cancellations.$.refund.status': 'pending',
          'cancellations.$.refund.revertedAt': new Date(),
          'cancellations.$.refund.revertedBy': userId,
          'cancellations.$.refund.revertReason': reason,
          'cancellations.$.refund.completedAt': null,
          // Re-arm so a later genuine refund of these lines can run its side effects.
          'cancellations.$.refund.paymentIncremented': false,
          'cancellations.$.refund.ltvAdjusted': false
        },
        $unset: {
          'cancellations.$.refund.offlineMethod': '',
          'cancellations.$.refund.offlineReference': '',
          'cancellations.$.refund.paidAt': '',
          'cancellations.$.refund.offlineRecordedAt': '',
          'cancellations.$.refund.offlineRecordedBy': '',
          // See the twin in claimRefundRevert: stale applied amounts would make a later
          // revert reverse effects the intervening mark never applied.
          'cancellations.$.refund.affiliateClawbackPaise': '',
          'cancellations.$.refund.paymentRecordedPaise': '',
          'cancellations.$.refund.ltvDecrementedPaise': ''
        }
      },
      { new: false }
    );
  }

  /** Per-line twin of setRefundAppliedAmounts — what this cancellation's effects applied. */
  async setCancellationAppliedAmounts(orderId, cancellationId, applied = {}) {
    const set = {};
    for (const key of ['affiliateClawbackPaise', 'paymentRecordedPaise', 'ltvDecrementedPaise']) {
      if (applied[key] !== undefined) set[`cancellations.$.refund.${key}`] = applied[key];
    }
    if (!Object.keys(set).length) return false;

    const res = await Order.updateOne(
      { _id: orderId, 'cancellations._id': cancellationId },
      { $set: set }
    );
    return res.modifiedCount === 1;
  }

  // ── Team workflow (/team panel) ─────────────────────────────────────────────

  /**
   * Change one workflow line, but only if it is still in the state the caller
   * validated — compare-and-set, so two people acting on the same line at once
   * cannot both win (the loser gets null and re-reads). The history event is
   * appended in the same write, so the record and its "who did it" never disagree.
   *
   * @param {string} orderId
   * @param {string} itemId                 Order.items[]._id the line refers to
   * @param {object} expect                 line field → required current value
   *                                         (null matches "unset")
   * @param {object} [set]                  line fields to set
   * @param {string[]} [unset]              line fields to clear
   * @param {object|null} event             workflow.history entry (null: none)
   * @returns {Promise<object|null>} the updated order (lean), or null if the line moved
   */
  async updateWorkflowLineIf(orderId, itemId, expect, { set = {}, unset = [], rootSet = {} } = {}, event, session = null) {
    const itemOid = new mongoose.Types.ObjectId(String(itemId));
    const lineMatch = { itemId: itemOid, ...expect };
    const arrayFilter = Object.fromEntries(Object.entries(lineMatch).map(([k, v]) => [`l.${k}`, v]));

    const update = event ? { $push: { 'workflow.history': { $each: [event], $slice: -300 } } } : {};
    if (Object.keys(set).length) {
      update.$set = Object.fromEntries(Object.entries(set).map(([k, v]) => [`workflow.lines.$[l].${k}`, v]));
    }
    // Order-level fields written in the same update (e.g. workflow.reviewPendingAt).
    if (Object.keys(rootSet).length) update.$set = { ...(update.$set || {}), ...rootSet };
    if (unset.length) {
      update.$unset = Object.fromEntries(unset.map((k) => [`workflow.lines.$[l].${k}`, '']));
    }

    return Order.findOneAndUpdate(
      { _id: orderId, 'workflow.lines': { $elemMatch: lineMatch } },
      update,
      { new: true, arrayFilters: [arrayFilter], ...(session ? { session } : {}) },
    ).lean();
  }

  /** What has left for each of these orders (a page of payment rows; served by _id). */
  findShipmentsOf(ids) {
    return Order.find({ _id: { $in: ids } }).select('shipments.status shipments.lines.itemId shipments.lines.partId').lean();
  }

  /**
   * Clear an order's "supplier change waiting for review" mark — only when no part
   * on any line is still pending. One atomic update: a change made at the same
   * moment keeps the mark (its part is pending, so the filter does not match).
   */
  clearReviewPendingIfNone(orderId) {
    return Order.updateOne(
      { _id: orderId, 'workflow.reviewPendingAt': { $type: 'date' }, 'workflow.lines.parts.reviewStatus': { $ne: 'pending' } },
      { $unset: { 'workflow.reviewPendingAt': '' } },
    );
  }

  /**
   * Orders with a supplier change waiting for accounts — a keyset page read
   * (utils/listQuery.js keysetPage) riding workflow_review_pending.
   */
  pageReviewPending(query, { sort, limit }) {
    return Order.find(query)
      .sort(sort)
      .limit(limit)
      .select('wpId createdAt items._id items.name workflow.reviewPendingAt workflow.lines.itemId workflow.lines.parts')
      .lean();
  }

  /**
   * Add a courier step to a parcel still in transit, mirrored onto the order's
   * tracking timeline. Compare-and-set on the parcel's `stepCount` (what the person
   * saw): null when the parcel moved on or someone else added a step first.
   */
  async pushShipmentStepIf(orderId, shipmentId, expectedCount, { step, trackingEvent, event, maxSteps }) {
    const count = expectedCount > 0 ? expectedCount : { $in: [0, null] };
    return Order.findOneAndUpdate(
      { _id: orderId, shipments: { $elemMatch: { _id: shipmentId, status: 'shipped', stepCount: count } } },
      {
        $push: {
          'shipments.$.trackingSteps': { $each: [step], $slice: -maxSteps },
          trackingEvents: { $each: [trackingEvent], $slice: -200 },
          'workflow.history': { $each: [event], $slice: -300 },
        },
        $inc: { 'shipments.$.stepCount': 1 },
      },
      { new: true },
    ).lean();
  }

  /**
   * Set a parcel's expected delivery date. Compare-and-set on the date the
   * caller read (`currentDay`, null for none) and on the parcel still being in
   * transit, so two people changing it at once — or a change racing "delivered" —
   * leave ONE result; the loser gets null. `null` in $elemMatch also matches a
   * parcel that never had a date.
   */
  async setShipmentEtaIf(orderId, shipmentId, currentDay, { eta, change, event, maxHistory }) {
    return Order.findOneAndUpdate(
      { _id: orderId, shipments: { $elemMatch: { _id: shipmentId, status: 'shipped', 'eta.day': currentDay || null } } },
      {
        $set: { 'shipments.$.eta': eta },
        $push: {
          'shipments.$.etaHistory': { $each: [change], $slice: -maxHistory },
          'workflow.history': { $each: [event], $slice: -300 },
        },
      },
      { new: true },
    ).lean();
  }

  /**
   * Save a parcel's reason for being overdue — only while it is still in transit
   * on the same expected date the person saw (`etaDay`), so a date changed or a
   * delivery marked meanwhile is not explained by a stale reason. null when the
   * parcel no longer matches.
   */
  async setShipmentOverdueReasonIf(orderId, shipmentId, etaDay, { reason, change, event, maxHistory, requestId = null }) {
    // `requestId`: the same save twice (double-click, retry) matches nothing the second time.
    const once = requestId ? { 'overdueReasonHistory.requestId': { $ne: requestId } } : {};
    return Order.findOneAndUpdate(
      { _id: orderId, shipments: { $elemMatch: { _id: shipmentId, status: 'shipped', 'eta.day': etaDay, ...once } } },
      {
        $set: { 'shipments.$.overdueReason': reason },
        $push: {
          'shipments.$.overdueReasonHistory': { $each: [change], $slice: -maxHistory },
          'workflow.history': { $each: [event], $slice: -300 },
        },
      },
      { new: true },
    ).lean();
  }

  /**
   * Save the confirmed ships-from places if nobody changed them since `rev` (null: never
   * confirmed) and the order is still being prepared. null when either is no longer true.
   */
  async saveShipsFromIf(orderId, rev, shipsFrom, event) {
    return Order.findOneAndUpdate(
      {
        _id: orderId, status: 'processing', paymentStatus: { $ne: 'refunded' },
        'workflow.enteredAt': { $type: 'date' }, 'workflow.shipsFrom.rev': rev,
      },
      {
        $set: { 'workflow.shipsFrom': shipsFrom },
        $push: { 'workflow.history': { $each: [event], $slice: -300 } },
      },
      { new: true },
    ).lean();
  }

  /** Append a workflow history event (actions not tied to one line: shipped, delivered). */
  async pushWorkflowEvent(orderId, event) {
    return Order.updateOne(
      { _id: orderId, 'workflow.enteredAt': { $type: 'date' } },
      { $push: { 'workflow.history': { $each: [event], $slice: -300 } } },
    );
  }

  /** Move an order into or out of the open work queue. A no-op when already there. */
  async setWorkflowOpen(orderId, open) {
    return Order.updateOne(
      { _id: orderId, 'workflow.enteredAt': { $type: 'date' }, 'workflow.open': { $ne: open } },
      { $set: { 'workflow.open': open } },
    );
  }

  /** Of these orders, the ones whose customer has paid (a refunded order was paid too): Set of ids. */
  async paidIds(ids) {
    const rows = await this.model.find({ _id: { $in: ids }, paymentStatus: { $in: ['paid', 'refunded'] } }).select('_id').lean();
    return new Set(rows.map((o) => String(o._id)));
  }

  /**
   * Every order let ship before payment and still unpaid, whatever its status.
   * Served by order_pay_later, which holds only the few such orders.
   */
  async unpaidPayLaterIds() {
    const rows = await this.model.find({
      'payLater.approvedAt': { $type: 'date' },
      paymentStatus: { $in: ['pending', 'failed', 'cancelled', 'expired'] },
    }).select('_id').lean();
    return rows.map((o) => o._id);
  }

  /** The fields every team view of an order needs — one projection, one place. */
  static WORKFLOW_SELECT = 'orderNumber createdAt paidAt listDate status paymentStatus totalAmount subtotal items '
    // Whether accounts may open an unpaid GTM order (its B2B / B2C check), and "ship before payment".
    + 'buyerTypeCheck.status payLater.approvedAt preOrder '
    + 'shippingCost tax discount couponDiscount karmaDiscount couponCode gatewayOffer '
    + 'shippingAddress user salesUser guestEmail shipments cancellations workflow payment spinReward '
    // Money sent back, for the row's final amount (utils/orderNet.js).
    + 'priceCorrections refundDetails.status refundDetails.amount refundDetails.notes '
    // Changed products: which supplier payments were for the old one.
    + 'productChanges';

  /**
   * One page of the open work queue, keyset-paged on (workflow.enteredAt, _id) —
   * oldest first by default, newest first with `newestFirst` (the team panel's
   * lists). Both directions are served by the partial `team_workflow_open` index.
   */
  /**
   * One page of orders the customer-progress sweep checks (services/orderProgressService.js):
   * still processing, placed on/after `since`, newest first, keyset-paged on
   * (createdAt, _id). Served by `{ status: 1, createdAt: -1 }`. Projected to what
   * utils/customerJourney.js and the sent-keys check read.
   */
  async findProgressCandidatesPage({ since, after = null, limit = 100 } = {}) {
    const query = { status: 'processing', createdAt: { $gte: since } };
    if (after) {
      query.$or = [
        { createdAt: { $lt: after.createdAt } },
        { createdAt: after.createdAt, _id: { $lt: after.id } },
      ];
    }
    return Order.find(query)
      .select('status createdAt paidAt deliveredAt shipments.status shipments._id '
        + 'shipments.trackingNumber shipments.shippedAt shipments.deliveredAt '
        + 'workflow.enteredAt workflow.history.action workflow.history.at workflow.lines.stock '
        + 'workflow.shipsFrom.noticeRev workflow.shipsFrom.noticeAt '
        + ROAD_FIELDS)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();
  }

  /**
   * One page of fully shipped orders the "on the road" check reads (utils/onTheRoad.js):
   * placed on/after `since`, with something dispatched on/after `shippedSince`, newest
   * first, keyset-paged. Same `{ status: 1, createdAt: -1 }` index; a part-shipped order
   * is still `processing` and comes from findProgressCandidatesPage.
   */
  async findRoadCandidatesPage({ since, shippedSince, after = null, limit = 100 } = {}) {
    const query = {
      status: 'shipped',
      createdAt: { $gte: since },
      $and: [{ $or: [
        { shipments: { $elemMatch: { status: 'shipped', shippedAt: { $gte: shippedSince } } } },
        { 'shipments.0': { $exists: false }, 'fulfillmentMetrics.shippedAt': { $gte: shippedSince } },
      ] }],
    };
    if (after) {
      query.$and.push({ $or: [
        { createdAt: { $lt: after.createdAt } },
        { createdAt: after.createdAt, _id: { $lt: after.id } },
      ] });
    }
    return Order.find(query)
      .select(`status createdAt shipments._id shipments.status shipments.shippedAt ${ROAD_FIELDS}`)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();
  }

  async findOpenWorkflowPage({ after = null, limit = 50, newestFirst = false, byListDate = false } = {}) {
    // byListDate: the team lists, on the paid date (utils/orderListDate.js) —
    // `team_workflow_open_list_date`. Otherwise workflow.enteredAt, for the jobs
    // that walk the whole queue (chat digests, ETA reminders, team activity).
    const field = byListDate ? 'listDate' : 'workflow.enteredAt';
    const query = { 'workflow.open': true };
    if (after) {
      const past = newestFirst ? '$lt' : '$gt';
      const value = byListDate ? after.listDate : after.enteredAt;
      // An order written before listDate existed has none until
      // scripts/backfill-order-list-date.js has run. MongoDB sorts a missing field
      // with null, below every real date, so `{ field: null }` is that whole class:
      // the tail of a newest-first page and the head of an oldest-first one.
      if (value == null) {
        query[field] = null;
        query._id = { [past]: after.id };
      } else {
        query.$or = [
          { [field]: { [past]: value } },
          { [field]: value, _id: { [past]: after.id } },
        ];
      }
    }
    const dir = newestFirst ? -1 : 1;
    return Order.find(query)
      .select(OrderRepository.WORKFLOW_SELECT)
      .populate({ path: 'user', select: 'name email phone' })
      .populate({ path: 'salesUser', select: 'name email' })
      .sort({ [field]: dir, _id: dir })
      .limit(limit)
      .lean();
  }

  /** Open workflow orders by id (a person's pinned orders, at most a handful). */
  async findOpenWorkflowByIds(ids) {
    if (!ids.length) return [];
    return Order.find({ _id: { $in: ids }, 'workflow.open': true })
      .select(OrderRepository.WORKFLOW_SELECT)
      .populate({ path: 'user', select: 'name email phone' })
      .populate({ path: 'salesUser', select: 'name email' })
      .limit(ids.length)
      .lean();
  }

  /**
   * Orders that entered the team workflow since `since`, newest first, bounded —
   * for the admin Team activity numbers. Served by the partial `team_workflow_paid`
   * index (paymentStatus + createdAt, only workflow orders). An order is paid within
   * minutes of creation on this flow, so createdAt stands in for the entry date.
   */
  async findWorkflowOrdersSince(since, limit) {
    return Order.find({
      paymentStatus: { $in: ['paid', 'refunded'] },
      'workflow.enteredAt': { $type: 'date' },
      createdAt: { $gte: since },
    })
      .select('orderNumber createdAt items workflow salesUser')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();
  }

  /**
   * Paid orders since `since` (today, for the admin overview and Sprocket's
   * orders_summary): source, value and status. Served by team_workflow_paid; bounded.
   */
  async findPaidWorkflowOrdersSince(since, limit, until = null) {
    return Order.find({
      paymentStatus: { $in: ['paid', 'refunded'] },
      'workflow.enteredAt': { $type: 'date' },
      createdAt: { $gte: since, ...(until ? { $lt: until } : {}) },
    }).select('totalAmount salesUser createdAt status').limit(limit).lean();
  }

  /**
   * Sprocket's sales report: paid orders that entered the team workflow with
   * createdAt in [from, to), in ONE aggregation on team_workflow_paid. Counts by
   * status, source and day/month; with `money`, rupee gross and refunds too.
   *
   * Refunds per order follow the order money box (orderOverviewService): the
   * larger of the order-side completed refunds (item cancellations + the
   * order's refundDetails) and its payments' cumulative refundAmount.
   */
  async salesReport({ from, to, money = false, bucket = 'day' }) {
    const SOURCE = { $cond: [{ $eq: [{ $type: '$salesUser' }, 'objectId'] }, 'sales', 'website'] };
    const fmt = bucket === 'month' ? '%Y-%m' : '%Y-%m-%d';
    const refundOf = money ? [
      { $lookup: { from: 'payments', localField: '_id', foreignField: 'order', as: 'pays', pipeline: [{ $project: { _id: 0, refundAmount: 1 } }] } },
      {
        $addFields: {
          refunded: {
            $max: [
              {
                $add: [
                  {
                    $divide: [{
                      $sum: {
                        $map: {
                          input: { $filter: { input: { $ifNull: ['$cancellations', []] }, as: 'c', cond: { $eq: ['$$c.refund.status', 'completed'] } } },
                          as: 'c',
                          in: { $ifNull: ['$$c.refund.amountPaise', 0] },
                        },
                      },
                    }, 100],
                  },
                  { $cond: [{ $eq: ['$refundDetails.status', 'completed'] }, { $ifNull: ['$refundDetails.amount', 0] }, 0] },
                ],
              },
              { $sum: '$pays.refundAmount' },
            ],
          },
        },
      },
    ] : [];
    const value = money ? { gross: { $sum: '$totalAmount' }, refunds: { $sum: '$refunded' } } : {};
    const [out] = await Order.aggregate([
      {
        $match: {
          paymentStatus: { $in: ['paid', 'refunded'] },
          'workflow.enteredAt': { $type: 'date' },
          createdAt: { $gte: from, $lt: to },
        },
      },
      { $project: { status: 1, totalAmount: 1, salesUser: 1, createdAt: 1, cancellations: 1, refundDetails: 1 } },
      ...refundOf,
      {
        $facet: {
          totals: [{ $group: { _id: null, orders: { $sum: 1 }, ...value } }],
          byStatus: [{ $group: { _id: '$status', orders: { $sum: 1 }, ...value } }, { $sort: { orders: -1 } }],
          bySource: [{ $group: { _id: SOURCE, orders: { $sum: 1 }, ...value } }],
          byPeriod: [
            { $group: { _id: { $dateToString: { date: '$createdAt', format: fmt, timezone: 'Asia/Kolkata' } }, orders: { $sum: 1 }, ...value } },
            { $sort: { _id: 1 } },
          ],
        },
      },
    ]).option({ maxTimeMS: 15_000 });
    return out;
  }

  /** Sales-panel orders still waiting for the customer to pay (index staff_sales_by_payment). */
  async findUnpaidSalesOrders(limit) {
    return Order.find({ paymentStatus: 'pending', salesUser: { $type: 'objectId' } })
      .select('status paymentLinkExpiresAt createdAt totalAmount salesHold')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
  }

  /**
   * Item refunds recorded but not yet paid out (a team-approved refund waits
   * here for an admin). Served by the partial `cancellation_refund_status` index.
   */
  async countPendingCancellationRefunds() {
    return Order.countDocuments({ cancellations: { $elemMatch: { 'refund.status': 'pending', 'refund.productValuePaise': { $gt: 0 } } } });
  }

  /** The order's customer contact and seller — nothing else (customer bank details). */
  async findCustomerContact(orderId) {
    return Order.findById(orderId).select('user salesUser shippingAddress').populate('user', 'name phone').lean();
  }

  /** One order with everything a team view needs (lean). */
  /**
   * Orders a staff member may link an expense to, matched by what they can see on
   * screen: the short number ("#DD97FE16" or a WooCommerce number), the full id,
   * or the customer's name / phone / email. Only orders in the team workflow
   * (paid), newest first, bounded: a picker, not a report.
   * Walks team_workflow_paid_list_date (paymentStatus, listDate) — the query repeats
   * its partial filter so the planner may use it (tests/orderLookupIndexUsage.test.js).
   */
  async findForPaymentLink(term, { limit = 8, maxTimeMS = 3000, explain = false } = {}) {
    const raw = String(term || '').trim().slice(0, 80);
    if (raw.length < 2) return [];
    const or = [];
    const idTerm = raw.replace(/^#+/, '').replace(/\s+/g, '');
    if (mongoose.Types.ObjectId.isValid(idTerm) && idTerm.length === 24) {
      or.push({ _id: new mongoose.Types.ObjectId(idTerm) });
    } else if (/^[a-fA-F0-9]{4,24}$/.test(idTerm)) {
      or.push({ $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${idTerm}$`, options: 'i' } } });
    }
    if (/^\d{1,9}$/.test(idTerm)) or.push({ wpId: Number(idTerm) });
    const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    or.push({ 'shippingAddress.fullName': new RegExp(escaped, 'i') });
    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 6) or.push({ 'shippingAddress.phone': new RegExp(`${digits}$`) });
    const userIds = await userRepository.findIdsByNameOrEmail(raw, { limit: 200 });
    if (userIds.length) or.push({ user: { $in: userIds } });
    const build = (hinted) => {
      const q = Order.find({
        paymentStatus: { $in: ['paid', 'refunded'] },
        'workflow.enteredAt': { $type: 'date' },
        $or: or,
      })
        .select('_id wpId createdAt totalAmount shippingAddress.fullName user')
        .populate('user', 'name')
        // Newest paid first — the team lists' order. A merge of the two paymentStatus
        // ranges of team_workflow_paid_list_date, so a hit stops at the page size.
        .sort({ listDate: -1, _id: -1 })
        .limit(Math.min(Math.max(1, limit), 20))
        .maxTimeMS(maxTimeMS);
      // Pinned: left alone the planner picks either twin index and adds a blocking
      // sort, reading every paid order even when the first page matches at once.
      return hinted ? q.hint('team_workflow_paid_list_date') : q;
    };
    // `explain` is for tests/orderLookupIndexUsage.test.js (the plan, measured).
    const run = (q) => (explain ? q.explain('executionStats') : q.lean());
    try {
      return await run(build(true));
    } catch (err) {
      // The index is built by a script (prod runs autoIndex off): if it is missing,
      // a hint is an error — answer without it rather than fail the picker.
      if (!/hint/i.test(String(err?.message))) throw err;
      console.warn('[orders] team_workflow_paid_list_date missing — order lookup ran unhinted');
      return run(build(false));
    }
  }

  /**
   * Inside a transaction: write this order's `supplierPayGuard` counter. Raising a
   * supplier payment does this first, so two raised on one order at the same moment
   * write the same document — MongoDB aborts one transaction (a write conflict),
   * which retries and then sees the other's request. That is what makes "one open
   * supplier payment per item" hold under a race. Raw collection write: the
   * counter means nothing to the order model and is never read.
   */
  async bumpSupplierPayGuard(orderId, session) {
    return Order.collection.updateOne({ _id: orderId }, { $inc: { supplierPayGuard: 1 } }, { session });
  }

  /**
   * Orders for the admin's lookup, with their status timeline. Bounded: callers
   * pass at most a page of ids. No phone, email or address beyond the city.
   */
  async findForLookup(ids) {
    return Order.find({ _id: { $in: ids } })
      .select('orderNumber wpId status paymentStatus totalAmount createdAt paidAt statusHistory.status statusHistory.timestamp shippingAddress.fullName shippingAddress.city')
      .limit(ids.length)
      .lean();
  }

  /** @param {{ withSaleHistory?: boolean }} [opts] also read the seller-credit record (accounts' order panel only) */
  async findForWorkflow(orderId, { withSaleHistory = false } = {}) {
    return Order.findById(orderId)
      .select(withSaleHistory ? `${OrderRepository.WORKFLOW_SELECT} source salesAttribution` : OrderRepository.WORKFLOW_SELECT)
      .populate({ path: 'user', select: 'name email phone' })
      .populate({ path: 'salesUser', select: 'name email' })
      .populate({ path: 'payment', select: 'gatewayPaymentId method status amount createdAt' })
      .lean();
  }

  async save(order, session = null) {
    if (session) return order.save({ session });
    return order.save();
  }

  async deleteDoc(order, session = null) {
    if (session) return order.deleteOne({ session });
    return order.deleteOne();
  }

  /**
   * Has this user ever actually BOUGHT from us?
   *
   * Both callers — the coupon `firstOrderOnly` gate and affiliate rate selection — only
   * ever asked whether the number was above zero, so this returns the boolean directly.
   *
   * ⚠️ KEYED ON `paymentStatus`, NOT `status`. This used to be
   * `status: { $nin: ['cancelled', 'failed'] }`, which was wrong twice over:
   *
   *   1. `'failed'` is not a `status` value at all — it was migrated out of that enum
   *      (see the note on Order.status), so the clause excluded nothing.
   *   2. `awaiting_payment` IS the default status of a just-created order, and it was
   *      NOT excluded. So a shopper who reached checkout once and dismissed the Razorpay
   *      popup left a permanent `awaiting_payment` row — and every later visit read as a
   *      returning customer. They were denied the first-order discount they had never
   *      used, and their affiliate was paid the lower reactivation rate for a genuine
   *      acquisition. Silent, systematic, and in the affiliate's disfavour.
   *
   * `Coupon.firstOrderOnly` has always documented itself as "buyer's first PAID order
   * only". This is that, finally.
   *
   * `refunded` counts: we took their money and they know us, so a later return does not
   * turn them back into a stranger. Anything else — pending, failed, cancelled, expired —
   * means no purchase ever completed.
   *
   * ⚠️ EXISTENCE, NOT A COUNT, and that is the point. `countDocuments` walks EVERY
   * matching index key: its cost grows with the customer's order history, without bound,
   * on a path that runs at checkout. `findOne` stops at the first hit — measured at
   * 1 key examined vs 400, and 3.3x faster wall-clock, for a buyer with 400 orders.
   * Identical for a first-time buyer, strictly cheaper for a loyal one, which is exactly
   * the wrong way round to leave it.
   */
  async hasActiveOrder(userId, session = null) {
    let q = Order.findOne({ user: userId, paymentStatus: { $in: ['paid', 'refunded'] } })
      .select('_id')
      .lean();
    if (session) q = q.session(session);
    return Boolean(await q);
  }

  async markKarmaAwarded(orderId, session = null) {
    return Order.updateOne({ _id: orderId }, { karmaAwarded: true }, session ? { session } : {});
  }

  /**
   * Atomically flag this order's purchase as counted. Returns true ONLY on the
   * first successful flip, so the caller runs the CRM purchase denorm + net-LTV
   * increment exactly once per order — even if the order re-enters `processing`
   * (admin backward transition, webhook retry). Compare-and-set is race-safe.
   */
  async markPurchaseCountedOnce(orderId, session = null) {
    const res = await Order.updateOne(
      { _id: orderId, purchaseCounted: { $ne: true } },
      { $set: { purchaseCounted: true } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Atomically flag this order's purchase as REVERSED. Returns true ONLY on the
   * first flip, and ONLY for an order that was actually counted — so the caller
   * runs the net-LTV / paid-count reversal exactly once, and never for an order
   * that never contributed (unpaid cancel, retried refund job). Mirror of
   * markPurchaseCountedOnce. (PAY-2 / ADR-006)
   */
  async markPurchaseReversedOnce(orderId, session = null) {
    const res = await Order.updateOne(
      { _id: orderId, purchaseCounted: true, purchaseReversed: { $ne: true } },
      { $set: { purchaseReversed: true } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }

  /**
   * Atomically claim the invoice-email slot: stamp invoiceEmailedAt only if it was
   * still unset. Returns true for the single winning caller, false if the invoice
   * was already sent or is being sent by a concurrent job. Replaces the old
   * read-then-write check that could double-send under concurrent BullMQ delivery.
   * On send failure the caller releases the claim (invoiceEmailedAt = null). (BE-2)
   */
  async claimInvoiceEmail(orderId, session = null) {
    const res = await Order.updateOne(
      { _id: orderId, invoiceEmailedAt: null },
      { $set: { invoiceEmailedAt: new Date() } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  }
}

export default new OrderRepository();
