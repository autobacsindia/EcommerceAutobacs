/**
 * Razorpay Service
 * Handles Razorpay payment integration including order creation, payment verification, and webhook handling
 */

import crypto from 'crypto';
import mongoose from 'mongoose';
import orderRepository from '../repositories/orderRepository.js';
import { applyCancellationRefundSideEffectsOnce } from './cancellationRefundSideEffects.js';
import paymentRepository from '../repositories/paymentRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import orderStatusService from './orderStatusService.js';
import leadSyncService from './leadSyncService.js';
import { reverseReturnLtvOnce } from './returnRefundLtvService.js';
import { getNotificationsQueue } from '../queue/queues.js';
import metaCapiService from './metaCapiService.js';
import affiliateCommissionService from './affiliateCommissionService.js';
import { resolvePaymentMethod, buildMethodDetails } from '../utils/paymentMethodDetails.js';
import * as Sentry from '@sentry/node';
import { isInternalEmail } from '../utils/customerContact.js';
import userRepository from '../repositories/userRepository.js';
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import { afterExtraPaid } from './extraChargeEffects.js';
import { applyPaidProductChange } from './productChangeSettlement.js';
import { isOrderClosed } from '../utils/extraCharge.js';
import { enqueuePaymentFailedEmail, enqueueRefundStartedEmail, enqueueRefundProcessedEmail } from './orderStatusEmailService.js';
import { enqueueOrderWhatsApp } from './whatsapp/orderWhatsAppService.js';
import { describeGatewayRefundError, gatewayDescription } from '../utils/gatewayRefundErrors.js';
import { unrecordedGatewayRefunds, sumPaise } from '../utils/refundReconcile.js';
import { fromPaise, toPaise } from '../utils/money.js';
import { balanceReceived, confirmationDates } from '../utils/preOrder.js';
import { syncOrderPaymentStatus } from './orderPaymentStatusService.js';
import { creditSalesCoupon } from '../utils/salesCouponCredit.js';
import { hasActiveTransfersIn, transfersInPaise } from '../utils/orderTransfer.js';
import { MAX_ATTEMPTS_CHECKED, razorpayAttemptIds } from '../utils/razorpayAttempts.js';

// Bounds on the refund listings below. A payment has a handful of refunds at most; the
// account-wide fallback scans every refund created since the payment, which for this
// shop is a few a week. Past the cap we refuse rather than answer from a partial list.
const REFUND_PAGE = 100;
const MAX_PAYMENT_REFUNDS = 1000;
const MAX_ACCOUNT_REFUND_SCAN = 5000;

const isForbidden = (error) =>
  error?.statusCode === 403 || /access is forbidden/i.test(gatewayDescription(error));

/*
  Razorpay refuses our live key on refund READS some of the time: on 2026-12-04, 12 tries
  each gave GET /payments/:id/refunds 403 twelve times out of twelve, GET /refunds and
  GET /payments/:id/refunds/:rid 403 about one in three, payments and orders never. So a
  READ that comes back 403 (or a network blip / 5xx) is tried again a couple of times.
  Reads only — a refund CREATE is never retried here (a lost reply is handled by adopting
  the refund by its note instead).
*/
const READ_ATTEMPTS = 3;
const READ_RETRY_MS = Number(process.env.RAZORPAY_READ_RETRY_MS ?? 300);
const retryableRead = (error) => isForbidden(error)
  || (Number(error?.statusCode) >= 500)
  || /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(gatewayDescription(error));

async function readWithRetry(fn) {
  let last;
  for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      if (attempt === READ_ATTEMPTS || !retryableRead(error)) break;
      await new Promise((r) => setTimeout(r, READ_RETRY_MS * attempt));
    }
  }
  throw last;
}

// Newest failed payment attempts kept per order (order.paymentAttempts).
export const PAYMENT_ATTEMPTS_CAP = 20;

/**
 * Ceiling on the optional EMI-plan lookup performed during a capture. Kept well inside
 * the webhook's latency budget — losing the plan detail is cosmetic, earning a webhook
 * retry is not.
 */
const EMI_ENRICHMENT_TIMEOUT_MS = 2000;

/**
 * Mark an order "paid by a verified payment" (Order.paymentVerification). Called only
 * where the capture has been verified with Razorpay — the money is real. Set once: a
 * retry, a duplicate webhook or the reconciliation sweep never moves the first stamp.
 */
export function stampRazorpayVerified(order, gatewayPaymentId, now = new Date()) {
  if (order.paymentVerification?.verifiedAt) return;
  order.paymentVerification = { source: 'razorpay', reference: gatewayPaymentId, verifiedAt: now };
}

class RazorpayService {
  constructor() {
    // Load configuration from environment variables
    this.key_id = process.env.RAZORPAY_KEY_ID;
    this.key_secret = process.env.RAZORPAY_KEY_SECRET;

    // Validate configuration
    if (!this.key_id || !this.key_secret) {
      throw new Error('Razorpay credentials not configured. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in environment variables.');
    }

    // Log masked credentials at startup to verify the right keys are loaded
    console.log(
      `[Razorpay] Loaded key_id: ${this.key_id.slice(0, 12)}... ` +
      `secret: ${this.key_secret.slice(0, 4)}****`
    );
  }

  /**
   * The public key id the storefront embeds (Affordability/EMI widget), or null when
   * it is missing or not shaped like a Razorpay key id.
   *
   * This is the SAME value createOrder hands to checkout, so the widget and checkout
   * can never drift apart again: the EMI strip once died on every PDP because the
   * frontend baked in its own copy of the key that went stale after a rotation.
   *
   * The shape check is a guard against a mis-paste: if the secret ever lands in
   * RAZORPAY_KEY_ID it must not be published to every visitor.
   * @returns {string|null}
   */
  getPublicKeyId() {
    const keyId = typeof this.key_id === 'string' ? this.key_id.trim() : '';
    return /^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId) ? keyId : null;
  }

  /**
   * Create a Razorpay order
   * @param {Object} orderData - Order information
   * @param {string} orderData.orderId - Internal order ID
   * @param {number} orderData.amount - Amount in smallest currency unit (paise for INR)
   * @param {string} orderData.currency - Currency code (default: INR)
   * @param {string} orderData.receipt - Order receipt identifier
   * @returns {Promise<Object>} Razorpay order object
   */
  async createOrder(orderData) {
    try {
      const { orderId, amount, currency = 'INR', receipt } = orderData;
      
      // Validate required parameters
      if (!orderId || !amount) {
        throw new Error('orderId and amount are required');
      }
      
      // Create Razorpay order using API
      const Razorpay = await import('razorpay');
      const instance = new Razorpay.default({
        key_id: this.key_id,
        key_secret: this.key_secret
      });
      
      const options = {
        amount: amount, // Amount in paise
        currency: currency,
        receipt: receipt || `receipt_${orderId}`,
        payment_capture: 1, // Auto-capture payment
        notes: {
          orderId: orderId
        }
      };
      
      const razorpayOrder = await instance.orders.create(options);
      
      return {
        success: true,
        // key_id is public by design (it ships to the browser in the checkout
        // options). Returning it here keeps the checkout key and the secret that
        // signs the order in lockstep, instead of the frontend baking in its own.
        keyId: this.key_id,
        orderId: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        receipt: razorpayOrder.receipt
      };
    } catch (error) {
      // Razorpay SDK rejects with a plain object (not an Error) on API errors.
      // Extract the human-readable description from wherever the SDK puts it.
      const desc =
        error?.error?.description ||
        error?.description ||
        error?.message ||
        (typeof error === 'object' ? JSON.stringify(error) : String(error));

      console.error('[Razorpay] order creation failed:', desc);
      throw new Error(`Failed to create Razorpay order: ${desc}`);
    }
  }

  /**
   * Create a Razorpay Payment Link for an existing (awaiting_payment) order.
   * Razorpay delivers the link to the customer over SMS + email itself. When the
   * customer pays, the `payment_link.paid` webhook resolves this order via the
   * link's `notes.orderId` / `reference_id` and drives it to paid → processing.
   *
   * @param {Object} order - our Order (needs _id, totalAmount, orderNumber)
   * @param {{name?:string, email?:string, phone?:string}} customer
   * @param {{attempt?: number}} [opts] - 2+ when re-issuing after an expired or
   *   cancelled link. Razorpay requires a unique reference_id per link, so a
   *   re-issue is `<orderId>-r<attempt>`; the webhook resolves the order from
   *   `notes.orderId` first, which never changes.
   * @returns {Promise<{id:string, shortUrl:string}>}
   */
  async createPaymentLink(order, { name, email, phone } = {}, { attempt = 1, part = null, extra = null, ttlSeconds = 48 * 60 * 60, notify = true, callbackUrl = null } = {}) {
    // An internal `.invalid` address (phone-only customer, staff account) has no
    // mailbox — never hand it to Razorpay to email. The link then goes by SMS.
    if (isInternalEmail(email)) email = undefined;
    // A payment PART (quotation-first sales orders) charges its own amount; a
    // whole-order link charges the order total, exactly as before.
    // An EXTRA charge on a paid order likewise charges only its own amount.
    const amount = Math.round(((extra ? extra.amount : part ? part.amount : order.totalAmount) || 0) * 100); // paise
    if (!amount || amount < 100) {
      throw new Error('Payment link amount must be at least ₹1');
    }
    if (!email && !phone) {
      throw new Error('A phone or email is required to send a payment link');
    }
    // A cancelled order has nothing to pay for (an EXTRA charge has its own checks).
    if (!extra && order.status === 'cancelled') {
      throw new Error('This order is cancelled — a payment link cannot be sent for it');
    }
    // A pre-order is paid as a token and then a balance, never as one full amount.
    if (!extra && !part && order.preOrder?.bookingId) {
      throw new Error('A pre-order is paid in parts: the token first, then the balance');
    }
    // Part of this order is paid by money moved from another order: a whole-order link
    // would charge the customer that part again. The balance goes in payment parts.
    if (!extra && !part && hasActiveTransfersIn(order)) {
      throw new Error('Part of this order is already paid by money moved from another order — request the balance as a payment part instead of a full payment link');
    }
    try {
      const Razorpay = await import('razorpay');
      const instance = new Razorpay.default({ key_id: this.key_id, key_secret: this.key_secret });

      const link = await instance.paymentLink.create({
        amount,
        currency: 'INR',
        accept_partial: false,
        description: extra
          ? `Autobacs India — order ${order.orderNumber || order._id} (extra charge ${extra.sequence})`
          : part
          ? part.label
            ? `Autobacs India — ${part.label}`
            : `Autobacs India — order ${order.orderNumber || order._id} (payment ${part.index} of ${part.of})`
          : `Autobacs India — order ${order.orderNumber || order._id}`,
        // Unique per link (Razorpay rejects a repeated reference_id).
        reference_id: extra
          ? `${order._id.toString()}-x${extra.sequence}-${extra.attempt}`
          : part
          ? `${order._id.toString()}-p${part.ref}`
          : attempt > 1 ? `${order._id.toString()}-r${attempt}` : order._id.toString(),
        customer: {
          ...(name ? { name } : {}),
          ...(email ? { email } : {}),
          ...(phone ? { contact: phone } : {}),
        },
        notify: { sms: notify && !!phone, email: notify && !!email }, // Razorpay sends it
        reminder_enable: notify,
        // Where the browser goes after paying. Display only: nothing is confirmed by it.
        ...(callbackUrl && { callback_url: callbackUrl, callback_method: 'get' }),
        // How the webhook finds us; a part also carries which part it is.
        notes: {
          orderId: order._id.toString(),
          ...(part ? { partRef: String(part.ref) } : {}),
          ...(extra ? { extraChargeId: extra.id } : {}),
        },
        expire_by: Math.floor(Date.now() / 1000) + ttlSeconds, // 48h unless the caller says (pay-after-dispatch: days)
      });

      return { id: link.id, shortUrl: link.short_url };
    } catch (error) {
      const desc =
        error?.error?.description ||
        error?.description ||
        error?.message ||
        (typeof error === 'object' ? JSON.stringify(error) : String(error));
      console.error('[Razorpay] payment link creation failed:', desc);
      throw new Error(`Failed to create payment link: ${desc}`);
    }
  }

  /**
   * Cancel a payment link so it can no longer be paid. Used before re-issuing or
   * cancelling an unpaid order, so an order never has two payable links.
   *
   * Razorpay refuses to cancel a link that is already PAID — that error is
   * surfaced (not swallowed), so the caller stops instead of issuing a second link
   * for money that has already been taken.
   *
   * @param {string} linkId
   * @returns {Promise<{status: string}>}
   */
  /**
   * Ask Razorpay to send a live payment link to the customer again ('sms' | 'email').
   * Razorpay sends it; nothing is charged. Throws on failure (callers log and move on).
   */
  async notifyPaymentLink(linkId, medium) {
    const Razorpay = await import('razorpay');
    const instance = new Razorpay.default({ key_id: this.key_id, key_secret: this.key_secret });
    try {
      await instance.paymentLink.notifyBy(linkId, medium);
      return { sent: true };
    } catch (error) {
      const desc = error?.error?.description || error?.description || error?.message || String(error);
      throw new Error(`Failed to re-send payment link: ${desc}`);
    }
  }

  async cancelPaymentLink(linkId) {
    const Razorpay = await import('razorpay');
    const instance = new Razorpay.default({ key_id: this.key_id, key_secret: this.key_secret });
    try {
      const link = await instance.paymentLink.cancel(linkId);
      return { status: link?.status || 'cancelled' };
    } catch (error) {
      const desc =
        error?.error?.description ||
        error?.description ||
        error?.message ||
        String(error);
      console.error('[Razorpay] payment link cancel failed:', desc);
      throw new Error(`Failed to cancel payment link: ${desc}`);
    }
  }

  /**
   * Fetch a payment link's live status ('created' | 'paid' | 'expired' | 'cancelled' …).
   * @param {string} linkId
   * @returns {Promise<{status: string}>}
   */
  async fetchPaymentLinkStatus(linkId) {
    const Razorpay = await import('razorpay');
    const instance = new Razorpay.default({ key_id: this.key_id, key_secret: this.key_secret });
    const link = await instance.paymentLink.fetch(linkId);
    return { status: link?.status || 'unknown' };
  }

  /**
   * A payment link with the CAPTURED payments made through it, each as a full
   * payment entity — for the sweep that recovers a part whose webhook never came.
   * @returns {Promise<{status: string, payments: Object[]}>}
   */
  async fetchPaymentLinkCaptures(linkId) {
    const Razorpay = await import('razorpay');
    const instance = new Razorpay.default({ key_id: this.key_id, key_secret: this.key_secret });
    const link = await instance.paymentLink.fetch(linkId);
    const ids = (link?.payments || []).filter((p) => p.status === 'captured').map((p) => p.payment_id);
    const payments = await Promise.all(ids.map((id) => instance.payments.fetch(id)));
    return { status: link?.status || 'unknown', payments: payments.filter((p) => p?.status === 'captured') };
  }

  /**
   * Verify Razorpay payment signature
   * @param {Object} paymentData - Payment verification data
   * @param {string} paymentData.razorpay_order_id - Razorpay order ID
   * @param {string} paymentData.razorpay_payment_id - Razorpay payment ID
   * @param {string} paymentData.razorpay_signature - Payment signature
   * @returns {Promise<Object>} Verification result
   */
  async verifyPayment(paymentData) {
    try {
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = paymentData;
      
      // Create signature string
      const shasum = crypto.createHmac('sha256', this.key_secret);
      shasum.update(`${razorpay_order_id}|${razorpay_payment_id}`);
      const digest = shasum.digest('hex');
      
      // Compare signatures
      if (digest !== razorpay_signature) {
        throw new Error('Payment verification failed: Invalid signature');
      }
      
      // Fetch payment details from Razorpay
      const Razorpay = await import('razorpay');
      const instance = new Razorpay.default({
        key_id: this.key_id,
        key_secret: this.key_secret
      });
      
      const payment = await instance.payments.fetch(razorpay_payment_id);
      
      return {
        success: true,
        verified: true,
        paymentId: razorpay_payment_id,
        payment: payment
      };
    } catch (error) {
      // Capture payment verification failures in Sentry
      if (process.env.SENTRY_DSN) {
        Sentry.withScope((scope) => {
          // Destructured consts above are block-scoped to the try; reference the
          // in-scope paymentData here to avoid a ReferenceError in this catch.
          scope.setContext('payment_verification', {
            razorpay_order_id: paymentData?.razorpay_order_id,
            razorpay_payment_id: paymentData?.razorpay_payment_id
          });
          scope.setTag('payment_action', 'verify_payment');
          Sentry.captureException(error);
        });
      }
      return {
        success: false,
        verified: false,
        message: error.message
      };
    }
  }

  /**
   * Process successful payment and update order status
   * @param {string} orderId - Internal order ID
   * @param {Object} paymentData - Razorpay payment data
   * @param {string} userId - User ID
   * @returns {Promise<Object>} Processing result
   */
  async processPaymentSuccess(orderId, paymentData, userId, { gatewayOffer = null } = {}) {
    // EMI tenure/rate needs a separate expanded fetch. Do it here, OUTSIDE and BEFORE
    // the transaction — a slow or failing metadata call must not hold a Mongo
    // transaction open, and must not be able to abort the capture. Non-EMI payments
    // return immediately without touching the network.
    paymentData = await this._enrichEmiPlan(paymentData);

    // ── Atomic transaction: create payment → link to order → confirm status ───
    // If any step fails the transaction aborts, rolling back all writes.
    // The old manual "mark payment as failed" compensation code is no longer
    // needed — the abort handles cleanup automatically.
    const session = await mongoose.startSession();

    try {
      let paymentId;
      // Tracks whether THIS delivery created the payment vs. adopted a row a concurrent
      // delivery already committed. Only the creator fires post-commit side-effects
      // (invoice email), so duplicate webhooks never double-send.
      let createdHere = false;

      // True when this capture is an EXTRA charge on an already-paid order.
      let duplicateCapture = false;
      // True when this paid a "Ship before payment" order (already with the teams / shipped).
      let paidLater = false;

      await session.withTransaction(async () => {
        // Reset per-attempt: withTransaction re-runs this callback on a WriteConflict.
        createdHere = false;
        duplicateCapture = false;
        paidLater = false;

        const order = await orderRepository.findById(orderId, [], session);
        if (!order) {
          throw new Error('Order not found');
        }

        // ── IDEMPOTENCY GUARD (in-transaction) ────────────────────────────────
        // A concurrent/duplicate webhook may already have recorded this capture.
        // Under snapshot isolation this read alone can't see an uncommitted sibling
        // txn — the UNIQUE index on gatewayPaymentId is the real serialization point:
        // the losing insert surfaces as a retryable WriteConflict, withTransaction
        // retries, and THIS read then sees the committed row and bails. Belt + braces.
        const existing = await paymentRepository.findByGatewayPaymentId(paymentData.id, session);
        if (existing) {
          paymentId = existing._id;
          // A recorded EXTRA capture (see below) is not this order's payment — never
          // "self-heal" order.payment onto it.
          if ((order.duplicateCaptures || []).some((d) => d.gatewayPaymentId === paymentData.id)) {
            duplicateCapture = true;
            return;
          }
          // Self-heal the order axis if a prior partial run left it unlinked/unpaid.
          if (String(order.payment) !== String(existing._id) || order.paymentStatus !== 'paid' || (gatewayOffer && !order.gatewayOffer) || !order.paymentVerification?.verifiedAt
            || (order.salesCoupon?.seller && !order.salesUser)) {
            order.payment = existing._id;
            order.paymentStatus = 'paid';
            stampRazorpayVerified(order, paymentData.id);
            creditSalesCoupon(order);
            if (gatewayOffer && !order.gatewayOffer) order.gatewayOffer = gatewayOffer;
            await orderRepository.save(order, session);
          }
          return;
        }

        // ── ALREADY PAID → this is a second charge, not the order's payment ──────
        // A different capture for an order that is already paid (two tabs, a stale
        // payment link, paying again after a slow webhook). Overwriting order.payment
        // would hide the first payment; ignoring it would hide the customer's money.
        // Record it, keep the first payment, and alert accounts to refund by hand.
        // ── CANCELLED and unpaid → money to give back, not a sale ───────────────
        // The customer (or the admin) cancelled while a UPI collect / popup / link
        // was still open, and the capture landed afterwards. Treating it as the
        // order's payment would send "order confirmed", alert the teams to ship and
        // flag no refund. Record it like an extra capture instead: kept on record,
        // accounts alerted to refund it, the order stays cancelled.
        const paidAfterCancel = order.status === 'cancelled' && order.paymentStatus !== 'paid';
        if (order.paymentStatus === 'paid' || paidAfterCancel) {
          const amount = (Number(paymentData.amount) || 0) / 100; // paise → rupees
          const method = resolvePaymentMethod(paymentData);
          const extraRecord = await paymentRepository.createPayment(
            {
              order: orderId,
              user: userId || order.user,
              amount,
              currency: paymentData.currency || 'INR',
              paymentMethod: method,
              methodDetails: buildMethodDetails(paymentData),
              paymentGateway: 'razorpay',
              gatewayOrderId: paymentData.order_id,
              gatewayPaymentId: paymentData.id,
              gatewaySignature: paymentData.signature,
              status: 'completed', // the money really was captured
              paymentDetails: { razorpay: paymentData, duplicateCapture: true }
            },
            session
          );
          order.duplicateCaptures = [
            ...(order.duplicateCaptures || []),
            {
              gatewayPaymentId: paymentData.id, payment: extraRecord._id, amount, method, capturedAt: new Date(),
              reason: paidAfterCancel ? 'order_cancelled' : 'paid_twice',
            }
          ];
          await orderRepository.save(order, session);
          paymentId = extraRecord._id;
          duplicateCapture = true;
          createdHere = true;
          return;
        }

        const paymentRecord = await paymentRepository.createPayment(
          {
            order: orderId,
            user: userId,
            // What was actually captured: less than the total when a Razorpay offer applied.
            amount: gatewayOffer ? gatewayOffer.amountPaid : order.totalAmount,
            currency: 'INR',
            // Pass the WHOLE entity, not `.method` — that is what lets a debit card be
            // told apart from a credit card (both arrive as method: 'card').
            paymentMethod: resolvePaymentMethod(paymentData),
            methodDetails: buildMethodDetails(paymentData),
            paymentGateway: 'razorpay',
            gatewayOrderId: paymentData.order_id,
            gatewayPaymentId: paymentData.id,
            gatewaySignature: paymentData.signature,
            status: 'completed',
            paymentDetails: { razorpay: paymentData }
          },
          session
        );

        order.payment = paymentRecord._id;
        // Payment axis is authoritative here — set it directly (idempotent on retry).
        order.paymentStatus = 'paid';
        stampRazorpayVerified(order, paymentData.id);
        // A salesman coupon priced this order → credit the seller now that it is paid.
        creditSalesCoupon(order);
        if (gatewayOffer) order.gatewayOffer = gatewayOffer;
        await orderRepository.save(order, session);

        // Advance fulfillment into `processing` only from the pre-payment state.
        // On a webhook retry the order is already processing → skip the transition
        // (paymentStatus above is already correct), so this stays idempotent.
        if (order.status === 'awaiting_payment') {
          const result = await orderStatusService.updateOrderStatus(orderId, 'processing', {
            userId: null,
            isAdmin: true,
            reason: 'payment_verified',
            notes: `Payment received via Razorpay. Payment ID: ${paymentData.id}`,
            metadata: { gatewayId: paymentData.id, transactionId: paymentData.id },
            session
          });
          if (!result.success) {
            throw new Error(`Failed to update order status: ${result.message}`);
          }
        }

        paymentId = paymentRecord._id;
        paidLater = !!order.payLater?.approvedAt;
        createdHere = true;
      });

      if (duplicateCapture) {
        // Only the delivery that recorded it alerts; a replay is a quiet no-op.
        if (createdHere) this._alertDuplicateCapture(orderId, paymentData);
        return {
          success: true,
          message: createdHere ? 'Extra payment on an already-paid order recorded for refund' : 'Extra payment already recorded',
          orderId,
          paymentId,
          alreadyProcessed: !createdHere,
          duplicateCapture: true
        };
      }

      // Post-commit side effects, only by the delivery that created the payment so
      // duplicate webhooks never double-send (see _afterOrderPaid).
      if (createdHere) this._afterOrderPaid(orderId, { paidLater });

      return {
        success: true,
        message: createdHere ? 'Payment processed successfully' : 'Payment already processed',
        orderId,
        paymentId,
        alreadyProcessed: !createdHere
      };
    } catch (error) {
      // A concurrent delivery may have won the race and the unique index rejected our
      // insert (WriteConflict retries exhausted, or a non-transient duplicate key). If a
      // payment row now exists for this capture, the end state is correct — report an
      // idempotent success instead of paging on-call with a critical alert.
      const isDuplicate =
        error?.code === 11000 || /writeconflict|duplicate key/i.test(error?.message || '');
      if (isDuplicate) {
        try {
          const existing = await paymentRepository.findByGatewayPaymentId(paymentData.id);
          if (existing) {
            return {
              success: true,
              message: 'Payment already processed (concurrent delivery)',
              orderId,
              paymentId: existing._id,
              alreadyProcessed: true
            };
          }
        } catch { /* fall through to error handling below */ }
      }

      if (process.env.SENTRY_DSN) {
        Sentry.withScope((scope) => {
          scope.setContext('payment_processing', { orderId, paymentId: paymentData.id, userId });
          scope.setTag('payment_action', 'process_payment_success');
          scope.setTag('severity', 'critical');
          Sentry.captureException(error);
        });
      }
      throw new Error(`Failed to process payment: ${error.message}`);
    } finally {
      await session.endSession();
    }
  }

  /**
   * One PART of a quotation-first sales order was paid (its own Razorpay link).
   *
   * Same guarantees as processPaymentSuccess, per part:
   *   - the captured amount must equal THIS part's amount exactly (else it throws
   *     "Amount mismatch" — never a silent accept);
   *   - one Payment row per gateway payment (unique gatewayPaymentId), so a
   *     duplicate or concurrent webhook settles to exactly one record;
   *   - the ORDER becomes paid — and the team workflow, invoice and alerts fire —
   *     only once, when the paid parts reach the order total.
   * A part paid on a link that was cancelled meanwhile (a race with Razorpay) is
   * still recorded: the money is real. If that takes the paid sum past the total,
   * it is logged loudly so an admin can refund the excess.
   */
  async processPaymentPart(orderId, linkId, paymentEntity) {
    if (paymentEntity.currency !== 'INR') {
      console.error(`[SECURITY] Currency mismatch! | Order: ${orderId} | Part link: ${linkId} | Got: ${paymentEntity.currency}`);
      throw new Error('Currency mismatch');
    }
    paymentEntity = await this._enrichEmiPlan(paymentEntity);

    const session = await mongoose.startSession();
    let orderNowPaid = false;
    let partNowPaid = false;
    let preOrderNowConfirmed = false;
    let isPreOrder = false;
    try {
      await session.withTransaction(async () => {
        orderNowPaid = false;
        partNowPaid = false;
        preOrderNowConfirmed = false;
        const order = await orderRepository.findById(orderId, [], session);
        isPreOrder = !!order?.preOrder?.bookingId;
        if (!order) throw new Error('Order not found');
        const part = (order.paymentParts || []).find((p) => p.linkId === linkId);
        if (!part) throw new Error('Payment part not found');

        const expected = Math.round(Number(part.amount) * 100);
        if (paymentEntity.amount !== expected) {
          console.error(`[SECURITY] Amount mismatch on payment part | Order: ${orderId} | Link: ${linkId} | Expected: ${expected} paise | Got: ${paymentEntity.amount} paise`);
          throw new Error('Amount mismatch');
        }

        // Idempotency: this capture is already recorded on this part.
        if (part.status === 'paid' && part.gatewayPaymentId === paymentEntity.id) return;
        if (part.status === 'paid') {
          // A second, different capture on one link — should be impossible (links
          // are single-use). Record nothing; flag it for a human.
          console.error(`[PAYMENT] Second capture ${paymentEntity.id} on already-paid part ${linkId} of order ${orderId} — refund it in Razorpay`);
          return;
        }

        let payment = await paymentRepository.findByGatewayPaymentId(paymentEntity.id, session);
        if (!payment) {
          payment = await paymentRepository.createPayment({
            order: order._id,
            user: order.user,
            amount: part.amount,
            currency: 'INR',
            paymentMethod: resolvePaymentMethod(paymentEntity),
            methodDetails: buildMethodDetails(paymentEntity),
            paymentGateway: 'razorpay',
            gatewayOrderId: paymentEntity.order_id,
            gatewayPaymentId: paymentEntity.id,
            status: 'completed',
            paymentDetails: { razorpay: paymentEntity, paymentPartLink: linkId },
          }, session);
        }

        if (part.status === 'cancelled') {
          console.error(`[PAYMENT] Part ${linkId} of order ${orderId} was paid after it was cancelled — recording the money`);
        }
        part.status = 'paid';
        part.gatewayPaymentId = paymentEntity.id;
        part.payment = payment._id;
        part.paidAt = new Date();
        partNowPaid = true;

        // Paid at the very moment the booking was cancelled: this money goes straight on
        // the refund list and never reopens the booking.
        if (isPreOrder && order.status === 'cancelled') {
          if (!order.preOrder.confirmedAt) Object.assign(order.preOrder, confirmationDates(part.paidAt, order.preOrder));
          order.preOrder.refunds = [...(order.preOrder.refunds || []), {
            part: part._id, payment: payment._id, gatewayPaymentId: paymentEntity.id, amount: part.amount,
          }];
          await orderRepository.save(order, session);
          return;
        }

        // Money moved here from another order ("Transfer to another order") is paid too.
        const paidPaise = (order.paymentParts || [])
          .filter((p) => p.status === 'paid')
          .reduce((sum, p) => sum + Math.round(Number(p.amount) * 100), 0)
          + transfersInPaise(order);
        const totalPaise = Math.round(Number(order.totalAmount) * 100);
        if (paidPaise > totalPaise) {
          console.error(`[PAYMENT] Order ${orderId} received ₹${paidPaise / 100} against ₹${totalPaise / 100} — refund the excess`);
        }

        if (order.paymentStatus !== 'paid' && paidPaise >= totalPaise) {
          order.paymentStatus = 'paid';
          if (isPreOrder) balanceReceived(order.preOrder, part.paidAt);
          stampRazorpayVerified(order, paymentEntity.id);
          // The first part paid stands as "the" payment for code that reads one.
          const firstPaid = [...order.paymentParts]
            .filter((p) => p.status === 'paid')
            .sort((a, b) => new Date(a.paidAt) - new Date(b.paidAt))[0];
          order.payment = firstPaid?.payment || payment._id;
          await orderRepository.save(order, session);
          if (order.status === 'awaiting_payment') {
            const result = await orderStatusService.updateOrderStatus(orderId, 'processing', {
              userId: null,
              isAdmin: true,
              reason: 'payment_verified',
              notes: `Fully paid via Razorpay in ${order.paymentParts.filter((p) => p.status === 'paid').length} payment(s)`
                + `${transfersInPaise(order) > 0 ? ` plus ₹${transfersInPaise(order) / 100} moved from another order` : ''}. Last: ${paymentEntity.id}`,
              metadata: { gatewayId: paymentEntity.id, transactionId: paymentEntity.id },
              session,
            });
            if (!result.success) throw new Error(`Failed to update order status: ${result.message}`);
          } else if (isPreOrder && order.status === 'processing') {
            // A booking counts as the customer's purchase from here, not from its token.
            await orderStatusService._syncCrmOnStatus(order, 'processing', session);
          }
          orderNowPaid = true;
        } else if (order.preOrder?.bookingId && !order.preOrder.confirmedAt
          && order.status === 'awaiting_payment' && paidPaise >= toPaise(order.preOrder.token)) {
          // The 50% token: the booking is confirmed and goes to the teams, in this same
          // transaction. paymentStatus stays `pending`: the balance is still owed.
          Object.assign(order.preOrder, confirmationDates(part.paidAt, order.preOrder));
          order.paymentStatus = 'pending'; // a failed or expired attempt before this one
          order.payment = payment._id;
          await orderRepository.save(order, session);
          const result = await orderStatusService.updateOrderStatus(orderId, 'processing', {
            userId: null,
            isAdmin: true,
            reason: 'preorder_token_verified',
            notes: `Pre-order ${order.preOrder.bookingId} confirmed: token ₹${part.amount} paid (${paymentEntity.id}). Balance due before dispatch.`,
            metadata: { gatewayId: paymentEntity.id, transactionId: paymentEntity.id },
            preOrderConfirmed: true,
            session,
          });
          if (!result.success) throw new Error(`Failed to confirm the pre-order: ${result.message}`);
          preOrderNowConfirmed = true;
        } else {
          if (order.preOrder?.bookingId && order.status === 'cancelled') {
            console.error(`[PAYMENT] Pre-order ${order.preOrder.bookingId} (order ${orderId}) was paid after it was cancelled — refund ${paymentEntity.id}`);
          }
          await orderRepository.save(order, session);
        }
      });
    } catch (error) {
      // A concurrent delivery recorded it first (unique gatewayPaymentId) — fine.
      if (error?.code === 11000 || /writeconflict|duplicate key/i.test(error?.message || '')) {
        const existing = await paymentRepository.findByGatewayPaymentId(paymentEntity.id);
        if (existing) return { partPaid: false, orderPaid: false, alreadyProcessed: true };
      }
      throw error;
    } finally {
      await session.endSession();
    }

    if (orderNowPaid) this._afterOrderPaid(orderId, { preOrder: isPreOrder });
    // Post-commit and only by the delivery that confirmed it, so a retry never re-sends.
    if (preOrderNowConfirmed) this._afterPreOrderConfirmed(orderId);
    return { partPaid: partNowPaid, orderPaid: orderNowPaid, alreadyProcessed: !partNowPaid };
  }

  /** A pre-order's token was verified: the customer's confirmation and the teams' alert. */
  _afterPreOrderConfirmed(orderId) {
    if (!process.env.REDIS_URL) return;
    for (const job of ['send-preorder-confirmation', 'send-staff-preorder-confirmed-alert']) {
      getNotificationsQueue()
        .add(job, { orderId: String(orderId) })
        .catch((err) => console.error(`[Queue] Failed to enqueue ${job} for ${orderId}:`, err.message));
    }
  }

  /**
   * The one place an EXTRA charge paid online becomes paid — the verified
   * payment_link.paid webhook and the reconciliation sweep both land here.
   *
   *   - settled only for EXACTLY the extra's own amount;
   *   - one Payment row per gateway payment (unique gatewayPaymentId);
   *   - extra, Payment and lifetime spend commit together, once;
   *   - the Order is not touched: not its total, status, paid date or invoice.
   *
   * Paid after it was cancelled, or on an order closed meanwhile: the money is real,
   * so it is recorded and goes straight on the Admin's refund list.
   */
  async processExtraPayment(extraId, linkId, paymentEntity) {
    if (paymentEntity.currency !== 'INR') {
      console.error(`[SECURITY] Currency mismatch! | Extra: ${extraId} | Got: ${paymentEntity.currency}`);
      throw new Error('Currency mismatch');
    }
    paymentEntity = await this._enrichEmiPlan(paymentEntity);

    const session = await mongoose.startSession();
    let nowPaid = false;
    try {
      await session.withTransaction(async () => {
        nowPaid = false;
        const extra = await orderExtraChargeRepository.model.findById(extraId).session(session);
        if (!extra) throw new Error('Extra charge not found');
        const link = (extra.links || []).find((l) => l.id === linkId);
        if (!link) throw new Error('Extra charge link not found');

        const expected = Math.round(Number(extra.amount) * 100);
        if (paymentEntity.amount !== expected) {
          console.error(`[SECURITY] Amount mismatch on extra charge | Extra: ${extraId} | Expected: ${expected} paise | Got: ${paymentEntity.amount} paise`);
          throw new Error('Amount mismatch');
        }
        if (extra.status === 'paid') {
          if (extra.gatewayPaymentId !== paymentEntity.id) {
            console.error(`[PAYMENT] Second capture ${paymentEntity.id} on paid extra ${extraId} — refund it in Razorpay`);
          }
          return;
        }

        let payment = await paymentRepository.findByGatewayPaymentId(paymentEntity.id, session);
        if (!payment) {
          payment = await paymentRepository.createPayment({
            order: extra.order,
            user: extra.user,
            amount: extra.amount,
            currency: 'INR',
            paymentMethod: resolvePaymentMethod(paymentEntity),
            methodDetails: buildMethodDetails(paymentEntity),
            paymentGateway: 'razorpay',
            gatewayOrderId: paymentEntity.order_id,
            gatewayPaymentId: paymentEntity.id,
            status: 'completed',
            paymentDetails: { razorpay: paymentEntity, extraChargeLink: linkId },
          }, session);
        }

        const order = await orderRepository.findById(extra.order, [], session);
        const wasDead = ['cancelled', 'rejected'].includes(extra.status);
        const now = new Date();
        extra.status = 'paid';
        extra.paidVia = 'razorpay';
        extra.paidAt = now;
        extra.gatewayPaymentId = paymentEntity.id;
        extra.payment = payment._id;
        link.status = 'paid';
        extra.history.push({ at: now, byName: 'Razorpay', action: 'paid', note: paymentEntity.id });
        if (wasDead || isOrderClosed(order)) {
          console.error(`[PAYMENT] Extra ${extraId} paid after it or its order closed — on the Admin refund list`);
          extra.refund = { status: 'due', dueReason: wasDead ? 'Paid after the extra was cancelled' : `Paid after the order was ${order.status}` };
          extra.history.push({ at: now, action: 'refund_due', note: extra.refund.dueReason });
        }
        await applyPaidProductChange(extra, order, { session, paidAt: now });
        await extra.save({ session });
        if (extra.user) await userRepository.incrementSpend(extra.user, { amountPaise: expected }, session);
        nowPaid = true;
      });
    } catch (error) {
      if (error?.code === 11000 || /writeconflict|duplicate key/i.test(error?.message || '')) {
        const existing = await paymentRepository.findByGatewayPaymentId(paymentEntity.id);
        if (existing) return { paid: false, alreadyProcessed: true };
      }
      throw error;
    } finally {
      await session.endSession();
    }
    if (nowPaid) await afterExtraPaid(extraId);
    return { paid: nowPaid, alreadyProcessed: !nowPaid };
  }

  /**
   * Everything that happens once an order is PAID, after the transaction commits:
   * invoice + admin + team alerts (queue), affiliate accrual, Meta CAPI Purchase.
   * Called exactly once per order — by processPaymentSuccess (one payment) or by
   * processPaymentPart when the LAST part is paid. Best-effort and never throws:
   * the money is already captured.
   */
  _alertDuplicateCapture(orderId, paymentData) {
    const gatewayPaymentId = paymentData.id;
    const amountRupees = (Number(paymentData.amount) || 0) / 100;
    console.error(`[Payment] EXTRA capture on an already-paid order | Order: ${orderId} | Payment: ${gatewayPaymentId} | ₹${amountRupees} — refund needed`);
    // Without a DSN Sentry is not initialised and this is a no-op.
    Sentry.withScope((scope) => {
      scope.setContext('duplicate_capture', { orderId, gatewayPaymentId, amountRupees });
      scope.setTag('payment_action', 'duplicate_capture');
      scope.setTag('severity', 'critical');
      Sentry.captureMessage(`Duplicate payment captured on already-paid order ${orderId}`, 'error');
    });
    // Accounts/support inbox. jobId keeps it to one email per extra capture.
    if (process.env.REDIS_URL) {
      getNotificationsQueue()
        .add('send-admin-duplicate-payment-alert', { orderId, gatewayPaymentId }, { jobId: `duplicate-capture-${gatewayPaymentId}` })
        .catch((err) =>
          console.error(`[Queue] Failed to enqueue send-admin-duplicate-payment-alert for ${orderId}:`, err.message)
        );
    }
  }

  /**
   * @param {string} orderId
   * @param {{ paidLater?: boolean }} [opts] paidLater: a "Ship before payment" order
   *   has just been paid. It is already with the teams (often delivered), so the
   *   "new paid order — check stock" alerts and the "order confirmed" WhatsApp would
   *   be wrong; accounts and the seller get a "payment received" alert instead.
   *   The invoice, affiliate and Meta steps are the same as any paid order.
   */
  _afterOrderPaid(orderId, { paidLater = false, preOrder = false } = {}) {
    // The teams have worked on these since before they were paid: "new order" would be wrong.
    const alreadyKnown = paidLater || preOrder;
    // ── Order confirmation + invoice email (best-effort, post-commit) ─────────
    // Enqueued only after the transaction commits so a rolled-back payment never
    // emails an invoice, and only by the delivery that actually created the payment
    // so duplicate webhooks don't double-enqueue. A Redis/queue failure must not
    // fail the payment itself.
    if (process.env.REDIS_URL) {
      const queue = getNotificationsQueue();
      queue
        .add('send-order-invoice', { orderId })
        .catch((err) =>
          console.error(`[Queue] Failed to enqueue send-order-invoice for ${orderId}:`, err.message)
        );
      if (paidLater) {
        queue
          .add('send-staff-pay-later-paid-alert', { orderId })
          .catch((err) =>
            console.error(`[Queue] Failed to enqueue send-staff-pay-later-paid-alert for ${orderId}:`, err.message)
          );
      }
      if (preOrder) {
        queue
          .add('send-staff-preorder-paid-alert', { orderId })
          .catch((err) =>
            console.error(`[Queue] Failed to enqueue send-staff-preorder-paid-alert for ${orderId}:`, err.message)
          );
      }
      // WhatsApp "order confirmed" beside the invoice email — same create-once gate.
      if (!alreadyKnown) enqueueOrderWhatsApp(orderId, 'confirmed');

      // Tell the support inbox there is a paid order to fulfil. Same
      // create-once gate as the invoice, so a duplicate webhook can't re-alert.
      if (!alreadyKnown) queue
        .add('send-admin-order-placed-alert', { orderId })
        .catch((err) =>
          console.error(`[Queue] Failed to enqueue send-admin-order-placed-alert for ${orderId}:`, err.message)
        );

      // Every paid order now enters the team workflow (website or sales panel):
      // tell the Accounts, Procurement and Operations heads, and the sales person
      // on their own orders. Same create-once gate, so a webhook retry can't re-alert.
      if (!alreadyKnown) queue
        .add('send-staff-sales-paid-alert', { orderId })
        .catch((err) =>
          console.error(`[Queue] Failed to enqueue send-staff-sales-paid-alert for ${orderId}:`, err.message)
        );
    }

    /*
      ── Affiliate commission accrual (best-effort, once) ──────────────────────
      Same `createdHere` gate as the emails above, so a duplicate webhook cannot
      double-credit an affiliate — and the partial-unique {order, type:'accrual'}
      index is the second line of defence for two concurrent deliveries that each
      believe they created the payment.

      Fire-and-forget on purpose: this is OUR cost ledger, not the customer's money.
      A failure here must never fail a payment that has already been captured. It is
      recoverable — the row can be written by hand — whereas a thrown capture is not.

      Deliberately NOT moved inside the transaction above. It writes only
      AffiliateCommission rows, never the Order, which is exactly what keeps it clear
      of the WiredTiger self-deadlock that once made every capture fail after ~180s.
    */
    {
      affiliateCommissionService
        .accrueForOrder(orderId)
        .catch((err) =>
          console.error(`[Affiliate] Commission accrual failed for ${orderId}:`, err.message)
        );
    }

    // ── Meta Conversions API: server-side Purchase (best-effort, once) ────────
    // Same create-once gate as the emails, so duplicate webhooks never double-
    // count. Deduped against the client Pixel by event_id = order id. Fetched
    // WITH product+user populated so content_ids and hashed identifiers resolve.
    // Fire-and-forget: a Meta outage must never fail a captured payment.
    if (metaCapiService.isEnabled()) {
      orderRepository
        .findWithPopulated(orderId)
        .then((populated) => (populated ? metaCapiService.sendPurchaseEvent(populated) : null))
        .catch((err) => console.error(`[MetaCAPI] Purchase dispatch failed for ${orderId}:`, err.message));
    }
  }

  /**
   * Issue a refund against a captured Razorpay payment.
   *
   * The Refund API executes immediately — there is NO dashboard-approval step. For
   * `normal` speed the refund lands in the customer's account over ~5-7 days and the
   * returned `status` is `pending`/`processing`; the terminal `processed`/`failed`
   * outcome arrives asynchronously via the refund.* webhook. Callers should treat a
   * successful return here as "refund accepted", not "money delivered".
   *
   * @param {string} paymentId - Razorpay payment id (pay_...) to refund
   * @param {number} amountPaise - Amount to refund in paise (must be ≤ captured amount)
   * @param {Object} [opts]
   * @param {string} [opts.orderId] - Internal order id, stamped into refund notes so the
   *                                  webhook can resolve the order (mirrors payment.notes).
   * @param {string} [opts.returnId] - ReturnRequest id, stamped into refund notes so the
   *                                  webhook reconciles the authoritative per-return record
   *                                  (an order may have several returns; the order-level
   *                                  refundDetails summary can only hold one).
   * @param {string} [opts.reason] - Free-text reason, stored in refund notes.
   * @param {string} [opts.speed='normal'] - 'normal' (free) or 'optimum' (instant, fee).
   * @param {Set<string>} [opts.knownRefundIds] - every Razorpay refund id the order already
   *                                  records. When given, a live refund on the payment that
   *                                  is NOT in it blocks the send (code
   *                                  `unrecorded_gateway_refund`).
   * @returns {Promise<{success: boolean, refundId: string, status: string, amount: number}>}
   * @throws {Error} with `code` forbidden | insufficient_balance | already_refunded | other
   *                 and a plain-words message (utils/gatewayRefundErrors.js).
   */
  async refundPayment(paymentId, amountPaise, {
    orderId, returnId, cancellationId, extraChargeId, preOrderPartId, reason, speed = 'normal', knownRefundIds,
  } = {}) {
    if (!paymentId || !amountPaise) {
      throw new Error('paymentId and amount are required');
    }

    const instance = await this._instance();

    /*
      Two checks against what Razorpay already holds for this payment, both BEFORE any
      money moves, both from one listing:

      1. ONE refund per cancellation / return / extra charge, even across a lost reply.
         If Razorpay created the refund but its answer never reached us (timeout,
         dropped connection), the caller marks the record "failed" and the admin presses
         Retry. Razorpay only refuses refunds over the CAPTURED amount, so a second
         PARTIAL refund would go through and the customer would be paid twice. So look
         for a refund this record already made (tagged with its record id in `notes`)
         and adopt it.

      2. No refund on top of one we have no record of (`knownRefundIds`, passed by the
         order refund paths). A refund issued by hand in the Razorpay dashboard carries
         no notes, so its webhook resolves to nothing and our records still say "due".
         Sending again would pay the customer twice wherever the capture still had
         room. Refuse, and point at Check Razorpay, which records it.

      If Razorpay cannot be asked, refuse rather than refund blind — the record stays
      retryable.
    */
    const recordNote = cancellationId ? ['cancellationId', String(cancellationId)]
      : returnId ? ['returnId', String(returnId)]
        : extraChargeId ? ['extraChargeId', String(extraChargeId)]
          : preOrderPartId ? ['preOrderPartId', String(preOrderPartId)]
            : null;
    if (recordNote || knownRefundIds) {
      let refunds;
      try {
        refunds = await this.listPaymentRefunds(paymentId, { instance });
      } catch (error) {
        const desc = gatewayDescription(error);
        console.error(`[Razorpay] could not list refunds for ${paymentId} before refunding:`, desc);
        throw new Error(`Could not check Razorpay for an earlier refund — nothing was refunded. Try again in a minute. (${desc})`);
      }

      const existing = recordNote
        && refunds.find((r) => r?.notes?.[recordNote[0]] != null
          && String(r.notes[recordNote[0]]) === recordNote[1] && r.status !== 'failed');
      if (existing) {
        console.warn(`[Razorpay] adopting existing refund ${existing.id} for ${recordNote[0]}=${recordNote[1]} (an earlier reply was lost)`);
        return { success: true, refundId: existing.id, status: existing.status, amount: existing.amount, adopted: true };
      }

      if (knownRefundIds) {
        const unrecorded = unrecordedGatewayRefunds(refunds, knownRefundIds);
        if (unrecorded.length) {
          const paise = sumPaise(unrecorded);
          const err = new Error(
            `Nothing was sent: Razorpay already shows ₹${fromPaise(paise)} refunded on this payment `
            + `that is not recorded here (${unrecorded.map((r) => r.id).join(', ')}). `
            + 'Press Check Razorpay to record it.');
          err.code = 'unrecorded_gateway_refund';
          throw err;
        }
      }
    }

    try {
      const refund = await instance.payments.refund(paymentId, {
        amount: amountPaise,
        speed,
        notes: {
          orderId: orderId || '',
          // Present only for return-refunds; routes the webhook to the authoritative
          // ReturnRequest so multi-return orders reconcile per-return, not per-order.
          ...(returnId ? { returnId } : {}),
          // Same idea for a PARTIAL cancellation: the authoritative record is the
          // Order.cancellations[] entry, not order.refundDetails, because one order can
          // hold several cancellation refunds that would otherwise fight over that
          // single summary field. Without this the webhook has nothing to route on and
          // a normal-speed refund never leaves `processing`.
          ...(cancellationId ? { cancellationId } : {}),
          // An extra charge has its own refund record and its own payment.
          ...(extraChargeId ? { extraChargeId } : {}),
          // A pre-order's token and balance are refunded each on its own payment.
          ...(preOrderPartId ? { preOrderPartId } : {}),
          reason: reason || 'order_cancelled'
        }
      });

      /*
        "We've started your refund" — every Razorpay refund passes through here, so this
        is the one place to send it. Not for:
          • a return refund — returnCustomerEmailService already sends its own refund
            email when the return refund is issued;
          • an extra-charge refund — a separate payment with its own receipt flow;
          • an instant refund already `processed` — the "refund processed" email from
            the refund.processed webhook follows straight away and says it all.
        One email per refund id (jobId + notifiedStatuses), so a retried call that
        Razorpay de-duplicates cannot double-send either.
      */
      if (orderId && !returnId && !extraChargeId && refund.status !== 'processed') {
        enqueueRefundStartedEmail(orderId, refund.id, (refund.amount || amountPaise) / 100);
        enqueueOrderWhatsApp(orderId, 'refund_initiated', {
          occurrence: refund.id, amount: (refund.amount || amountPaise) / 100,
        });
      }

      return {
        success: true,
        refundId: refund.id,
        status: refund.status, // 'pending' | 'processed' | 'failed'
        amount: refund.amount
      };
    } catch (error) {
      // Plain words for the order page ("Last attempt failed: …"), Razorpay's own
      // wording kept in brackets so nothing is hidden.
      const described = describeGatewayRefundError(error);
      console.error(`[Razorpay] refund failed for payment ${paymentId} (${described.code}):`, described.raw);
      const err = new Error(described.message);
      err.code = described.code;
      err.gatewayDescription = described.raw;
      throw err;
    }
  }

  /** A Razorpay SDK client for this service's keys. */
  async _instance() {
    const Razorpay = await import('razorpay');
    return new Razorpay.default({ key_id: this.key_id, key_secret: this.key_secret });
  }

  /**
   * Every refund Razorpay holds against one payment (any status).
   *
   * Asks GET /payments/:id/refunds first. Our live key is refused there with 403
   * "Access is forbidden" (seen on every payment, 2026-12-04) while GET /refunds is
   * allowed, so on a 403 this falls back to listing the account's refunds created since
   * the payment and keeping this payment's. Both are bounded; past the bound it throws
   * rather than return a list that might be missing the one refund that matters.
   *
   * @param {string} paymentId - pay_...
   * @param {object} [opts]
   * @param {object} [opts.instance] - an SDK client to reuse
   * @param {object} [opts.payment] - the payment entity, when the caller already has it
   * @returns {Promise<Array<object>>} Razorpay refund entities
   */
  async listPaymentRefunds(paymentId, { instance, payment } = {}) {
    const rz = instance || await this._instance();

    try {
      const out = [];
      for (let skip = 0; skip < MAX_PAYMENT_REFUNDS; skip += REFUND_PAGE) {
        const res = await rz.payments.fetchMultipleRefund(paymentId, { count: REFUND_PAGE, skip });
        const items = res?.items || [];
        out.push(...items);
        if (items.length < REFUND_PAGE) return out;
      }
      throw new Error(`More than ${MAX_PAYMENT_REFUNDS} refunds on ${paymentId}`);
    } catch (error) {
      if (!isForbidden(error)) throw error;
    }

    const entity = payment || await readWithRetry(() => rz.payments.fetch(paymentId));
    // A minute of slack either side of the payment's own timestamp: a refund can never
    // predate its payment, and clocks are Razorpay's on both sides.
    const from = Math.max(0, Number(entity?.created_at || 0) - 60);
    const out = [];
    for (let skip = 0; skip < MAX_ACCOUNT_REFUND_SCAN; skip += REFUND_PAGE) {
      const res = await readWithRetry(() => rz.refunds.all({ from, count: REFUND_PAGE, skip }));
      const items = res?.items || [];
      out.push(...items.filter((r) => r?.payment_id === paymentId));
      if (items.length < REFUND_PAGE) return out;
    }
    throw new Error(`Too many refunds on the account since ${paymentId} to check safely`);
  }

  /**
   * One refund, by its Razorpay id. Read-only.
   * @param {string} refundId - rfnd_...
   * @returns {Promise<object>} the Razorpay refund entity
   */
  async fetchRefund(refundId) {
    const instance = await this._instance();
    return readWithRetry(() => instance.refunds.fetch(refundId));
  }

  /**
   * What Razorpay says has gone back on one payment: the payment's captured and
   * refunded totals, plus every refund on it. Read-only.
   *
   * @param {string} paymentId - pay_...
   * @returns {Promise<{ amountPaise: number, amountRefundedPaise: number,
   *   status: string, refunds: Array<object> }>}
   */
  async fetchPaymentRefundState(paymentId) {
    const instance = await this._instance();
    const payment = await readWithRetry(() => instance.payments.fetch(paymentId));
    const refunds = await this.listPaymentRefunds(paymentId, { instance, payment });
    return {
      amountPaise: Number(payment?.amount) || 0,
      amountRefundedPaise: Number(payment?.amount_refunded) || 0,
      status: payment?.status,
      refunds,
    };
  }

  /**
   * Fetch every payment Razorpay has recorded against one of our gateway orders.
   * Used by the reconciliation sweep to discover captures whose webhook never
   * arrived. Encapsulates the SDK so callers stay transport-agnostic.
   * @param {string} razorpayOrderId - gateway order id (order_...)
   * @returns {Promise<Array<Object>>} payment entities (possibly empty)
   */
  async fetchOrderPayments(razorpayOrderId) {
    if (!razorpayOrderId) return [];
    const Razorpay = await import('razorpay');
    const instance = new Razorpay.default({ key_id: this.key_id, key_secret: this.key_secret });
    const res = await instance.orders.fetchPayments(razorpayOrderId);
    return res?.items || [];
  }

  /**
   * Payments across every attempt on an order (each Retry opened its own Razorpay
   * order). One attempt that cannot be read never hides the others: its error is
   * logged and returned in `errors` for the caller to weigh.
   * @returns {Promise<{payments: Array<Object>, errors: Array<Error>}>}
   */
  async fetchAttemptPayments(order) {
    const ids = razorpayAttemptIds(order).slice(0, MAX_ATTEMPTS_CHECKED);
    const results = await Promise.allSettled(ids.map((id) => this.fetchOrderPayments(id)));
    const payments = [];
    const errors = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') payments.push(...(r.value || []));
      else {
        console.warn(`[Payment] Could not list payments on ${ids[i]}:`, r.reason?.message);
        errors.push(r.reason);
      }
    });
    return { payments, errors };
  }

  /**
   * Reconcile a single stuck order against Razorpay. Asks the gateway for the
   * payments on every attempt the order made; if a CAPTURED one exists and matches
   * our amount/currency, it is driven through the SAME idempotent success path the
   * webhook uses. This is the safety net for a missed/misconfigured webhook — money
   * captured at the gateway can never be silently stranded in awaiting_payment.
   *
   * Idempotent and safe to run repeatedly: _validatePaymentAgainstOrder reports an
   * already-processed capture, and processPaymentSuccess is itself idempotent.
   *
   * @param {Object} order - our Order doc (needs _id, razorpayOrderId, totalAmount, user)
   * @returns {Promise<{recovered: boolean, reason?: string, paymentId?: string, attempts?: number}>}
   */
  async reconcileOrder(order) {
    if (!order?.razorpayOrderId) return { recovered: false, reason: 'no_razorpay_order' };

    const { payments, errors } = await this.fetchAttemptPayments(order);
    // Only a CAPTURED payment means money actually left the customer. `authorized`
    // (not captured) or `failed`/`created` must not confirm the order.
    const captures = payments.filter((p) => p.status === 'captured');
    // `attempts` = how many payments the customer started, over all Razorpay orders.
    // Zero means they never paid (closed the checkout before trying), so Razorpay
    // has no webhook to send — the sweep's liveness alert must not count it.
    const attempts = payments.length;
    // No capture seen, but an attempt could not be read: that is "unknown", not "unpaid".
    if (!captures.length && errors.length) throw errors[0];
    if (!captures.length) return { recovered: false, reason: attempts ? 'no_captured_payment' : 'no_payment_attempt', attempts };

    // Amount/currency guard (throws on mismatch — a real security anomaly the caller
    // will surface to Sentry) + idempotency check, identical to the webhook path.
    // A capture that fails it must not hide a good one on another attempt, so the
    // error is only thrown when no capture passes.
    let paid = null;
    let rejection = null;
    for (const payment of captures) {
      try {
        paid = { payment, ...(await this._validatePaymentAgainstOrder(order, payment)) };
        break;
      } catch (err) {
        rejection ??= err;
      }
    }
    if (!paid) throw rejection;

    const orderId = order._id.toString();
    const userId = order.user?.toString();
    if (!paid.alreadyProcessed) {
      await this.processPaymentSuccess(orderId, paid.payment, userId, { gatewayOffer: paid.gatewayOffer });
    }

    // The order is paid now, so any other capture is an extra charge: the same path
    // records it for refund and alerts accounts. Failing here must not undo the above.
    for (const extra of captures.filter((p) => p.id !== paid.payment.id)) {
      try {
        await this.processPaymentSuccess(orderId, extra, userId);
      } catch (err) {
        console.error(`[Payment] Could not record extra capture ${extra.id} on order ${orderId}:`, err.message);
      }
    }

    if (paid.alreadyProcessed) return { recovered: false, reason: 'already_processed', attempts };
    return { recovered: true, paymentId: paid.payment.id, attempts };
  }

  /**
   * Map a Razorpay payment to our internal payment method.
   *
   * Delegates to utils/paymentMethodDetails.js — accepts the whole payment entity so a
   * debit card (`method: 'card'` + `card.type: 'debit'`) is distinguishable from a credit
   * card. A bare method string is still accepted for older callers, and degrades to the
   * previous card→credit_card behaviour.
   *
   * @param {Object|string} payment - Razorpay payment entity, or a bare method string
   * @returns {string} Internal payment method
   */
  getPaymentMethodFromRazorpay(payment) {
    return resolvePaymentMethod(payment);
  }

  /**
   * Best-effort enrichment of an EMI payment with its plan (issuer, tenure, rate).
   *
   * The webhook payload carries `card.issuer`/`card.type` but not the tenure — that
   * needs a fetch with `expand[]=emi`. Support cannot answer "why am I being charged
   * interest?" without it, so we go and get it.
   *
   * Deliberately called BEFORE the payment transaction opens and deliberately
   * swallowing every error: this is reporting metadata, and a gateway hiccup here must
   * never abort a capture and strand the customer's money in an unrecorded state.
   *
   * HARD-BOUNDED. This runs inside the webhook handler, which has its own latency
   * budget at Razorpay's end — a slow fetch here would delay our 200 and earn a webhook
   * retry, turning a cosmetic metadata call into duplicate deliveries. The SDK has no
   * usable default timeout, so the call is raced against one and simply abandoned if it
   * loses; the payment records without tenure/rate, which is exactly the pre-existing
   * behaviour.
   *
   * @param {Object} paymentData - Razorpay payment entity
   * @returns {Promise<Object>} the entity, plan-enriched where possible
   */
  async _enrichEmiPlan(paymentData) {
    const isEmi = paymentData?.method === 'emi' || paymentData?.method === 'cardless_emi';
    if (!isEmi || paymentData.emi_plan || paymentData.emi) return paymentData;

    try {
      const Razorpay = await import('razorpay');
      const instance = new Razorpay.default({ key_id: this.key_id, key_secret: this.key_secret });
      const expanded = await Promise.race([
        instance.payments.fetch(paymentData.id, { 'expand[]': 'emi' }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('EMI plan fetch timed out')), EMI_ENRICHMENT_TIMEOUT_MS)
        ),
      ]);
      // Merge rather than replace: the caller's entity is the signature-verified one.
      if (expanded?.emi || expanded?.emi_plan) {
        return { ...paymentData, emi: expanded.emi, emi_plan: expanded.emi_plan };
      }
    } catch (error) {
      console.warn(`[Razorpay] EMI plan enrichment skipped for ${paymentData.id}: ${error.message}`);
    }
    return paymentData;
  }

  /**
   * Handle Razorpay webhook events (SECURED)
   * @param {Object} webhookData - Parsed webhook data (already signature-verified)
   * @param {string} eventType - Event type (validated whitelist)
   * @returns {Promise<Object>} Processing result
   */
  async handleWebhook(webhookData, eventType) {
    try {
      const payload = webhookData.payload;
      
      switch (eventType) {
        case 'payment.captured':
          // SECURITY STEP 5: Cross-check order in DB
          await this.handlePaymentCaptured(payload);
          break;
          
        case 'payment_link.paid':
          // A Razorpay Payment Link (offline "collect payment" flow) was paid.
          await this.handlePaymentLinkPaid(payload);
          break;

        case 'payment.failed':
          // Payment failed - update payment record
          await this.handlePaymentFailure(payload.payment.entity);
          break;
          
        case 'order.paid':
          // Order paid - redundant with payment.captured, but handle safely
          console.log('[Webhook] Order paid event (redundant):', payload.order.entity.id);
          break;

        case 'refund.processed':
          // Terminal success for a normal-speed refund — money has left our balance
          // and reached the customer. Flip refundDetails → completed.
          await this.applyRefundWebhook(payload.refund.entity, 'completed');
          break;

        case 'refund.failed':
          // Terminal failure — the refund could not be completed at the gateway.
          await this.applyRefundWebhook(payload.refund.entity, 'failed');
          break;

        default:
          // Should not reach here (filtered by route)
          console.log('[Webhook] Unhandled event type:', eventType);
      }
      
      return {
        success: true,
        message: 'Webhook processed successfully'
      };
    } catch (error) {
      // Capture webhook processing errors in Sentry
      if (process.env.SENTRY_DSN) {
        Sentry.withScope((scope) => {
          scope.setContext('webhook_processing', { 
            eventType,
            eventId: webhookData?.id
          });
          scope.setTag('payment_action', 'handle_webhook');
          Sentry.captureException(error);
        });
      }
      throw new Error(`Webhook processing failed: ${error.message}`);
    }
  }
  
  /**
   * Shared webhook payment integrity guard. Validates the captured amount
   * (rounded to paise — a floating rupee total must NOT false-mismatch against a
   * link created with Math.round) and the currency against our order, and reports
   * whether this gateway payment was already processed (idempotency). Throws on a
   * real amount/currency mismatch.
   * @returns {Promise<{alreadyProcessed: boolean}>}
   */
  async _validatePaymentAgainstOrder(order, paymentEntity) {
    if (paymentEntity.currency !== 'INR') {
      console.error(`[SECURITY] Currency mismatch! | Order: ${order._id} | Expected: INR | Got: ${paymentEntity.currency}`);
      throw new Error('Currency mismatch');
    }
    const expected = Math.round((order.totalAmount || 0) * 100); // paise
    let gatewayOffer = null;
    // An already-paid order: this capture can only be an extra charge, and
    // processPaymentSuccess records it for refund whatever its amount. Rejecting a
    // mismatch here would 500 every retry and leave the customer's money unrecorded.
    if (order.paymentStatus === 'paid') {
      const existingPayment = await paymentRepository.findByGatewayPaymentId(paymentEntity.id);
      return { alreadyProcessed: !!(existingPayment && existingPayment.status === 'completed'), gatewayOffer };
    }
    if (paymentEntity.amount !== expected) {
      // The one legitimate shortfall: a Razorpay offer applied at checkout. Anything
      // else — more than the total, or less without Razorpay vouching for it — is
      // the anomaly this guard exists for.
      gatewayOffer = paymentEntity.amount > 0 && paymentEntity.amount < expected
        ? await this._resolveGatewayOffer(order, paymentEntity, expected)
        : null;
      if (!gatewayOffer) {
        console.error(`[SECURITY] Amount mismatch! | Order: ${order._id} | Expected: ${expected} paise | Got: ${paymentEntity.amount} paise`);
        throw new Error('Amount mismatch');
      }
      console.log(`[Payment] Razorpay offer accepted | Order: ${order._id} | Paid ${paymentEntity.amount} of ${expected} paise | Offer: ${gatewayOffer.offerIds.join(',')}`);
    }
    // order.payment is an ObjectId reference — query the Payment collection by the
    // gateway payment id for the real processed status.
    const existingPayment = await paymentRepository.findByGatewayPaymentId(paymentEntity.id);
    return { alreadyProcessed: !!(existingPayment && existingPayment.status === 'completed'), gatewayOffer };
  }

  /** GET a Razorpay REST resource with our keys. Server-to-server; never trusts the client. */
  async _razorpayGet(path) {
    const auth = Buffer.from(`${this.key_id}:${this.key_secret}`).toString('base64');
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Razorpay GET ${path.split('?')[0]} → ${res.status}`);
    return res.json();
  }

  /**
   * Is a short payment explained by a Razorpay offer? Every fact comes from
   * Razorpay's own API, never from the webhook body or the browser:
   *   1. the payment belongs to one of THIS order's Razorpay orders (any attempt);
   *   2. that Razorpay order is for our full total, Razorpay calls it `paid`, and
   *      what it received is exactly this payment;
   *   3. Razorpay lists at least one offer applied to the payment;
   *   4. when the offer's terms can be read, the shortfall is within its benefit.
   * Returns the offer snapshot for the order, or null (→ the caller rejects).
   * A Razorpay outage here is thrown, not swallowed: the webhook retries and the
   * hourly reconciliation tries again — a paid order must not be rejected for good
   * because an API call timed out.
   */
  async _resolveGatewayOffer(order, paymentEntity, expectedPaise) {
    if (!razorpayAttemptIds(order).includes(paymentEntity.order_id)) return null;

    const [rzpOrder, expanded] = await Promise.all([
      this._razorpayGet(`/orders/${encodeURIComponent(paymentEntity.order_id)}`),
      this._razorpayGet(`/payments/${encodeURIComponent(paymentEntity.id)}?expand[]=offers`),
    ]);
    if (rzpOrder.amount !== expectedPaise || rzpOrder.status !== 'paid') return null;
    if (rzpOrder.amount_paid !== paymentEntity.amount || expanded.amount !== paymentEntity.amount) return null;
    if (expanded.status !== 'captured') return null;

    const offerIds = (expanded.offers?.items || []).map((o) => o?.id).filter(Boolean);
    if (!offerIds.length) return null;

    const shortfallPaise = expectedPaise - paymentEntity.amount;
    const terms = await this._findOfferTerms(offerIds[0]);
    if (terms?.capPaise != null && shortfallPaise > terms.capPaise) {
      console.error(`[SECURITY] Offer shortfall exceeds its benefit | Order: ${order._id} | Short ${shortfallPaise} paise, offer cap ${terms.capPaise}`);
      return null;
    }

    return {
      offerIds,
      name: terms?.name || '',
      discount: shortfallPaise / 100,
      amountPaid: paymentEntity.amount / 100,
      paymentId: paymentEntity.id,
    };
  }

  /**
   * An offer's name and benefit cap, for display and the extra cap check. Razorpay
   * has no fetch-one-offer endpoint, so this walks the (bounded) offer list.
   * Best-effort: null when not found or the list is unavailable.
   */
  async _findOfferTerms(offerId) {
    try {
      for (let skip = 0; skip < 200; skip += 50) {
        const page = await this._razorpayGet(`/offers?count=50&skip=${skip}`);
        const offer = (page.items || []).find((o) => o.id === offerId);
        if (offer) {
          const benefit = offer.rules?.items?.[0]?.benefits?.items?.[0];
          const max = Number(benefit?.max_benefit_value) || 0;
          const flat = Number(benefit?.value) || 0;
          // Percentage offers carry a cap in max_benefit_value; flat ones only `value`.
          const capPaise = benefit?.type === 'instant_discount' ? (max > 0 ? max : flat) : null;
          return { name: offer.display_text || offer.name || '', capPaise: capPaise || null };
        }
        if (!page.has_more) break;
      }
    } catch (err) {
      console.warn(`[Payment] Could not read Razorpay offer ${offerId}:`, err.message);
    }
    return null;
  }

  /**
   * Handle payment.captured event (with full DB validation)
   * @param {Object} payload - Webhook payload
   */
  async handlePaymentCaptured(payload) {
    const paymentEntity = payload.payment.entity;
    const orderId = paymentEntity.notes?.orderId;

    // An extra charge is never the order's own payment: payment_link.paid settles it.
    if (paymentEntity.notes?.extraChargeId) return;

    // A payment made through a Payment Link carries no orderId on the payment
    // entity — the parallel `payment_link.paid` event resolves those. Ignore
    // gracefully (200) instead of throwing, so a link payment's payment.captured
    // doesn't 500 the webhook on every offline link sale.
    if (!orderId) {
      console.warn('[Webhook] payment.captured has no orderId in notes — ignoring (payment_link.paid handles link payments)');
      return;
    }

    // SECURITY: Find order in DB
    const order = await orderRepository.findById(orderId);
    if (!order) {
      console.error(`[SECURITY] Webhook payment for non-existent order: ${orderId}`);
      throw new Error('Order not found');
    }

    const { alreadyProcessed, gatewayOffer } = await this._validatePaymentAgainstOrder(order, paymentEntity);
    if (alreadyProcessed) {
      console.log(`[Webhook] Payment already processed for order: ${orderId}`);
      return;
    }

    // Process payment (same as frontend verification)
    console.log(`[Webhook] Processing payment for order: ${orderId}`);
    await this.processPaymentSuccess(orderId, paymentEntity, order.user?.toString(), { gatewayOffer });
  }

  /**
   * Handle payment_link.paid — the offline "collect payment" flow. Resolves our
   * order from the payment LINK entity (its `notes.orderId` / `reference_id`),
   * since a payment made via a link may not carry those on the payment entity.
   * Reuses the same amount/currency/idempotency guards and success path.
   * @param {Object} payload - webhook payload (payment_link.entity + payment.entity)
   */
  async handlePaymentLinkPaid(payload) {
    const link = payload.payment_link?.entity;
    const paymentEntity = payload.payment?.entity;
    if (!paymentEntity) {
      throw new Error('Missing payment entity in payment_link.paid');
    }

    // An EXTRA charge on an already-paid order: settled against its own amount, and
    // kept away from everything below, which is about the order's own payment.
    if (link?.id) {
      const extra = await orderExtraChargeRepository.findByLinkId(link.id);
      if (extra) {
        console.log(`[Webhook] Processing extra charge ${extra._id} (link ${link.id})`);
        await this.processExtraPayment(String(extra._id), link.id, paymentEntity);
        return;
      }
    }

    // Every link we make carries notes.orderId (createPaymentLink). A reference typed by
    // hand in the Razorpay dashboard can be any text, so it only counts if it is an id.
    const reference = mongoose.isValidObjectId(link?.reference_id) ? link.reference_id : null;
    const orderId = link?.notes?.orderId || reference || paymentEntity.notes?.orderId;
    if (!orderId) {
      // Not our link: money taken outside the panel. Retrying can never find an order, and
      // Razorpay switches a webhook off when deliveries keep failing for 24 hours. So answer
      // OK and tell a person instead. No order is touched.
      console.error(`[Webhook] payment_link.paid for a link not made here: ${link?.id}, payment ${paymentEntity.id}`);
      Sentry.withScope((scope) => {
        scope.setContext('unknown_payment_link', { linkId: link?.id, paymentId: paymentEntity.id, amountPaise: paymentEntity.amount });
        Sentry.captureMessage('Payment received on a Razorpay link that belongs to no order', 'error');
      });
      return;
    }

    const order = await orderRepository.findById(orderId);
    if (!order) {
      console.error(`[SECURITY] payment_link.paid for non-existent order: ${orderId}`);
      throw new Error('Order not found');
    }

    // A payment PART (quotation-first sales order): settled against that part's
    // own amount, never the order total.
    if (link?.id && (order.paymentParts || []).some((p) => p.linkId === link.id)) {
      console.log(`[Webhook] Processing payment part ${link.id} for order: ${orderId}`);
      await this.processPaymentPart(orderId, link.id, paymentEntity);
      return;
    }

    // Same amount (rounded)/currency/idempotency guards as a captured payment.
    const { alreadyProcessed, gatewayOffer } = await this._validatePaymentAgainstOrder(order, paymentEntity);
    if (alreadyProcessed) {
      console.log(`[Webhook] Payment link already processed for order: ${orderId}`);
      return;
    }

    // Ensure downstream code that reads notes.orderId still works.
    paymentEntity.notes = { ...(paymentEntity.notes || {}), orderId };
    console.log(`[Webhook] Processing payment-link payment for order: ${orderId}`);
    await this.processPaymentSuccess(orderId, paymentEntity, order.user?.toString(), { gatewayOffer });
  }

  /**
   * Handle payment failure
   * @param {Object} paymentEntity - Razorpay payment entity
   * @returns {Promise<void>}
   */
  async handlePaymentFailure(paymentEntity) {
    try {
      const paymentRecord = await paymentRepository.findByGatewayPaymentId(paymentEntity.id);
      if (paymentRecord) {
        paymentRecord.status = 'failed';
        paymentRecord.failureReason = paymentEntity.error_description || paymentEntity.error_reason;
        await paymentRepository.save(paymentRecord);
      }

      const orderId = paymentEntity.notes ? paymentEntity.notes.orderId : null;

      if (orderId) {
        // Keep WHY it failed on the order (the Payment row above normally doesn't exist:
        // only captures create one). Independent of the status flip below, so even a
        // failed attempt on an order paid by another try is still on record.
        await this._recordPaymentAttempt(orderId, paymentEntity);

        const order = await orderRepository.findById(orderId);
        if (order) {
          // Payment failure now lives purely on the PAYMENT axis — it does NOT
          // change fulfillment status (the order stays `awaiting_payment`, so the
          // customer can retry). Only flip an order that hasn't already paid.
          // Conditional write, not read → save: a capture landing in between must win.
          const updated = order.status === 'awaiting_payment' && order.paymentStatus !== 'paid'
            ? await orderRepository.markPaymentUnsuccessfulIfUnpaid(orderId, 'failed')
            : null;
          if (updated) {
            // Surface it to the Sales CRM as a payment-failed lead (best-effort).
            await leadSyncService.safeSync(() => leadSyncService.upsertFromOrder(updated));
            // Tell a storefront customer, after a delay, with a way to pay. Sales-panel
            // orders are excluded: their payment link is the salesperson's conversation.
            // One email per order however many attempts fail (jobId + notifiedStatuses),
            // and none if the order is paid by the time it runs (stillRelevant).
            if ((order.source || 'web') === 'web') {
              enqueuePaymentFailedEmail(order._id);
              enqueueOrderWhatsApp(order._id, 'payment_failed');
            }
            console.log(`Order ${orderId} paymentStatus set to failed`);
          }
        }
      }
      
      console.log(`Payment failure processed for payment ${paymentEntity.id}`);
    } catch (error) {
      console.error('Error handling payment failure:', error);
      // Capture payment failure handling errors
      if (process.env.SENTRY_DSN) {
        Sentry.withScope((scope) => {
          scope.setContext('payment_failure_handling', {
            paymentId: paymentEntity?.id,
            orderId: paymentEntity?.notes?.orderId
          });
          scope.setTag('payment_action', 'handle_payment_failure');
          Sentry.captureException(error);
        });
      }
    }
  }

  /**
   * Append one failed-attempt record to order.paymentAttempts. Idempotent per Razorpay
   * payment id (a replayed payment.failed adds nothing) and atomic — the filter and the
   * push are one update, so two concurrent deliveries still leave exactly one entry.
   * Capped at the newest PAYMENT_ATTEMPTS_CAP so a card-testing run can't grow the
   * order document without bound. Best-effort: a failure is logged and not rethrown,
   * so it never blocks the customer-facing failure handling.
   */
  async _recordPaymentAttempt(orderId, paymentEntity) {
    if (!paymentEntity?.id || !mongoose.isValidObjectId(orderId)) return;
    const str = (v) => (v == null || v === '' ? undefined : String(v).slice(0, 500));
    const attempt = {
      razorpayPaymentId: String(paymentEntity.id),
      method: str(paymentEntity.method),
      amount: Number.isFinite(Number(paymentEntity.amount)) ? Number(paymentEntity.amount) / 100 : undefined,
      errorCode: str(paymentEntity.error_code),
      errorReason: str(paymentEntity.error_reason),
      errorSource: str(paymentEntity.error_source),
      errorStep: str(paymentEntity.error_step),
      errorDescription: str(paymentEntity.error_description),
      at: paymentEntity.created_at ? new Date(paymentEntity.created_at * 1000) : new Date(),
    };
    try {
      await orderRepository.recordPaymentAttempt(orderId, attempt, PAYMENT_ATTEMPTS_CAP);
    } catch (err) {
      console.error(`[Payment] Could not record failed attempt ${paymentEntity.id} on order ${orderId}:`, err.message);
    }
  }

  /**
   * Apply a terminal refund webhook (refund.processed / refund.failed) to our records.
   *
   * Resolves the order via the refund's `notes.orderId` (stamped at initiation), falling
   * back to a lookup by the stored refund id. Idempotent: replayed webhooks and a refund
   * that already reached this terminal state are no-ops.
   *
   * @param {Object} refundEntity - Razorpay refund entity (payload.refund.entity)
   * @param {'completed'|'failed'} finalStatus - Terminal refundDetails.status to apply
   */
  async applyRefundWebhook(refundEntity, finalStatus) {
    const refundId = refundEntity.id;
    const orderId = refundEntity.notes?.orderId;
    const returnId = refundEntity.notes?.returnId;

    // Return refunds are reconciled against their authoritative ReturnRequest.refund
    // record (per-line, keyed by razorpayRefundId), which is correct even when one
    // order has several returns. The order.refundDetails path below is only for the
    // one-refund order-cancellation flow (no returnId).
    if (returnId) {
      return this.applyReturnRefundWebhook(refundId, returnId, refundEntity, finalStatus);
    }

    // Same for a partial cancellation: its authoritative record is the
    // Order.cancellations[] entry. Without this branch the refund falls through to the
    // order-level path below, mismatches on `refundDetails.transactionId`, and the
    // cancellation is left in `processing` for ever — with its LTV decrement and its
    // Payment.refundAmount increment never running.
    const cancellationId = refundEntity.notes?.cancellationId;
    if (cancellationId) {
      return this.applyCancellationRefundWebhook(refundId, cancellationId, refundEntity, finalStatus);
    }

    const extraChargeId = refundEntity.notes?.extraChargeId;
    if (extraChargeId) {
      return this.applyExtraRefundWebhook(refundId, extraChargeId, refundEntity, finalStatus);
    }

    const preOrderPartId = refundEntity.notes?.preOrderPartId;
    if (preOrderPartId) {
      const { settlePreOrderRefund } = await import('./preOrderRefundService.js');
      await settlePreOrderRefund(orderId, preOrderPartId, refundEntity, finalStatus);
      return;
    }

    let order = null;
    if (orderId) {
      order = await orderRepository.findById(orderId);
    }
    if (!order) {
      order = await orderRepository.findOneByRefundId(refundId);
    }

    if (!order) {
      // A note-less refund that Check Razorpay already recorded against a cancellation.
      const holder = await orderRepository.findOne({ 'cancellations.refund.razorpayRefundId': refundId })
        .catch(() => null);
      const record = holder && (holder.cancellations || [])
        .find((c) => c?.refund?.razorpayRefundId === refundId);
      if (record) {
        return this.applyCancellationRefundWebhook(
          refundId, String(record._id), { ...refundEntity, notes: { ...(refundEntity.notes || {}), orderId: String(holder._id) } }, finalStatus);
      }
    }

    if (!order || !order.refundDetails) {
      /*
        Typically a refund issued by hand in the Razorpay DASHBOARD: it carries no order
        note, so nothing above can place it. Find the order through the payment and let
        Check Razorpay match it against what is owed (exact amounts only, keyed on the
        refund id, so a replayed webhook records nothing twice). Without this the order
        page says "Refund due" for money already gone back.
      */
      if (refundEntity.payment_id && finalStatus === 'completed') {
        try {
          const pay = await paymentRepository.findByGatewayPaymentId(refundEntity.payment_id);
          if (pay?.order) {
            const { reconcileOrderRefunds } = await import('./refundReconcileService.js');
            const result = await reconcileOrderRefunds(String(pay.order));
            console.log(`[Webhook] refund.${finalStatus} ${refundId} had no order note; Razorpay check on order ${pay.order}: ${result.message}`);
            return;
          }
        } catch (err) {
          console.error(`[Webhook] Razorpay check for note-less refund ${refundId} failed:`, err.message);
        }
      }
      console.error(`[Webhook] refund.${finalStatus} for unresolvable order | refundId: ${refundId} | orderId: ${orderId || 'n/a'}`);
      return;
    }

    // Guard: only act on OUR refund. A mismatched id means a different/stale refund.
    if (order.refundDetails.transactionId && order.refundDetails.transactionId !== refundId) {
      console.warn(`[Webhook] refund id mismatch for order ${order._id} | stored: ${order.refundDetails.transactionId} | webhook: ${refundId}`);
      return;
    }

    // Idempotency: already in this terminal state → nothing to do.
    if (order.refundDetails.status === finalStatus) {
      return;
    }

    order.refundDetails.status = finalStatus;
    order.refundDetails.transactionId = refundId;

    if (finalStatus === 'completed') {
      order.refundDetails.processedAt = order.refundDetails.processedAt || new Date();
      // Payment axis: mark the order and its Payment row refunded. amounts are stored in
      // rupees (see processPaymentSuccess); the webhook amount is paise → divide by 100.
      order.paymentStatus = 'refunded';
      if (order.payment && await orderRepository.claimRefundPaymentRecord(order._id)) {
        // Accumulate, don't assign: this used to overwrite refundAmount, so a second
        // partial refund on the same payment erased the first. The guards above (id
        // mismatch + already-in-finalStatus) are read-then-write and so cannot settle a
        // race with processRefund's own completion path — the atomic claim can.
        await paymentRepository.recordRefund(
          order.payment, (refundEntity.amount || 0) / 100, 'order_cancelled'
        );
      }
    } else {
      order.refundDetails.failureReason =
        refundEntity.error?.description || 'Refund failed at gateway';
    }

    await orderRepository.save(order);
    console.log(`[Webhook] refund.${finalStatus} applied to order ${order._id} (refundId ${refundId})`);

    // Notifications (best-effort, post-save). Reached only on a genuine terminal
    // transition — the early returns above de-dupe replayed webhooks — so each fires
    // at most once per real refund outcome. A Redis/queue failure must never fail the
    // webhook (Razorpay would retry the whole event and re-apply is idempotent anyway).
    if (process.env.REDIS_URL) {
      const queue = getNotificationsQueue();
      if (finalStatus === 'completed') {
        // Tell the customer their money is on the way. Reuses the idempotent
        // status-email path (guarded by Order.notifiedStatuses['refunded']).
        // NOTE: that guard keys on the status string, so it notifies once per order.
        // Fine while refunds are full-only; a future partial/multi-refund flow must
        // switch to per-refund-id idempotency or a second completed refund goes unsent.
        queue
          .add('send-order-status-email', { orderId: order._id.toString(), status: 'refunded' })
          .catch((err) =>
            console.error(`[Queue] Failed to enqueue refund status email for ${order._id}:`, err.message)
          );
        enqueueOrderWhatsApp(order._id, 'refunded', { amount: (refundEntity.amount || 0) / 100 });
      } else if (finalStatus === 'failed') {
        // Refund failed at the gateway — the customer is still owed money and only a
        // human can resolve it. Alert the support inbox. (Guarded on the explicit
        // 'failed' status so a future non-terminal finalStatus can't misfire this.)
        queue
          .add('send-admin-refund-failed-alert', { orderId: order._id.toString() })
          .catch((err) =>
            console.error(`[Queue] Failed to enqueue send-admin-refund-failed-alert for ${order._id}:`, err.message)
          );
      }
    }
  }

  /**
   * Apply a terminal refund webhook to an EXTRA charge. A conditional update on the
   * record's state, so a replayed webhook — or one racing the Admin's request — is a no-op.
   */
  async applyExtraRefundWebhook(refundId, extraChargeId, refundEntity, finalStatus) {
    const now = new Date();
    const failedReason = refundEntity.error?.description || 'Refund failed at gateway';
    const saved = await orderExtraChargeRepository.transition(
      { _id: extraChargeId, 'refund.status': 'processing' },
      {
        $set: {
          'refund.razorpayRefundId': refundId,
          'refund.status': finalStatus,
          ...(finalStatus === 'completed' ? { 'refund.completedAt': now } : { 'refund.failureReason': failedReason }),
        },
        $push: { history: { at: now, byName: 'Razorpay', action: finalStatus === 'completed' ? 'refunded' : 'refund_failed', note: finalStatus === 'completed' ? refundId : failedReason } },
      },
    );
    if (!saved) return;
    if (finalStatus === 'completed') {
      const { completeExtraRefund } = await import('./orderExtraChargeService.js');
      await completeExtraRefund(saved);
    }
  }

  /**
   * Apply a terminal refund webhook to a PARTIAL-CANCELLATION refund.
   *
   * The authoritative record is `Order.cancellations[].refund`, keyed by
   * razorpayRefundId — one order can hold several cancellation refunds, and reconciling
   * them through the single `order.refundDetails` summary would let the last one
   * overwrite the rest.
   *
   * Every write is a CONDITIONAL update matched on the record's current state, so a
   * replayed webhook, or one racing the controller that initiated the refund, is a
   * no-op rather than a double-count.
   *
   * @param {string} refundId
   * @param {string} cancellationId - from the refund's notes
   * @param {Object} refundEntity
   * @param {'completed'|'failed'} finalStatus
   */
  async applyCancellationRefundWebhook(refundId, cancellationId, refundEntity, finalStatus) {
    const orderId = refundEntity.notes?.orderId;
    let order = orderId ? await orderRepository.findById(orderId).catch(() => null) : null;
    if (!order) {
      order = await orderRepository.findOne({ 'cancellations.refund.razorpayRefundId': refundId })
        .catch(() => null);
    }
    if (!order) {
      console.error(`[Webhook] cancellation refund.${finalStatus} for unresolvable order | refundId: ${refundId} | cancellationId: ${cancellationId}`);
      return;
    }

    const record = (order.cancellations || [])
      .find((c) => String(c._id) === String(cancellationId));
    if (!record) {
      console.error(`[Webhook] cancellation refund.${finalStatus} for unknown cancellation ${cancellationId} on order ${order._id}`);
      return;
    }

    // Guard: only act on OUR refund. A mismatched id means a stale or different one.
    if (record.refund?.razorpayRefundId && record.refund.razorpayRefundId !== refundId) {
      console.warn(`[Webhook] cancellation refund id mismatch on order ${order._id} | stored: ${record.refund.razorpayRefundId} | webhook: ${refundId}`);
      return;
    }
    /*
      "Your refund has been processed", once per refund id (key `refunded:<refundId>`,
      so it never uses up the bare `refunded` key of a full refund). Fired on EVERY
      path where Razorpay says this refund is done — including the two early exits
      below, because an instant refund is settled by the controller before this
      webhook lands, and that customer is owed the email just the same. The jobId and
      the notifiedStatuses stamp make a replayed webhook a no-op.
    */
    const notifyRefunded = () => {
      if (finalStatus !== 'completed') return;
      const amount = (refundEntity.amount || 0) / 100;
      enqueueRefundProcessedEmail(order._id, refundId, amount);
      enqueueOrderWhatsApp(order._id, 'refunded', { occurrence: refundId, amount });
    };

    // Idempotency: already terminal → nothing to do.
    if (record.refund?.status === finalStatus) { notifyRefunded(); return; }

    const settled = await orderRepository.settleCancellationRefund(
      order._id, record._id, finalStatus,
      finalStatus === 'completed'
        ? { razorpayRefundId: refundId }
        : {
          razorpayRefundId: refundId,
          failureReason: refundEntity.error?.description || 'Refund failed at gateway',
        },
    );
    // Matched on `processing`, so null means the controller already settled it — the
    // instant-refund path. Not an error, just nothing left to do but tell the customer.
    if (!settled) { notifyRefunded(); return; }

    if (finalStatus !== 'completed') return;

    /*
      The two non-idempotent side effects, behind the same once-only claim the
      controller uses. An instant refund whose webhook lands after the controller has
      already run them must not count the same money twice.
    */
    await applyCancellationRefundSideEffectsOnce(
      order._id, record._id, order.payment, refundEntity.amount || 0);
    notifyRefunded();
  }

  /**
   * Apply a terminal refund webhook to a RETURN refund. The authoritative record is
   * ReturnRequest.refund (per-line, keyed by razorpayRefundId), so this reconciles
   * THAT — safe when an order has multiple returns whose refunds would otherwise fight
   * over the single order.refundDetails summary. Idempotent: a replayed webhook or an
   * already-terminal refund is a no-op.
   *
   * @param {string} refundId - Razorpay refund id (payload.refund.entity.id)
   * @param {string} returnId - ReturnRequest id from refund notes
   * @param {Object} refundEntity - Razorpay refund entity
   * @param {'completed'|'failed'} finalStatus
   */
  async applyReturnRefundWebhook(refundId, returnId, refundEntity, finalStatus) {
    // Resolve the return by id, falling back to the stored refund id (parity with the
    // order path's notes-then-refundId resolution).
    let rr = await returnRequestRepository.findById(returnId).catch(() => null);
    if (!rr) {
      rr = await returnRequestRepository.findOne({ 'refund.razorpayRefundId': refundId });
    }
    if (!rr || !rr.refund) {
      console.error(`[Webhook] return refund.${finalStatus} for unresolvable return | refundId: ${refundId} | returnId: ${returnId || 'n/a'}`);
      return;
    }

    // Guard: only act on OUR refund. A mismatched id means a stale/different refund.
    if (rr.refund.razorpayRefundId && rr.refund.razorpayRefundId !== refundId) {
      console.warn(`[Webhook] return refund id mismatch for return ${rr._id} | stored: ${rr.refund.razorpayRefundId} | webhook: ${refundId}`);
      return;
    }
    // Idempotency: already in this terminal state → nothing to do.
    if (rr.refund.status === finalStatus) return;

    rr.refund.razorpayRefundId = refundId;
    rr.refund.status = finalStatus;
    if (finalStatus === 'completed') {
      rr.refund.completedAt = rr.refund.completedAt || new Date();
    } else {
      rr.refund.failureReason = refundEntity.error?.description || 'Refund failed at gateway';
    }
    await returnRequestRepository.save(rr);

    // Net-LTV reversal for a normal-speed refund that settles here (the immediate
    // path handles instant refunds). Once-only claim de-dupes across both paths.
    if (finalStatus === 'completed') await reverseReturnLtvOnce(rr._id.toString());

    // Best-effort order-level reflection. The order summary is a LATEST-refund pointer,
    // not the source of truth (see returnController), so we update it and the payment
    // axis carefully: the order is only marked fully `refunded` when a single return's
    // refund covers the whole order value — a partial per-line return leaves it `paid`.
    const order = await orderRepository.findById(rr.order).catch(() => null);
    if (order) {
      order.refundDetails = order.refundDetails || {};
      order.refundDetails.status = finalStatus;
      order.refundDetails.transactionId = refundId;
      // This write makes the summary THIS return's mirror, so it carries the mirror's
      // stamp like every other mirror write (returnRefundService). Without it a summary
      // that had lost or never had the note was counted beside the return's own record:
      // refund headroom shrank twice, and a half-refunded order could read "refunded".
      order.refundDetails.notes = `Return ${rr._id}`;
      if (finalStatus === 'completed') {
        order.refundDetails.amount = rr.refund.finalAmount;
        order.refundDetails.processedAt = order.refundDetails.processedAt || new Date();
        // Record the money on the Payment row for EVERY completed return refund, not
        // just a full-value one — a partial refund used to leave the payment reading
        // ₹0 refunded, so finance (and the headroom check) could not see it had gone.
        // recordRefund accumulates and flips `refunded` itself once the total covers
        // the capture; the order's own paymentStatus stays keyed to the full case.
        // Claimed once, so this and initiateReturnRefund's completion path cannot both
        // $inc the same refund when an instant refund races its own webhook.
        if (order.payment && await returnRequestRepository.claimPaymentRecord(rr._id)) {
          await paymentRepository.recordRefund(
            order.payment, (refundEntity.amount || 0) / 100, 'return_refund'
          );
        }
        if (rr.refund.finalAmount >= order.totalAmount) {
          order.paymentStatus = 'refunded';
        }
      } else {
        order.refundDetails.failureReason = refundEntity.error?.description || 'Refund failed at gateway';
      }
      await orderRepository.save(order);
      // One return rarely covers the whole order, but several refunds together can
      // (a cancelled line + a returned line). Recomputed from every completed refund.
      if (finalStatus === 'completed') await syncOrderPaymentStatus(order._id);

      // Notifications. The customer "refund initiated" email is already sent at
      // initiation; here we only alert support on a terminal FAILURE (money still
      // owed). Reuse the wired order-level refund-failed alert — it reads the
      // order.refundDetails we just stamped to 'failed'.
      if (finalStatus === 'failed' && process.env.REDIS_URL) {
        getNotificationsQueue()
          .add('send-admin-refund-failed-alert', { orderId: order._id.toString() })
          .catch((err) =>
            console.error(`[Queue] Failed to enqueue return refund-failed alert for order ${order._id}:`, err.message)
          );
      }
    }
    console.log(`[Webhook] return refund.${finalStatus} applied to return ${rr._id} (refundId ${refundId})`);
  }
}

// Export singleton instance
const razorpayService = new RazorpayService();
export default razorpayService;