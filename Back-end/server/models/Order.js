import mongoose from "mongoose";
import { offlineRefundFields } from "./shared/offlineRefundFields.js";
import { orderTransferSchema } from "./shared/orderTransferSchema.js";
import {
  CORRECTION_REASON_VALUES, CORRECTION_STATUS_VALUES, MAX_CORRECTION_NOTE_CHARS,
  MAX_CORRECTION_REFERENCE_CHARS, MAX_CREDIT_NOTE_CHARS, CORRECTION_PAYOUT_METHODS, DELIVERY_FEE_REASON,
} from "../config/priceCorrection.js";
import { AGREEMENT_CHANNEL_VALUES, MAX_NOTE_CHARS, SETTLEMENT_VALUES } from '../config/productChange.js';
import { PARCEL_STEP_VALUES, MAX_STEP_NOTE } from "../utils/parcelSteps.js";
import { stampListDate } from "../utils/orderListDate.js";

const OrderSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    // Not required for historical WooCommerce orders (ADR-005); live orders always carry a user.
    required: function () { return this.source !== "woocommerce"; }
  },

  // WooCommerce migration linkage (ADR-005). Historical orders are flagged so they feed
  // analytics but stay out of live fulfilment queues.
  wpId: { type: Number, index: { unique: true, sparse: true } },
  // "offline" = deal closed by the sales team off-platform, entered by an admin.
  // The buyer becomes a real customer (order in their history) and sets a password
  // on first login. See orderController.createOfflineOrder.
  source: { type: String, enum: ["web", "woocommerce", "offline"], default: "web", index: true },
  // For offline deals: the name-only SalesRep credited with closing it. See SalesRep.js.
  salesRep: { type: mongoose.Schema.Types.ObjectId, ref: "SalesRep", default: null },
  // Razorpay Payment Link (offline "collect payment" flow): the order sits in
  // awaiting_payment until the customer pays the link, then the webhook confirms it.
  paymentLinkId: { type: String, default: null, index: true },
  paymentLinkUrl: { type: String, default: null },
  // When the current link stops being payable (Razorpay expire_by). A fresh link
  // may only be issued after this, or after the old one is cancelled, so one
  // order can never have two payable links at once.
  paymentLinkExpiresAt: { type: Date, default: null },
  // How many links this order has had; makes each Razorpay reference_id unique.
  paymentLinkAttempts: { type: Number, default: 0 },
  /*
    Quotation-first GTM orders (services/salesPaymentService.js): payment is
    requested in one or more PARTS, each its own Razorpay link — so an order over
    Razorpay's per-payment limit can still be paid. The order is `paid` only when
    every live part is paid and the paid parts add up exactly to totalAmount.
    Absent on every other order (website, older sales orders with paymentLinkId).
  */
  paymentParts: {
    type: [new mongoose.Schema({
      amount: { type: Number, required: true }, // rupees
      linkId: { type: String, required: true },
      linkUrl: { type: String, required: true },
      expiresAt: { type: Date, required: true },
      status: { type: String, enum: ['pending', 'paid', 'cancelled', 'expired'], default: 'pending' },
      gatewayPaymentId: { type: String, default: null },
      payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
      paidAt: { type: Date, default: null },
      createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      createdAt: { type: Date, default: Date.now },
      cancelledAt: { type: Date, default: null },
    }, { _id: true })],
    default: undefined,
  },
  // The staff member (team panel, sales team) who created this offline order.
  // Drives "my orders" / team scoping; `salesRep` stays the name-only CRM credit.
  salesUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  // The quotation's percentage discount, snapshotted when the customer accepted it
  // (services/salesQuotationService.js). `amount` is INSIDE `discount` below (and
  // `totalAmount` is net of it), so refunds prorate it like any order discount.
  // Customer documents print only "Discount (percent%)"; reason / giver are staff-only.
  salesDiscount: {
    type: new mongoose.Schema({
      percent: { type: Number, required: true },
      amount: { type: Number, required: true },
      reason: { type: String, default: '' },
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: { type: String, default: '' },
      at: Date,
    }, { _id: false }),
    default: undefined,
  },
  // The approval for a GTM discount above 10% (utils/discountApproval.js), copied
  // from the quotation when the customer accepted it. Absent at 10% or less. Read by
  // the sales incentive engine: who approved, when, and how deep the discount was.
  discountApproval: {
    type: new mongoose.Schema({
      percent: { type: Number, required: true },
      maxLinePercent: Number,
      totalPercent: Number,
      reason: String,
      requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      requestedByName: String,
      requestedAt: Date,
      approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      approvedByName: String,
      approvedRole: { type: String, enum: ['admin', 'head'] },
      approvedAt: { type: Date, required: true },
      note: String,
      quotationVersion: Number,
    }, { _id: false }),
    default: undefined,
  },
  // A bank transfer has been recorded for this unpaid sales order and is waiting
  // for accounts to find it in the bank (models/BankTransfer.js). While set, no new
  // payment link can be issued and the order cannot be cancelled — the money may
  // already be in the account. Cleared when accounts confirms or rejects.
  bankTransferPendingAt: { type: Date, default: undefined },
  // Paid outside Razorpay: what accounts confirmed. Refunds of such an order are
  // made by bank, not through Razorpay (there is no gateway payment to refund).
  /*
    How a GTM-sold order's customer was told to pay, when it is not (only) a
    Razorpay link: the company bank account, a GPay / UPI QR, or another way
    (services/salesPayDetailsService.js). What the customer was shown — printed
    on the payment request PDF. Set and changed only while the order is unpaid;
    the payment itself is still recorded as a bank transfer and confirmed by
    accounts. The QR image is a PRIVATE file.
  */
  salesPayDetails: {
    type: new mongoose.Schema({
      method: { type: String, enum: ["bank", "upi_qr", "other"], required: true },
      bank: {
        type: new mongoose.Schema({
          accountName: { type: String, maxlength: 120 },
          accountNumber: { type: String, maxlength: 34 },
          ifsc: { type: String, maxlength: 11 },
          bankName: { type: String, maxlength: 120 },
        }, { _id: false }),
        default: null,
      },
      upiId: { type: String, default: "", maxlength: 100 },
      qr: {
        type: new mongoose.Schema({
          publicId: String, provider: String, contentType: String, bytes: Number,
        }, { _id: false }),
        default: null,
      },
      note: { type: String, default: "", maxlength: 500 },
      setBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      setByName: String,
      setAt: Date,
    }, { _id: false }),
    default: undefined,
  },
  // When the money arrived, and the date every staff list sorts by (paidAt, or
  // createdAt while unpaid). Kept by the pre-save hook — utils/orderListDate.js.
  paidAt: { type: Date, default: undefined },
  listDate: { type: Date, default: undefined },
  /*
    "Paid by a VERIFIED payment" — the one field to read when only real money counts
    (sales incentives, reports). Set once, never cleared, and only by:
      • 'razorpay'      — razorpayService: a signature-verified capture (webhook, the
                          checkout callback or the reconciliation sweep, which all run the
                          same idempotent routine), or the last part of a payment-link order
      • 'bank_transfer' — bankTransferService: accounts / the admin found it in the bank
    Never set by a status change, the admin status menu, the bulk bar, or an offline sale
    an admin merely records as paid. A later refund or cancellation does NOT clear it (the
    money was real); read `paymentStatus` and `status` alongside it for "still kept".
  */
  paymentVerification: {
    type: new mongoose.Schema({
      source: { type: String, enum: ['razorpay', 'bank_transfer'], required: true },
      reference: String,           // Razorpay payment id / bank UTR
      verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // accounts (bank transfer only)
      verifiedAt: { type: Date, required: true },
    }, { _id: false }),
    default: undefined,
  },
  /*
    "Free with coupon" (owner, pilot order 2026-12-17): a server-validated coupon took
    the total to exactly ₹0, so no payment was taken — Razorpay never saw this order.
    paymentStatus is `paid` (nothing is owed) but `paymentVerification` stays unset:
    no money arrived, so incentives and revenue reports never count it.
    Written only by orderService.createOrder.
  */
  freeCheckout: {
    type: new mongoose.Schema({
      coupon: String,
      confirmedAt: { type: Date, required: true },
    }, { _id: false }),
    default: undefined,
  },
  offlinePayment: {
    type: new mongoose.Schema({
      method: { type: String, enum: ["bank_transfer"], required: true },
      reference: String,
      paidOn: Date,
      amount: Number,
      transfer: { type: mongoose.Schema.Types.ObjectId, ref: "BankTransfer" },
      confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      confirmedByName: String,
      confirmedAt: Date,
    }, { _id: false }),
    default: undefined,
  },
  /*
    The salesman coupon this website order was priced with (models/Coupon.js
    `salesUser`), snapshotted at creation. Attribution only — no money: the
    discount is already inside `discount`/`couponDiscount`. On the VERIFIED
    payment (razorpayService.processPaymentSuccess) `seller` becomes `salesUser`
    when the order has none, so an unpaid order never carries a seller.
  */
  salesCoupon: {
    type: new mongoose.Schema({
      coupon: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", required: true },
      code: { type: String, required: true },
      seller: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      sellerName: { type: String, default: '' },
    }, { _id: false }),
    default: undefined,
  },
  // Who credited this website order to a salesman, when, and the proof
  // (services/orderAttributionService.js). A permanent record: entries are never
  // removed. `from`/`to` null = "no one". No `changeId` = made before proof was required.
  salesAttribution: {
    type: [new mongoose.Schema({
      at: { type: Date, required: true },
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
      from: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      fromName: String,
      to: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      toName: String,
      note: String,
      changeId: String,
      proofFiles: {
        type: [new mongoose.Schema({
          publicId: { type: String, required: true },
          provider: String,
          url: String,
          contentType: String,
          bytes: Number,
          name: String,
        })],
        default: undefined,
      },
    }, { _id: false })],
    default: undefined,
  },
  /*
    B2B / B2C on a GTM order (utils/salesType.js). The type itself is `buyer.type`
    (enterprise = B2B), snapshotted from the quotation. This block is ACCOUNTS'
    check of that type: `pending` on every GTM order made since 2026-11-25, then
    `approved` with a note (services/salesTypeService.js). Absent on older orders.
    An order can ship before payment only once this is approved.
  */
  buyerTypeCheck: {
    type: new mongoose.Schema({
      status: { type: String, enum: ["pending", "approved"], required: true },
      type: { type: String, enum: ["b2b", "b2c"] },
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
      role: { type: String, enum: ["accounts", "admin"] },
      at: Date,
      note: String,
      /*
        Every later change of the type by accounts / the admin (owner 2026-11-26),
        oldest first. Never rewritten: each entry is who, when, from → to, why, the
        buyer details that were replaced (so a switch back can be checked against
        them) and what it did to "Ship before payment". `changeCount` is the
        compare-and-set guard (services/salesTypeService.js changeSalesType).
      */
      changeCount: Number,
      changes: {
        type: [new mongoose.Schema({
          at: { type: Date, required: true },
          by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
          byName: String,
          role: { type: String, enum: ["accounts", "admin"] },
          from: { type: String, enum: ["b2b", "b2c"], required: true },
          to: { type: String, enum: ["b2b", "b2c"], required: true },
          reason: { type: String, required: true },
          previousBuyer: { type: mongoose.Schema.Types.Mixed },
          // none | withdrawn (unpaid, not shipped: ship-before-payment taken back)
          // | kept_shipped_unpaid (already shipped unpaid: left running, admin told)
          payLaterEffect: { type: String, enum: ["none", "withdrawn", "kept_shipped_unpaid"], default: "none" },
        }, { _id: false })],
        default: undefined,
      },
    }, { _id: false }),
    default: undefined,
  },
  /*
    "Ship before payment" (config/payLater.js, services/payLaterService.js). The admin
    let this unpaid sales order go to the teams and ship; the customer pays after
    dispatch. paymentStatus stays `pending` until the verified webhook (or accounts
    confirming a bank transfer) marks it paid — this block never does.
  */
  payLater: {
    type: new mongoose.Schema({
      approvedAt: { type: Date, required: true },
      approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      approvedByName: String,
      reason: { type: String, default: "" },
      // First parcel sent: the due date runs from here.
      dispatchedAt: Date,
      dueAt: Date,
      // The payment link after dispatch: claimed (in flight) → sent.
      linkClaimedAt: Date,
      linkSentAt: Date,
      // Why no link was sent automatically (e.g. part of the order was cancelled).
      linkBlocked: String,
      // Overdue chasing: one reminder + one alert per IST day.
      lastChasedOn: String,
      chaseCount: { type: Number, default: 0 },
    }, { _id: false }),
    default: undefined,
  },

  /*
    A pre-order booking (services/preOrderService.js). One product, booked with a 50%
    token that is the first of `paymentParts`. `confirmedAt` is written ONLY by the
    verified token payment (razorpayService.processPaymentPart). paymentStatus stays
    `pending` until the balance is paid too, which is what keeps dispatch blocked.
    Everything the customer agreed to is a snapshot. Absent on every ordinary order.
  */
  preOrder: {
    type: new mongoose.Schema({
      bookingId: { type: String, required: true },
      termsVersion: { type: String, required: true },
      termsShownAt: { type: Date, required: true }, // shown before paying; there is no tick box
      ipHash: String,
      vehicle: {
        type: new mongoose.Schema({
          make: { type: String, required: true },
          model: { type: String, required: true },
          variant: { type: String, required: true },
          year: { type: Number, required: true },
          modifications: { type: String, required: true },
        }, { _id: false }),
        required: true,
      },
      lockedPrice: { type: Number, required: true, min: 1 }, // rupees, GST included
      token: { type: Number, required: true, min: 1 },       // rupees
      tokenPercent: Number,
      // An on-order booking made by GTM (services/onOrderService.js): the quotation it came
      // from, when we expect the item, and who approved it.
      quotation: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesQuotation' },
      page: String,        // the customer's private booking page, for people with no login
      expectedBy: Date,    // shown before payment; never changed afterwards
      refundByExpected: Boolean, // that date is the refund date: utils/preOrder.js isLongDated
      newExpectedBy: Date, // a later date staff gave; it does not move the refund date
      approvals: {
        type: [new mongoose.Schema({
          step: { type: String, enum: ['accounts'], required: true },
          by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          byName: { type: String, default: '' },
          at: { type: Date, required: true },
          note: { type: String, default: '' },
        }, { _id: false })],
        default: undefined,
      },
      linkClaimedAt: Date, // one token link is opened at a time
      confirmedAt: Date,
      cancelUntil: Date,
      outerDate: Date,
      // "Ready to dispatch": staff entered the freight; the balance link is open.
      readyClaimedAt: Date,
      readyAt: Date,
      freight: { type: Number, min: 0 }, // rupees, at actuals (clause 8.2)
      balanceDueAt: Date,
      balancePaidAt: Date,
      // Every staff decision on the booking, oldest first. Never edited.
      decisions: [new mongoose.Schema({
        action: { type: String, enum: ['ready', 'more_time', 'token_kept', 'extended', 'cancelled'], required: true },
        at: { type: Date, required: true },
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        byName: { type: String, default: '' },
        note: { type: String, default: '' },
      }, { _id: false })],
      // Why a booking was cancelled WITH a refund: the customer's 2 hours (6.1), the outer
      // date (9.3), or we could not fulfil it (5.4). Absent when the token was kept.
      cancelledFor: { type: String, enum: ['two_hours', 'outer_date', 'cannot_fulfil'] },
      // One per payment received, written in the same save that cancels the booking, each
      // sent back against its OWN payment (services/preOrderRefundService.js).
      refunds: {
        type: [new mongoose.Schema({
          part: { type: mongoose.Schema.Types.ObjectId, required: true },
          payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' },
          gatewayPaymentId: { type: String, required: true },
          amount: { type: Number, required: true }, // rupees
          status: { type: String, enum: ['due', 'processing', 'completed', 'failed'], default: 'due' },
          refundId: String,
          reference: String, // paid back outside Razorpay: UTR or receipt number
          failureReason: String,
          startedAt: Date,
          completedAt: Date,
          by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
          byName: String,
        }, { _id: false })],
        default: undefined,
      },
      // Emails and alerts, each at most once: { <key>: { claimedAt, sentAt } }.
      sent: { type: Map, of: new mongoose.Schema({ claimedAt: Date, sentAt: Date }, { _id: false }) },
    }, { _id: false }),
    default: undefined,
  },

  // Unpaid sales order parked as "On hold — customer thinking" (utils/salesHold.js).
  // Changes nothing about price or payment: links stay live, the status stays
  // awaiting_payment. It only hides the order from the active list and the
  // "payment links waiting" count until the follow-up date.
  salesHold: {
    type: new mongoose.Schema({
      since: Date,
      until: { type: Date, required: true },
      note: { type: String, default: "" },
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
    }, { _id: false }),
    default: undefined,
  },

  /*
    Team workflow (the /team panel): stock check → supplier → proof → delivery, or
    out of stock → customer decision → accounts approval → admin refund.

    Started ONCE, when the order first becomes paid (orderStatusService, on the move
    to `processing`), so orders paid before this existed are simply not in it and
    admins finish those as before.

    It records only the TEAM decisions. What physically happened is still read from
    the order's own records — `shipments[]` for what left and arrived,
    `cancellations[]` for what was cancelled and refunded — through the same
    services the admin panel uses, so the two panels can never disagree about an
    order. utils/teamWorkflow.js derives each line's stage from all three.
  */
  workflow: {
    enteredAt: { type: Date, default: undefined },
    // True while some team still has something to do; the work queues read only
    // open orders (indexed). Recomputed after every team action.
    open: { type: Boolean, default: undefined },
    // Set while a supplier change on this order waits for accounts' review (the
    // oldest such change); unset when none does. Accounts' approvals list reads it
    // (indexed, partial — holds only the orders waiting).
    reviewPendingAt: { type: Date, default: undefined },
    lines: {
      type: [{
        itemId: { type: mongoose.Schema.Types.ObjectId, required: true }, // Order.items[]._id
        stock: { type: String, enum: ['pending', 'in_stock', 'own_stock', 'ordered', 'out_of_stock'], default: 'pending' },
        supplierName: { type: String, trim: true, maxlength: 120 },
        stockBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        stockAt: Date,
        // In stock: procurement has started paying the supplier. A status marker only —
        // no money moves here, and shipping is not blocked on it. Cleared (with a
        // history entry) if the line stops being in stock.
        paymentInitiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        paymentInitiatedAt: Date,
        // A supplier payment request is raised for this line and not yet paid:
        // the line reads "Payment Pending". Set when it is raised, cleared when it
        // is paid (the line becomes "Ordered From Supplier") or cancelled / declined.
        supplierPaymentAt: Date,
        supplierPaymentRef: { type: String, trim: true, maxlength: 20 }, // the PR-0000 number
        // The supplier agreed to ship now and be paid later (services/supplierPayLaterService.js):
        // with supplierPaymentAt still set, the line may ship while that payment stays owed.
        supplierPayLaterAt: Date,
        // Out of stock: the sales person asked the customer and they want their money back.
        refundRequestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        refundRequestedAt: Date,
        // The product was changed to a dearer one and the customer has not paid the
        // difference yet: nothing is bought or shipped. Cleared in the same transaction
        // that marks the extra charge paid (utils/productChange.js).
        customerPaymentAt: Date,
        customerPaymentExtra: { type: mongoose.Schema.Types.ObjectId, ref: "OrderExtraCharge" },
        // Accounts' approval. On approval the line is cancelled through
        // cancellationService, whose refund record then waits for an admin.
        accountsApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        accountsApprovedAt: Date,
        cancellationId: { type: mongoose.Schema.Types.ObjectId },
        // Bought from more than one supplier, or the supplier was changed (see
        // utils/supplierParts.js). Absent on a line never split: that line reads as
        // one implicit part from supplierName / supplierPayment* above. Parts are never
        // deleted — a changed supplier stays as "replaced", with who, when and why.
        // `partsRev` is the compare-and-set version for every write to `parts`.
        parts: {
          type: [{
            _id: { type: mongoose.Schema.Types.ObjectId, required: true },
            what: { type: String, trim: true, maxlength: 120 },
            supplierName: { type: String, trim: true, maxlength: 120 },
            status: { type: String, enum: ['active', 'replaced', 'removed'], default: 'active' },
            // A supplier payment raised and not yet paid (PR number), and when it was paid.
            paymentAt: Date,
            paymentRef: { type: String, trim: true, maxlength: 20 },
            // This part's supplier ships before it is paid (see supplierPayLaterAt above).
            payLaterAt: Date,
            orderedAt: Date,
            orderedRef: { type: String, trim: true, maxlength: 20 },
            createdAt: Date,
            createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
            createdByName: String,
            replaces: mongoose.Schema.Types.ObjectId,
            replacedAt: Date,
            replacedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
            replacedByName: String,
            replacedWith: mongoose.Schema.Types.ObjectId,
            reasonCode: { type: String, maxlength: 40 },
            reasonNote: { type: String, maxlength: 300 },
            // Accounts' review of this change (on the replaced part): pending →
            // approved | rejected, with who, when and why. Absent before 2026-11-20.
            reviewStatus: { type: String, enum: ['pending', 'approved', 'rejected'] },
            reviewedAt: Date,
            reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
            reviewedByName: String,
            reviewNote: { type: String, maxlength: 300 },
          }],
          default: undefined,
        },
        partsRev: { type: Number, default: undefined },
        _id: false
      }],
      default: undefined
    },
    // Where the order ships from, as procurement CONFIRMED it (services/shipsFromService.js).
    // A snapshot: correcting a supplier's city later never changes it. `source` (the supplier's
    // name key, or 'own') is internal and only tells whether the place still matches the
    // line's supplier. `rev` is the compare-and-set version. `noticeRev` / `noticePlaces`:
    // the last confirm that changed what the customer reads, and what they were told.
    shipsFrom: {
      type: new mongoose.Schema({
        rev: { type: Number, required: true },
        lines: [{
          itemId: { type: mongoose.Schema.Types.ObjectId, required: true },
          places: [{ source: { type: String, maxlength: 140 }, city: { type: String, maxlength: 60 }, _id: false }],
          _id: false,
        }],
        confirmedAt: Date,
        confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        confirmedByName: String,
        noticeRev: Number,
        noticeAt: Date,
        noticePlaces: { type: [String], default: undefined },
        // A place the customer had been told is no longer right: say "updated".
        noticeIsUpdate: Boolean,
      }, { _id: false }),
      default: undefined
    },
    // Who did what, when. Small and bounded (a handful of events per line).
    history: {
      type: [{
        at: { type: Date, required: true },
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        byName: String,
        team: String,
        action: { type: String, required: true },
        itemId: mongoose.Schema.Types.ObjectId,
        note: { type: String, maxlength: 500 },
        _id: false
      }],
      default: undefined
    }
  },
  // The specific CRM lead this offline order closes. Set when payment is deferred
  // (link flow) so the webhook converts THAT lead even if its identity (e.g. a
  // phone-only consultation) differs from the order's. See leadSyncService.
  crmLeadId: { type: mongoose.Schema.Types.ObjectId, ref: "Lead", default: null },
  legacyStatus: String,

  // Marketing-attribution signals captured from the buyer's browser at order
  // creation, replayed to Meta's Conversions API on payment success (services/
  // metaCapiService.js). Improves ad match quality; server-side so it survives
  // iOS/ad-blocker loss of the client Pixel. All optional — absent for offline
  // orders and pre-Pixel orders.
  // All fields are client-controlled → length-capped (utils/metaTracking.js also
  // truncates/validates before write; these are defense-in-depth).
  tracking: {
    fbp: { type: String, maxlength: 256 },            // Meta browser id cookie (_fbp)
    fbc: { type: String, maxlength: 256 },            // Meta click id cookie (_fbc), set from fbclid
    clientIp: { type: String, maxlength: 64 },        // buyer IP at checkout (req.ip, trust proxy=2)
    userAgent: { type: String, maxlength: 512 },      // buyer UA at checkout
    eventSourceUrl: { type: String, maxlength: 1024 },// the checkout page URL (validated http/https)
  },

  /**
   * Who referred this sale, resolved SERVER-SIDE at order creation and snapshotted here.
   *
   * Absent on the overwhelming majority of orders — the field is only written when
   * services/affiliateAttributionService.js resolved an ACTIVE affiliate, either from
   * the coupon that actually priced the cart or from the `ab_ref` cookie. An unknown,
   * suspended or self-referred code resolves to nothing and this stays undefined.
   *
   * ⚠️ `commissionPercent` IS A SNAPSHOT AND THE LEDGER READS IT, NOT THE AFFILIATE.
   * Raising someone's rate in March must not retroactively repay January's orders —
   * the same reason this order snapshots its own prices, titles and tax. Never
   * dereference Affiliate.commissionPercent when computing what an old order earned.
   *
   * This block is attribution only. It moves no money: the buyer's discount rode the
   * managed Coupon (and so is already inside `discount`/`couponDiscount`), and the
   * commission we owe lives in its own ledger (models/AffiliateCommission.js) because
   * it is our cost, not part of what the customer paid.
   */
  affiliate: {
    affiliate: { type: mongoose.Schema.Types.ObjectId, ref: "Affiliate" },
    code: { type: String, maxlength: 24 },           // snapshot: survives a code rename
    // Keep in step with ATTRIBUTION_SOURCES in config/affiliate.js — a literal here to
    // match every other enum in this file. tests/affiliateAttribution.test.js asserts
    // the two agree, so adding a source there without adding it here fails CI.
    source: { type: String, enum: ["coupon", "code", "link"] },
    commissionPercent: { type: Number, min: 0, max: 100 },
    /**
     * TRUE when this buyer had never ordered from Autobacs before this order — i.e.
     * `commissionPercent` above is the affiliate's acquisition rate rather than their
     * (lower) reactivation rate.
     *
     * Snapshotted rather than derived, for the same reason as the rate itself: deriving
     * it later means counting the buyer's orders as they are TODAY, which changes every
     * time they buy again. The payout report needs what was true when we priced it.
     */
    newCustomer: { type: Boolean },
    attributedAt: { type: Date },
  },

  items: [
    {
      product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Product",
        // Historical line items may reference products no longer in catalog; name/price are snapshotted.
        // A CUSTOM line (sales panel: an item not in the catalogue) has no product at all.
        required: function () { return this.parent()?.source !== "woocommerce" && !this.custom; }
      },
      // Sales panel only: an item that is not in the catalogue, named and priced by
      // the seller. No product, no stock, no list price — name/price are the record.
      custom: { type: Boolean, default: undefined },
      // Selected variant (variable products only). Snapshotted like name/price so
      // order history + invoices stay correct even if the variant is later edited
      // or the product is removed. null for simple products.
      variantId: {
        type: mongoose.Schema.Types.ObjectId,
        default: null
      },
      variantLabel: {
        type: String,
        default: null
      },
      quantity: {
        type: Number,
        required: true,
        min: 1
      },
      price: {
        type: Number,
        required: true
      },
      // Catalogue (list) price at the time of sale for an OFFLINE order line,
      // snapshotted ONLY when the sales rep charged `price` below list (a genuine
      // rep markdown). null = "no rep markdown on this line" — which is the case
      // for full-price offline sales AND for every online / legacy order.
      // Per-line rep discount = listPrice ? (listPrice - price) : 0.
      // IMPORTANT: this captures the OFFLINE rep markdown ONLY. Online-order
      // discounts (coupons, redeemed karma, sale markdowns) are NOT recorded here —
      // they live in the order-level `discount` / `couponDiscount` / `karmaDiscount`
      // fields. Any total-discount report must sum those too, never listPrice alone,
      // or online discounts will be under-reported as ₹0.
      listPrice: {
        type: Number,
        default: null
      },
      /**
       * This line's OWN share of the order's coupon discount, in INTEGER PAISE.
       *
       * Written only when the coupon was priced by a campaign's PER-PRODUCT tier ladder,
       * where each line can earn a different rate (3% / 5% / 8% / 4%, or 2% when the
       * product was already on offer). 0 or absent means "no per-line attribution" — the
       * case for every ordinary coupon, every cart-value campaign, and every historical
       * order — and refundMathService then falls back to prorating `discount` by line
       * gross value, which is exact when one rate covers the whole cart.
       *
       * WHY IT MUST BE SNAPSHOTTED: a blended cart cannot be un-blended afterwards.
       * Refunding a returned line means knowing what THAT line was discounted by, and
       * proration answers with the cart average — over-refunding the 2% item and
       * under-refunding the 8% one. Orders are immutable financial records; this is part
       * of the record.
       *
       * Paise, not rupees, deliberately: it is consumed by integer money maths and never
       * displayed directly, so a float round-trip would only add a way to be wrong.
       * Karma is NOT included — it is a whole-cart discount with no per-line meaning and
       * stays prorated.
       */
      discountPaise: {
        type: Number,
        default: 0,
        min: 0
      },
      /**
       * Festival (Diwali) price offer this line was sold at, or absent.
       *
       * ALREADY INSIDE `price` — this is a record of how `price` was reached, not a
       * further discount. Nothing re-applies it: refunds, invoices and totals keep
       * reading `price`. Rupees, per unit. Snapshotted because orders are immutable
       * financial records: the offer ending must not change what this order says.
       */
      festivalOffer: {
        type: new mongoose.Schema({
          code: { type: String, required: true },          // e.g. 'diwali'
          percent: { type: Number, required: true, min: 0, max: 100 },
          basePrice: { type: Number, required: true, min: 0 },        // MRP or selling price the % was taken from
          priceBeforeOffer: { type: Number, required: true, min: 0 }, // what the unit cost without the offer
          discount: { type: Number, required: true, min: 0 },         // basePrice − price
        }, { _id: false }),
        default: undefined
      },
      name: String,
      image: String
    }
  ],
  shippingAddress: {
    fullName: { type: String, required: true },
    phone: { type: String, required: true },
    // Optional second number for delivery / operations (sales panel). Snapshot,
    // contact only — never searched, matched or used to log in.
    alternatePhone: String,
    // House / flat / building no. and landmark (utils/deliveryAddress.js).
    // Optional in the schema: orders placed before the rule have neither.
    houseNumber: String,
    landmark: String,
    addressLine1: { type: String, required: true }, // Street / Area
    addressLine2: String,
    city: { type: String, required: true },
    state: { type: String, required: true },
    postalCode: { type: String, required: true },
    country: { type: String, default: "India" }
  },
  /**
   * Who is buying, in the legal sense — and, for an enterprise buyer, the GSTIN
   * and bill-to that go on the receipt.
   *
   * ⚠️ EVERY FIELD IS OPTIONAL AND THE WHOLE SUBDOC IS ABSENT ON LEGACY ORDERS.
   * ~1,500 orders predate this. Readers must treat a missing `buyer` as an
   * individual buyer, never assume `order.buyer.type` exists. Tests covering
   * this MUST `$unset` the field rather than build a fixture from the model —
   * a model-built fixture silently supplies the default and so cannot reproduce
   * what production actually holds (see the `$size: 0` incident).
   *
   * `type` drives which half of /terms §17 governed the sale, so it is part of
   * the immutable financial record: snapshot, never re-derived from the user's
   * current profile. A buyer who later registers for GST does not retroactively
   * make last month's consumer purchase an enterprise one.
   *
   * ⚠️ TREAT THIS AS FROZEN ONCE `invoiceNo` IS ASSIGNED. `gstin` and `legalName`
   * are printed on the receipt PDF, which is emailed as an attachment and is the
   * customer's only copy (INVOICE_STORE_CLOUDINARY is off) — so editing them
   * afterwards silently disagrees with a document already in their inbox.
   * There is deliberately NO guard enforcing this, because there is currently no
   * write path to guard: every order mutation route is a narrow, specific action
   * (/status, /cancel, /shipments/*, /return/status) and none of them touch
   * `buyer`. If you ever add an endpoint that edits this block, reject the edit
   * on an invoiced order and reissue instead.
   *
   * The one write path (2026-11-26): accounts / the admin changing a GTM order
   * B2B ↔ B2C (services/salesTypeService.js changeSalesType). It refuses once
   * `invoiceNo` is set, and keeps the replaced block in buyerTypeCheck.changes.
   */
  buyer: {
    type: {
      type: String,
      enum: ["individual", "enterprise"]
    },
    legalName: String,
    gstin: String,
    // First two digits of the GSTIN. Stored separately because it is the place
    // of supply for the registration, and deriving it again at read time means
    // every reader re-implements the parse.
    stateCode: String,
    billingAddress: {
      addressLine1: String,
      addressLine2: String,
      city: String,
      state: String,      // derived from the GSTIN, never client-supplied
      stateCode: String,
      postalCode: String,
      country: String,
      phone: String
    }
  },

  /**
   * Which legal documents this buyer accepted, and when.
   *
   * This exists because /terms §17B commits enterprise buyers to arbitration
   * seated in Ernakulam. A waiver that substantial is only defensible if we can
   * show WHICH text was accepted, on what date — and the terms page is edited
   * over time, so "look at /terms" is not an answer. `termsVersion` names a
   * committed snapshot under docs/legal/.
   *
   * Written by the server from config/legalDocuments.js. Never from the request.
   */
  legalAcceptance: {
    termsVersion: String,
    privacyVersion: String,
    // 'consumer' → §17A, 'enterprise' → §17B. Recorded rather than derived at
    // read time so that a later change to the mapping cannot rewrite history.
    track: { type: String, enum: ["consumer", "enterprise"] },
    /**
     * HOW this was recorded — and therefore what it is worth as evidence.
     *
     * `checkout` = the buyer ticked the box themselves. `offline_admin` = an admin
     * keyed in an off-platform sale; the versions in force are on the record but
     * NOBODY CLICKED ANYTHING. Conflating the two would manufacture evidence of
     * consent, which matters most on exactly the orders most likely to be
     * enterprise — where the clause in question is the arbitration one.
     *
     * `shown` = a pre-order: the terms were on the page before the customer paid, and
     * paying accepts them (Pre-Order Terms 14.1). Nobody ticked a box.
     *
     * Absent on legacy orders and on the first orders written before this field
     * existed; treat a missing value as `checkout`.
     */
    channel: { type: String, enum: ["checkout", "offline_admin", "shown"] },
    acceptedAt: Date,
    /** The BUYER's hashed IP. Only ever set on a `checkout` acceptance. */
    ipHash: String,
    /** Admin who keyed in an offline record. Only ever set on `offline_admin`. */
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
  },

  payment: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Payment"
  },
  assignedWarehouse: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Warehouse"
  },
  deliveryZone: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "DeliveryZone"
  },
  subtotal: {
    type: Number,
    required: true
  },
  shippingCost: {
    type: Number,
    default: 0
  },
  /*
    Itemised delivery fees, snapshotted at order time (services/deliveryFeeService.js).
    `shippingCost` above is what was CHARGED (0 when the Black Friday offer or a
    free-shipping coupon waived them); this block says what each fee was and whether
    the offer was used, so the invoice, order page and admin view never re-derive it
    from the live rate card. Absent on orders placed while fees were switched off
    (no delivery fee) and on every older order.
  */
  deliveryFees: {
    type: new mongoose.Schema({
      pin: { type: String, default: null },
      remote: { type: Boolean, default: false },
      distanceKm: { type: Number, min: 0, default: null },       // straight-line from origin; null = PIN not located
      place: {
        type: new mongoose.Schema({ district: String, state: String }, { _id: false }),
        default: undefined,
      },
      band: {                                                   // freight distance band used
        type: new mongoose.Schema({ upToKm: { type: Number, default: null }, ratePerKg: Number, slabRate: Number }, { _id: false }),
        default: undefined,
      },
      mode: { type: String, enum: ['courier', 'freight'], required: true },
      chargedKg: { type: Number, min: 0, required: true },
      estimated: { type: Boolean, default: false },   // a box size was not measured
      gstOnFeesPercent: { type: Number, min: 0, max: 100, default: 0 },
      lines: [new mongoose.Schema({
        code: { type: String, required: true },
        label: { type: String, required: true },
        amount: { type: Number, min: 0, required: true },
      }, { _id: false })],
      total: { type: Number, min: 0, required: true },   // all fees before any waiver
      charged: { type: Number, min: 0, required: true }, // == shippingCost
      offer: {
        type: new mongoose.Schema({
          code: { type: String, required: true },        // 'blackfriday'
          applied: { type: Boolean, required: true },
          saving: { type: Number, min: 0, required: true },
        }, { _id: false }),
        required: true,
      },
    }, { _id: false }),
    default: undefined,
  },
  /*
    What the customer saved, as the server computed it at checkout (Sachin's breakdown):
    `discount` = MRP − price + festival + coupon + karma; `deliveryFees` = fees waived by
    the Black Friday offer or a free-delivery coupon; `total` = both. Snapshotted so the
    order page, invoice and email never re-derive it from today's catalogue. Absent on
    older orders.
  */
  savings: {
    type: new mongoose.Schema({
      discount: { type: Number, min: 0, default: 0 },
      deliveryFees: { type: Number, min: 0, default: 0 },
      total: { type: Number, min: 0, default: 0 },
    }, { _id: false }),
    default: undefined,
  },
  tax: {
    type: Number,
    default: 0
  },
  discount: {
    type: Number,
    default: 0
  },
  // Discount breakdown (server-computed; see services/pricingService.js).
  // `discount` above is the goods-level total = couponDiscount + karmaDiscount
  // (web orders) or salesDiscount.amount (an accepted GTM quotation).
  couponCode: { type: String, default: null },      // applied coupon code snapshot
  couponDiscount: { type: Number, default: 0 },     // rupee discount from the coupon (goods)
  karmaDiscount: { type: Number, default: 0 },      // rupee discount from redeemed karma
  karmaPointsUsed: { type: Number, default: 0 },     // points spent on this order
  karmaAwarded: { type: Boolean, default: false },   // earn-on-delivery idempotency flag
  purchaseCounted: { type: Boolean, default: false }, // once-only guard for the CRM purchase denorm + net LTV (markPurchased)
  purchaseReversed: { type: Boolean, default: false }, // once-only guard for the refund/return LTV reversal (reversePurchase) — PAY-2 / ADR-006
  totalAmount: {
    type: Number,
    required: true
  },
  /*
    A Razorpay offer applied AT THE GATEWAY (e.g. "Flat ₹100 instant discount on
    American Express"). The customer is charged totalAmount − discount; our prices,
    coupons and GST are untouched — totalAmount stays what we sold for. Written only
    by the payment success path after Razorpay itself confirmed the offer (see
    razorpayService._resolveGatewayOffer). Refunds use amountPaid, never totalAmount,
    because that is all the gateway holds.
  */
  gatewayOffer: {
    type: new mongoose.Schema({
      offerIds: { type: [String], default: [] },
      name: { type: String, default: '' },
      discount: { type: Number, required: true },   // rupees taken off by the offer
      amountPaid: { type: Number, required: true }, // rupees actually captured
      paymentId: { type: String, default: '' },
    }, { _id: false }),
    default: undefined,
  },
  // FULFILLMENT status only (the "where is the parcel?" axis). Payment lives on
  // paymentStatus below. `awaiting_payment` is the internal pre-payment state for a
  // just-created order (rendered as "—" in admin — not a real stage); it flips to
  // `processing` the moment payment is captured. Legacy values (pending/confirmed/
  // failed/refunded) were migrated out — see scripts/migrate-order-status-phase2.js.
  status: {
    type: String,
    enum: ["awaiting_payment", "processing", "shipped", "delivered", "returned", "cancelled"],
    default: "awaiting_payment"
  },

  // Denormalized PAYMENT state — the "did we get paid?" axis, kept separate from
  // `status` (the fulfillment axis). Source of truth is the Payment doc + the
  // Razorpay webhook; this mirror is maintained centrally in orderStatusService
  // and drives the admin "Payment" column. (Phase 1 of the payment/fulfillment
  // split — Phase 2 will slim `status` down to fulfillment-only stages.)
  // `cancelled` = the CUSTOMER cancelled the payment (dismissed the Razorpay
  // popup) — distinct from a `status: cancelled` admin order-cancellation. The
  // order stays `awaiting_payment` (retry still possible) and becomes a
  // "payment cancelled" lead.
  // `expired` = the customer never returned to pay (closed the tab / walked away).
  // Set by the abandoned-order sweep (services/leadSweepService.js) ONLY after the
  // payment-reconciliation window has closed, so a genuinely-paid-but-webhook-missed
  // order is never wrongly buried. Distinct from `failed` (gateway rejected an
  // attempt) and `cancelled` (popup dismissed). These drop out of the default admin
  // Orders view and live on as "left at checkout" CRM leads.
  paymentStatus: {
    type: String,
    enum: ["pending", "paid", "failed", "refunded", "cancelled", "expired"],
    default: "pending",
    index: true
  },

  /*
    Money Razorpay captured for an order that was ALREADY paid (two tabs, a stale
    payment link, a second attempt after a slow webhook). The first payment stays
    `order.payment`; each extra capture is recorded here and accounts is alerted to
    refund it by hand — nothing is auto-refunded. Written only by
    razorpayService.processPaymentSuccess, one entry per gateway payment id.
  */
  /*
    "Transfer to another order" (services/orderTransferService.js): money the customer
    paid on one order, moved to another order of the SAME customer instead of refunded.
    One transfer is written on BOTH orders in one transaction, sharing `transferId`:
      transfersOut on the order the money left (its refund due falls by `amountPaise`),
      transfersIn  on the order it went to (counted as paid on it — utils/orderTransfer.js).
    Records are never deleted; an undo sets status `undone` on both. `clientKey` makes
    a double-click or a retry one transfer. No default — absent on every other order.
  */
  transfersOut: { type: [orderTransferSchema('out')], default: undefined },
  transfersIn: { type: [orderTransferSchema('in')], default: undefined },

  duplicateCaptures: {
    type: [new mongoose.Schema({
      gatewayPaymentId: { type: String, required: true },
      payment: { type: mongoose.Schema.Types.ObjectId, ref: "Payment" },
      amount: Number,          // rupees captured
      method: String,
      capturedAt: { type: Date, default: Date.now },
      // paid_twice: a second capture on a paid order. order_cancelled: paid after the
      // order was cancelled. Absent on rows from before 2026-12 = paid_twice.
      reason: { type: String, enum: ['paid_twice', 'order_cancelled'] },
    }, { _id: false })],
    default: undefined,
  },

  /*
    Why online payment attempts failed — one entry per Razorpay payment id, newest
    last, capped (see PAYMENT_ATTEMPTS_CAP in razorpayService). Filled from the
    `payment.failed` webhook so sales/support can see "card declined by bank" instead
    of just "failed". Display/diagnostics only; not queried, so not indexed.
  */
  paymentAttempts: {
    type: [new mongoose.Schema({
      razorpayPaymentId: { type: String, required: true },
      method: String,
      amount: Number,          // rupees
      errorCode: String,
      errorReason: String,
      errorSource: String,
      errorStep: String,
      errorDescription: String,
      at: { type: Date, default: Date.now },
    }, { _id: false })],
    default: undefined,
  },

  // Contact email for guest orders — allows confirmation emails, support, and admin visibility
  // Not required for authenticated orders (user.email is the source of truth)
  guestEmail: {
    type: String,
    lowercase: true,
    trim: true,
    validate: {
      validator: v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
      message: 'Invalid guest email address'
    }
  },

  // Razorpay order id (order_xxx) for the CURRENT payment attempt, stamped when
  // POST /razorpay/create-order mints the gateway order. Lets the reconciliation
  // sweep (services/paymentReconciliationService.js) ask Razorpay whether a stuck
  // awaiting_payment order was in fact captured — the safety net for a missed or
  // misconfigured webhook. Sparse: only gateway-checkout orders carry it (offline
  // payment-link orders are resolved by the payment_link.paid webhook instead).
  razorpayOrderId: { type: String, default: null },
  // Every attempt's Razorpay order id, oldest first (utils/razorpayAttempts.js). A Retry
  // replaces razorpayOrderId, but the customer can still complete the earlier payment.
  // Orders from before 2026-12-21 lack it; readers fall back to razorpayOrderId.
  razorpayOrderIds: { type: [String] },
  // When the reconciliation sweep last asked Razorpay about this order. The sweep
  // takes the least-recently-checked first, so a backlog of abandoned checkouts
  // can't keep a genuinely-paid, webhook-missed order waiting (audit 2026-12-21).
  paymentSweepCheckedAt: { type: Date, default: undefined },

  // Guest checkout session binding (prevents order hijacking)
  sessionId: String,  // Client-provided session ID (for initial order lookup)
  guestSessionHash: String,  // SHA256 hash of server-generated session token (defense-in-depth)
  sessionCreatedAt: Date,  // Timestamp when session was created (anti-replay)
  guestIPHash: String,  // SHA256 hash of guest IP (forensic visibility)
  guestUAHash: String,  // SHA256 hash of guest User-Agent (anomaly detection)
  securityFlags: [{  // Security event tracking
    type: String,
    enum: ['SESSION_EXPIRED_DURING_PAYMENT', 'SESSION_MISMATCH', 'REDIS_UNAVAILABLE', 'GUEST_UA_MISMATCH', 'GUEST_IP_MISMATCH']
  }],
  
  statusHistory: [{
    status: {
      type: String,
      required: true
    },
    timestamp: {
      type: Date,
      default: Date.now
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    },
    reason: String,
    notes: String,
    metadata: mongoose.Schema.Types.Mixed
  }],
  // Invoice/receipt (generated on payment success — see services/invoiceService.js).
  // invoiceNo is the monotonic, human-facing invoice number (assigned once at
  // issuance from the "invoice" Counter, then stable for the life of the order);
  // invoiceUrl/invoicePublicId are set only when archival storage is enabled;
  // invoiceEmailedAt is the idempotency guard so the invoice email fires once.
  //
  // invoiceUrl is EMPTY for anything stored on R2: an invoice lives in the
  // private bucket, which has no permanent address by design. Readers resolve a
  // short-lived signed URL from invoicePublicId + invoiceProvider — never assume
  // invoiceUrl is populated just because an invoice was archived.
  invoiceNo: { type: Number, index: { unique: true, sparse: true } },
  invoiceUrl: String,
  invoicePublicId: String,
  // Absent means Cloudinary: every reader tests `=== 'r2'`, so rows written
  // before the migration route to the legacy provider without a backfill.
  invoiceProvider: { type: String, enum: ['cloudinary', 'r2'], default: undefined },
  invoiceEmailedAt: Date,
  /*
    The REAL GST invoice (owner, 2026-12-03). The legal seller is Roavion
    Automotive Pvt. Ltd.; Accounts makes the tax invoice by hand in Zoho after
    dispatch and uploads the PDF here (services/gstInvoiceService.js). The
    website's own PDF above is only an order summary.

    The file is in the PRIVATE store (never a public URL). `sendCount` is how many
    sends were ASKED for (claimed with a conditional $inc, so a double click is one
    send); `deliveredSends` is which of those the email provider accepted (the
    worker's idempotency guard, so a BullMQ retry never sends twice). `version`
    goes up each time the file is replaced. `history` is the audit trail shown in
    the panel; it never leaves the server for a customer.
  */
  gstInvoice: {
    number: String,
    date: String, // YYYY-MM-DD, the date printed on the Zoho invoice
    file: {
      publicId: String,
      provider: { type: String, enum: ['cloudinary', 'r2'] },
      url: String, // Cloudinary only ('' on R2)
      bytes: Number,
      name: String,
    },
    version: Number,
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedByName: String,
    uploadedAt: Date,
    sendCount: Number,
    deliveredSends: { type: [Number], default: undefined },
    lastSentAt: Date,
    lastSentTo: String,
    lastSentVersion: Number,
    // Why the newest claimed send has not gone out (cleared when it does).
    // `final`: no automatic retry is left, so Accounts must send again.
    lastError: {
      sendNo: Number,
      at: Date,
      code: String,
      reason: String,
      final: Boolean,
    },
    history: {
      type: [{
        _id: false,
        at: Date,
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        byName: String,
        action: { type: String, enum: ['uploaded', 'replaced', 'details_changed', 'send_requested', 'resend_requested', 'sent', 'send_failed'] },
        number: String,
        date: String,
        version: Number,
        note: String,
      }],
      default: undefined,
    },
  },
  // Fulfillment-status emails already sent to the customer. Idempotency guard so a
  // BullMQ retry of send-order-status-email never double-notifies (see services/orderStatusEmailService.js).
  notifiedStatuses: {
    type: [String],
    default: []
  },
  /*
    "On the road" emails sent after dispatch (utils/onTheRoad.js decides, the once-only
    keys are in notifiedStatuses). `parcel` is a shipment id, or 'order' for an order
    shipped without parcels; `n` its running number; `last` = no more for this parcel.
    Written only by orderRepository.claimRoadUpdate / releaseRoadUpdate. No default:
    absent on every order that never had one.
  */
  roadUpdates: {
    type: [{
      parcel: { type: String, required: true },
      n: { type: Number, required: true },
      at: { type: Date, required: true },
      last: { type: Boolean, default: undefined },
      _id: false
    }],
    default: undefined
  },
  // When the "please do not pay the delivery agent" email was sent (utils/noExtraPayment.js;
  // its once-only key is in notifiedStatuses). Absent on every order that never had one.
  noExtraPaymentAt: { type: Date, default: undefined },
  /*
    WhatsApp order updates (services/whatsapp/orderWhatsAppService.js).

    whatsappOptIn is the customer's consent for THIS order: the checkout box, or the
    sales-panel box a staff member ticks after asking. Absent on every order placed
    before the feature — and absent means NO message, never an assumed yes.

    whatsappNotified is the WhatsApp twin of notifiedStatuses, with the same keys. It
    is a SEPARATE array on purpose: sharing one would let a sent email suppress the
    WhatsApp message for the same event (and vice versa). Written only with atomic
    $addToSet / $pull (orderRepository.claimWhatsAppNotified / releaseWhatsAppNotified).
  */
  whatsappOptIn: { type: Boolean, default: undefined },
  /*
    Email order updates (owner, 2026-12-17) — utils/orderUpdatesEmail.js decides the
    recipient for every order email. emailUpdatesOptIn false = the customer unticked
    "Send order updates on email"; updatesEmail = a different address they typed
    (absent → the account email). Both absent on older orders = email as before.
  */
  emailUpdatesOptIn: { type: Boolean, default: undefined },
  updatesEmail: {
    type: String,
    lowercase: true,
    trim: true,
    maxlength: 254,
    default: undefined,
    validate: {
      validator: (v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
      message: 'Invalid order-updates email address',
    },
  },
  whatsappOptInAt: { type: Date, default: undefined },
  whatsappOptInBy: { type: String, enum: ['customer', 'staff'], default: undefined },
  whatsappNotified: { type: [String], default: undefined },
  // Same as shipments[].deliveryNotice, for a legacy order shipped without parcels
  // (its order-level trackingNumber/carrier are what the customer sees).
  deliveryNotice: {
    hash: String,
    sentAt: Date,
    claimHash: String,
    claimedAt: Date
  },
  // Set once the +1-day post-delivery review-request email is sent, so the delayed
  // send-review-request job is idempotent (see services/reviewRequestService.js).
  reviewRequestedAt: Date,
  // Why reviewRequestedAt was set: 'sent', or the reason nothing was sent
  // ('no-email' = no real address, e.g. a phone-only sales-panel customer;
  // 'opted-out'; 'nothing-to-review'). Absent on orders handled before 2026-12-18.
  reviewRequestOutcome: String,

  /**
   * The post-purchase Spin-to-Win reward, denormalised onto the order so the packing
   * team physically cannot miss it. Authoritative record is the SpinResult document;
   * this is a read-optimised snapshot for the admin order screen, the packing slip and
   * the order-placed alert email.
   *
   * ⚠️ DELIBERATELY *NOT* A LINE ITEM. Pushing the goodie into `items` would corrupt
   * every consumer of the financial record: refundMathService's proration base (which
   * has already over-refunded discounted orders once), the GST invoice PDF, Meta CAPI
   * and Google Ads conversion value, units-sold in LTV/analytics, and returns
   * eligibility — a free gift would become "returnable". Orders are immutable financial
   * records; a ₹0 prize is not part of what the customer was charged.
   *
   * ⚠️ Declared as a single-nested SUBDOCUMENT SCHEMA with `default: null`, never a bare
   * nested path with per-field defaults. A `default:` on a nested path materialises the
   * subdocument on EVERY order, and the admin UI then shows a phantom reward on orders
   * that never spun — the exact bug that produced phantom return/refund subdocs here.
   */
  spinReward: {
    type: new mongoose.Schema({
      result: { type: mongoose.Schema.Types.ObjectId, ref: "SpinResult", required: true },
      prize: { type: mongoose.Schema.Types.ObjectId, ref: "SpinPrize", required: true },
      name: { type: String, required: true },
      sku: { type: String, default: null },
      kind: { type: String, required: true },
      imageUrl: { type: String, default: null },
      wonAt: { type: Date, required: true },
      fulfilledAt: { type: Date, default: null },
      /** Set when the order is cancelled/refunded — renders as DO NOT PACK. */
      voidedAt: { type: Date, default: null },
    }, { _id: false }),
    default: null,
  },

  /*
    Set when an abandoned checkout's MONEY HOLDS were handed back — the coupon's global
    and per-user counters, the campaign redemption slot, and any karma points debited.

    All three are taken at order CREATION, before a rupee moves, because that is the only
    way two racing tabs can be stopped from both claiming the last one. The consequence is
    that a customer who never pays has still spent them: without this sweep they are told
    "you have already used this offer" for ever, and a campaign's cap drains on orders
    that were never orders. See sweepStaleCheckoutHolds in services/leadSweepService.js.

    It is also a GATE, not just a record: once the holds are gone the order must never be
    payable again, or the discount would be charged with nothing counting against the
    campaign's cap. routes/razorpay.js refuses to mint a gateway order for one of these.

    Distinct from the fulfilment and payment axes on purpose — releasing a hold says
    nothing about where the parcel is or what the gateway thinks, so it must not disturb
    either (CRM lead classification reads paymentStatus).
  */
  holdsReleasedAt: { type: Date, default: null },

  /**
   * PARCELS. An order can leave in more than one box — stock arrives at different
   * times, an oversized item goes by a different courier — and each parcel has its own
   * courier, AWB, slip and delivery date.
   *
   * ⚠️ `Order.status` REMAINS THE SIX-VALUE ENUM and is DERIVED from this array by
   * utils/orderFulfilment.js `rollUpStatus`. We deliberately did not add a
   * `partially_shipped` value: it would ripple through every consumer that switches on
   * status (admin filters, the {status,createdAt} index, CRM lead classification,
   * analytics reports) and buys nothing the roll-up cannot express. Partiality is a
   * DISPLAY label from `fulfilmentSummary`, never stored state.
   *
   * ⚠️ LEGACY ORDERS CARRY NONE OF THIS, deliberately. Every order placed before split
   * shipments existed has an empty array plus the flat `trackingNumber`/`carrier`/
   * `shippingSlip` fields below, and readers synthesize a single virtual parcel from
   * those (see `legacyShipment`). There is no backfill: rewriting historical financial
   * records to fit a new shape is risk with no reward, and `rollUpStatus` refuses to
   * recompute an order that has no shipments — so a delivered order can never be
   * dragged backwards into "pending" by this feature.
   *
   * Embedded rather than a separate collection: parcels are few per order, are always
   * read with the order, and are never queried on their own at scale.
   */
  shipments: [{
    // Human-facing parcel number within the order ("Parcel 2 of 3"). Assigned on push.
    sequence: { type: Number, required: true },
    status: {
      type: String,
      enum: ["packed", "shipped", "delivered", "lost"],
      default: "packed"
    },
    /**
     * Which order lines, and how many of each, are physically in THIS box.
     * `itemId` refers to an `Order.items[]._id`. The sum across all non-lost parcels
     * may never exceed the ordered quantity — enforced atomically at write time by
     * services/shipmentService.js, because two admins shipping at once would each
     * pass a read-then-write check and together over-ship.
     */
    lines: [{
      itemId: { type: mongoose.Schema.Types.ObjectId, required: true },
      quantity: { type: Number, required: true, min: 1 },
      /*
        Set only when this box carries ONE supplier part of an item bought from
        several suppliers (workflow.lines[].parts, utils/supplierParts.js): each
        supplier ships its part in its own parcel, with its own courier and AWB.
        The item counts as shipped / delivered only once every active part has
        (utils/orderFulfilment.js). Snapshot of the part as it was when it left —
        `partNo`/`partCount`/`partWhat` are for the customer's and the email's
        wording and for readers that do not load the workflow. Absent on every
        other parcel, so nothing that predates part dispatch changes.
      */
      partId: { type: mongoose.Schema.Types.ObjectId, default: undefined },
      partNo: { type: Number, default: undefined },
      partCount: { type: Number, default: undefined },
      partWhat: { type: String, trim: true, maxlength: 120, default: undefined },
      _id: false
    }],
    /**
     * The won Spin-to-Win goodie travels in exactly ONE parcel. Set true on the box the
     * packer puts it in; the service refuses a second. Until it is set on some parcel
     * the order is NOT fully shipped — which is what makes "don't forget the goodie" a
     * structural guarantee rather than a banner someone has to read.
     */
    includesReward: { type: Boolean, default: false },
    trackingNumber: String,
    carrier: {
      name: String,
      code: String,
      trackingUrl: String
    },
    /*
      Per-parcel courier slip (PDF), attached to that parcel's shipped email.

      `url` is only populated for slips stored on CLOUDINARY, where they are
      ordinary public raw assets. On R2 a slip lives in the PRIVATE bucket — it
      carries the customer's name and delivery address, and nothing external ever
      needed it public: the shipped email ATTACHES the PDF (the server fetches the
      bytes itself) and the admin console gets a link minted per view.

      So readers must resolve from `publicId` + `provider`, never assume `url`.
      Absent provider means Cloudinary — every reader tests `=== 'r2'`, so slips
      written before the migration keep working with no backfill.
    */
    shippingSlip: {
      url: String,
      publicId: String,
      provider: { type: String, enum: ['cloudinary', 'r2'], default: undefined },
      uploadedAt: Date
    },
    /*
      The supplier's photo / screenshot of the dispatched parcel, uploaded by the
      procurement team (team panel). PRIVATE: it shows the customer's name, address
      and phone, so it is never attached to the customer email and never given a
      public URL — staff read it through an authorised proxy, and the sales person
      shares it with the customer themselves. Kept apart from `shippingSlip`, which
      IS emailed and is a PDF.
    */
    proofPhoto: {
      publicId: String,
      provider: { type: String, enum: ['cloudinary', 'r2'], default: undefined },
      url: String,            // Cloudinary-era refs only; empty on R2
      contentType: String,
      bytes: Number,
      uploadedAt: Date,
      uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
    },
    /*
      Since Oct 2026 a parcel holds several proofs — photos or PDFs (the courier's
      receipt) — with the same privacy as above. `proofPhoto` is the single proof
      parcels had before: it is still read (shown first, id 'legacy') and is folded
      into this list the next time the parcel's proof is edited. No data migration.
    */
    proofPhotos: {
      type: [{
        publicId: String,
        provider: { type: String, enum: ['cloudinary', 'r2'], default: undefined },
        url: String,
        contentType: String,
        bytes: Number,
        name: String,
        uploadedAt: Date,
        uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
      }],
      default: undefined,
    },
    /*
      What the customer was last told about this parcel's delivery details
      (tracking number, courier, courier link) — services/deliveryUpdateEmailService.js.
      `hash` covers the details in the last shipped / "delivery update" email, so a
      re-save of the same values sends nothing and a real correction sends once.
      `claimHash`/`claimedAt` is a short lease so two workers cannot both send.
    */
    deliveryNotice: {
      hash: String,
      sentAt: Date,
      claimHash: String,
      claimedAt: Date
    },
    /*
      The last "your order is running late" message the customer got about this
      parcel — services/parcelDelayNoticeService.js. `key` is what was said
      ('date-YYYY-MM-DD' = new expected date, 'late-YYYY-MM-DD' = that date has
      passed), `day` the date it was about, `sentDay` the India day it went out
      (at most one per parcel per day). `claimKey`/`claimedAt` is a short lease so
      two workers cannot both send. Customer-facing content only: the staff-only
      overdue reason is never part of it.
    */
    delayNotice: {
      key: String,
      day: String,
      kind: String,
      sentAt: Date,
      sentDay: String,
      claimKey: String,
      claimedAt: Date
    },
    estimatedDelivery: Date,
    shippedAt: Date,
    deliveredAt: Date,
    /*
      What the courier's own tracking said, read by services/courier/courierSyncService.js.
      STAFF ONLY, written by the sync and nothing else. `lastStatus` is the normalised
      courier state (in_transit | out_for_delivery | delivered | failed | unknown);
      `lastScanAt` the courier's newest scan; `noMovementSince` is set while no scan has
      come for COURIER_SYNC_NO_MOVEMENT_HOURS (cleared when one does).
      `deliveredByCourierAt` is the courier's delivery time when the SYNC marked the
      parcel delivered — it doubles as a once-only claim: if staff undo that delivery,
      the sync never marks this parcel delivered again (a person decided otherwise).
    */
    courierSync: {
      lastCheckedAt: Date,
      lastScanAt: Date,
      lastStatus: String,
      noMovementSince: Date,
      deliveredByCourierAt: Date
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    notes: String,
    /*
      Courier progress recorded by operations while the parcel is in transit
      (team panel): picked up → in transit → out for delivery, or delivery failed.
      The customer sees it under the parcel (without who recorded it). "Delivered"
      is not a step — see utils/parcelSteps.js. Newest MAX_PARCEL_STEPS kept.
      `stepCount` is the compare-and-set token: it only ever grows, so a double
      press — or two people at once — adds ONE step.
    */
    trackingSteps: [{
      status: { type: String, enum: PARCEL_STEP_VALUES, required: true },
      note: { type: String, trim: true, maxlength: MAX_STEP_NOTE },
      at: { type: Date, required: true },
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
      _id: false
    }],
    stepCount: Number,
    /*
      The team's expected delivery date while the parcel is in transit (team
      panel; utils/parcelEta.js). STAFF ONLY — the customer's date is
      `estimatedDelivery` above. `day` is the India calendar day 'YYYY-MM-DD';
      the morning job reminds `setBy` in team chat on that day and each working
      morning after it until the parcel is delivered or the date is changed.
      `etaHistory` keeps the newest MAX_ETA_HISTORY changes (old → new, who, when).
    */
    eta: {
      day: String,
      setBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      setByName: String,
      setByTeam: String,
      setAt: Date
    },
    etaHistory: [{
      from: String,
      to: { type: String, required: true },
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
      at: { type: Date, required: true },
      _id: false
    }],
    /*
      Why the parcel is past its expected date (utils/parcelEta.js
      OVERDUE_REASONS) — procurement / operations / admin. STAFF ONLY. `forDay` is the
      eta.day it explains: a new date makes it stale (currentOverdueReason), so
      a parcel overdue again needs a fresh reason. Every save is kept, newest
      MAX_OVERDUE_REASON_HISTORY, in `overdueReasonHistory`.
      `attachment` (optional): ONE private file (photo / screenshot / PDF) proving
      the reason, stored like parcel proofs (storage/privateUploads.js). The
      history entry carries the same ref, so a changed reason never loses an
      older file; files are never deleted. `requestId` makes a retried save a no-op.
    */
    overdueReason: {
      code: String,
      note: { type: String, trim: true, maxlength: 300 },
      forDay: String,
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
      byTeam: String,
      at: Date,
      attachment: { type: new mongoose.Schema({
        key: String,
        provider: String,
        url: String, // Cloudinary only (private); R2 is read by key
        name: String,
        mime: String,
        size: Number,
        uploadedAt: Date,
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
      }, { _id: false }), default: undefined }
    },
    overdueReasonHistory: [{
      code: { type: String, required: true },
      note: { type: String, trim: true, maxlength: 300 },
      forDay: String,
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
      at: { type: Date, required: true },
      requestId: String,
      attachment: { type: new mongoose.Schema({
        key: String,
        provider: String,
        url: String, // Cloudinary only (private); R2 is read by key
        name: String,
        mime: String,
        size: Number,
        uploadedAt: Date,
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
      }, { _id: false }), default: undefined },
      _id: false
    }]
  }],

  /**
   * Lines cancelled BEFORE they were delivered, each with its own refund record.
   *
   * ── WHY AN ARRAY, NOT A FLAG ON EACH ITEM ────────────────────────────────────────
   * Mirrors `shipments[]` above, deliberately. A cancellation is an EVENT with a time,
   * an author, a reason and a sum of money — not a boolean on a line. Two partial
   * cancellations a week apart are two records, and each needs its own refund status
   * because the first can complete while the second is still processing.
   *
   * It also sidesteps the trap this model has already sprung once: a `default:` on a
   * nested path materialises a phantom subdocument on every order ever written (the
   * bogus "PENDING / ₹0.00" return/refund cards that needed a cleanup migration). An
   * array simply starts empty and stays absent from documents that never cancelled.
   *
   * ── WHAT IT DOES NOT DO ──────────────────────────────────────────────────────────
   * It does NOT rewrite `totalAmount` / `subtotal` / `discount`. An order is an
   * immutable financial record of what was charged; the refund is the adjustment, and
   * the two together are the truth. Rewriting the totals would leave the order
   * disagreeing with the invoice AND with what Razorpay actually captured, and would
   * silently corrupt every historical revenue figure derived from them.
   *
   * The order's `status` is likewise untouched until the LAST live line is cancelled —
   * only then does it roll up to `cancelled`, so the whole-order side effects (coupon
   * release, karma clawback, spin-prize clawback, CRM detach, customer email) fire
   * exactly once. See services/cancellationService.js.
   */
  cancellations: [{
    // Human-facing number within the order ("Cancellation 2"). Assigned on push.
    sequence: { type: Number, required: true },
    /**
     * Which order lines, and how many units of each, were cancelled.
     * `itemId` refers to an `Order.items[]._id`. Cancelled + shipped units may never
     * exceed the ordered quantity — enforced atomically at write time by
     * services/cancellationService.js, because two admins cancelling at once would
     * each pass a read-then-write check and together over-cancel.
     */
    lines: [{
      itemId: { type: mongoose.Schema.Types.ObjectId, required: true },
      quantity: { type: Number, required: true, min: 1 },
      _id: false
    }],
    reason: String,
    notes: String,
    cancelledAt: Date,
    // Always an admin: customers cancel whole orders, never single lines.
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    /**
     * The money for THESE lines.
     *
     * `productValuePaise` is the discount-adjusted refundable value computed by
     * services/refundMathService.js — never Σ(price × qty), which is the list value
     * before coupon and karma and over-refunds every discounted order. Shipping is
     * never refunded (signed policy), so this covers goods only.
     */
    refund: {
      productValuePaise: { type: Number, default: 0 },
      // What was actually sent to the gateway. Equals productValuePaise unless the
      // headroom cap bit (an earlier return already drew part of the capture).
      amountPaise: { type: Number, default: 0 },
      status: {
        type: String,
        enum: ["not_applicable", "pending", "processing", "completed", "failed"],
        default: "pending"
      },
      razorpayRefundId: String,
      initiatedAt: Date,
      completedAt: Date,
      failureReason: String,
      // Set when "Check Razorpay" found this refund on Razorpay (typically issued by
      // hand in the dashboard) rather than our API sending it. Audit only.
      reconciledAt: Date,
      reconciledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      /**
       * Once-only guards for the two side effects that are NOT idempotent by nature.
       * A refund webhook can land before this record is persisted, so both the
       * controller and the webhook must be able to run without doubling up:
       *   ltvAdjusted        — the customer's totalSpentPaise decrement
       *   paymentIncremented — the atomic $inc on Payment.refundAmount
       * Same shape as ReturnRequest.refund, for the same reason.
       */
      ltvAdjusted: { type: Boolean, default: false },
      paymentIncremented: { type: Boolean, default: false },

      /*
        Paise of THIS cancellation's value moved to another order instead of refunded
        (services/orderTransferService.js — "Transfer to another order"). What is still
        owed here is productValuePaise − transferredPaise (utils/orderTransfer.js
        refundableValuePaise). A record fully covered by transfers is `not_applicable`:
        nothing is left to send back. No default: absent = nothing moved.
      */
      transferredPaise: { type: Number },

      // Money settled outside the gateway + the admin reversal of that record.
      // Same field set as refundDetails above, from the one shared definition so
      // the two refund surfaces cannot drift.
      ...offlineRefundFields()
    }
  }],

  /**
   * Price corrections: money sent back on a LIVE order because one product was charged
   * too much (a missed offer, a wrong price). The line stays sold; only its price drops.
   *
   * Same shape of decision as `cancellations[]` above, for the same reasons: each is an
   * EVENT with an author, a reason and a sum of money, and `totalAmount` / `subtotal` /
   * `discount` are NEVER rewritten — the order is what was charged, the correction is
   * the adjustment, and every "final amount" figure is derived from the two.
   *
   * Kept ON the order (not in its own collection) because every refund on this order
   * must see it: refundMathService reads committed corrections straight off the order
   * it is already holding, and approving one advances `refundSeq` in the SAME write as
   * the status change — no second document, so no window between them.
   *
   * Amounts are integer paise, GST included. Written only by
   * services/priceCorrectionService.js through orderRepository's compare-and-set
   * methods; `MAX_CORRECTIONS_PER_ORDER` bounds the array.
   */
  priceCorrections: [{
    sequence: { type: Number, required: true }, // "Correction 2" within the order
    // The form's one-time key: a double click or a retried request returns this record.
    clientKey: { type: String, required: true },
    // Which product line (Order.items[]._id), with its name as it was.
    // Absent only on a DELIVERY FEE correction (reason `delivery_fee`): not a product.
    lineId: { type: mongoose.Schema.Types.ObjectId, required: function () { return this.reason !== DELIVERY_FEE_REASON; } },
    lineName: { type: String, default: '' },
    // Units of that line still with the customer when this was raised — the units the
    // amount is spread over if one of them is later cancelled or returned.
    units: { type: Number, required: function () { return this.reason !== DELIVERY_FEE_REASON; }, min: 1 },
    amountPaise: { type: Number, required: true, min: 1 },
    // Snapshot of the GST inside the amount: amountPaise = taxablePaise + gstPaise.
    gstRate: { type: Number, default: 0 },
    taxablePaise: { type: Number, default: 0 },
    gstPaise: { type: Number, default: 0 },
    reason: { type: String, enum: CORRECTION_REASON_VALUES, required: true },
    note: { type: String, default: '', maxlength: MAX_CORRECTION_NOTE_CHARS },
    status: { type: String, enum: CORRECTION_STATUS_VALUES, required: true },
    raisedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    raisedByName: String,
    raisedAt: Date,
    // Approve or reject.
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    decidedByName: String,
    decidedAt: Date,
    decisionNote: { type: String, maxlength: MAX_CORRECTION_NOTE_CHARS },
    // How the money went back. Filled once, when it is recorded as paid.
    payoutMethod: { type: String, enum: CORRECTION_PAYOUT_METHODS },
    payoutReference: { type: String, maxlength: MAX_CORRECTION_REFERENCE_CHARS },
    paidAt: Date, // the day the money left; reports count the correction under it
    payoutRecordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    payoutRecordedByName: String,
    payoutRecordedAt: Date,
    // The credit note Accounts raised for it in the books, when there is one.
    creditNoteNo: { type: String, maxlength: MAX_CREDIT_NOTE_CHARS },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    cancelledByName: String,
    cancelledAt: Date,
    cancelReason: { type: String, maxlength: MAX_CORRECTION_NOTE_CHARS },
    // Once-only guard for the Payment.refundAmount $inc (not idempotent by nature).
    paymentIncremented: { type: Boolean, default: false },
  }],

  /**
   * Products changed on this order after the customer agreed (the first one was out of
   * stock). The order keeps its number and the line keeps its id; `items[]` shows the new
   * product and every change stays here, append-only: what it was, what it became, who,
   * when, and how the customer said yes. Written only by services/productChangeService.js.
   *
   * MONEY: on a paid order `totalAmount`, `subtotal`, `tax` and `discount` are never
   * rewritten, and the line keeps the amount it was charged at. The difference is its own
   * record: an OrderExtraCharge (customer pays more) or a priceCorrection (money goes back).
   */
  productChanges: [{
    clientKey: { type: String, required: true }, // the form's one-time key
    lineId: { type: mongoose.Schema.Types.ObjectId, required: true },
    from: {
      product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
      custom: Boolean,
      variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
      variantLabel: { type: String, default: null },
      name: String,
      image: String,
      quantity: { type: Number, required: true },
      price: { type: Number, required: true }, // unit price ON THE LINE (what was charged for it)
      listPrice: { type: Number, default: null },
      festivalOffer: { type: mongoose.Schema.Types.Mixed, default: undefined },
    },
    // The line's team-workflow record as it was, so an undone change puts it back.
    fromWorkflow: { type: mongoose.Schema.Types.Mixed, default: undefined },
    to: {
      product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
      custom: Boolean,
      variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
      variantLabel: { type: String, default: null },
      name: String,
      image: String,
      quantity: { type: Number, required: true },
      price: { type: Number, required: true }, // unit price ON THE LINE (what was charged for it)
      listPrice: { type: Number, default: null },
      festivalOffer: { type: mongoose.Schema.Types.Mixed, default: undefined },
    },
    catalogPrice: { type: Number, required: true }, // the new product's own unit price that day
    // Integer paise, whole line, GST included: what the line came to, and the new product's amount.
    currentPaise: { type: Number, required: true },
    newPaise: { type: Number, required: true },
    differencePaise: { type: Number, required: true }, // new − current
    settlement: { type: String, enum: SETTLEMENT_VALUES, required: true },
    absorbReason: { type: String, maxlength: MAX_NOTE_CHARS },
    absorbedByName: String,
    extraCharge: { type: mongoose.Schema.Types.ObjectId, ref: "OrderExtraCharge" },
    extraSequence: Number,
    correctionId: mongoose.Schema.Types.ObjectId,
    agreement: {
      how: { type: String, enum: AGREEMENT_CHANNEL_VALUES, required: true },
      at: { type: Date, required: true },
      note: { type: String, maxlength: MAX_NOTE_CHARS },
      proof: [{ publicId: String, provider: String, contentType: String, bytes: Number, name: String }],
    },
    // Supplier payments made for the OLD product: they stay its record, never the new one's cost.
    supplierRequests: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
    // Accounts had already uploaded a GST invoice, so it has to be replaced.
    hadGstInvoice: Boolean,
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    byName: String,
    at: { type: Date, required: true },
    // Taken back before the customer paid the difference: the line is the old product again.
    undoneAt: Date,
    undoneBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    undoneByName: String,
    undoReason: { type: String, maxlength: MAX_NOTE_CHARS },
    // The customer's email about it (services/productChangeEmailService.js): one claim, one send.
    emailClaimedAt: Date,
    emailedAt: Date,
  }],

  trackingNumber: String,
  carrier: {
    name: String,
    code: String,
    trackingUrl: String
  },
  // Legacy single-parcel slip — same contract as the per-parcel one above:
  // `url` is Cloudinary-only, R2 slips are private and resolved from publicId +
  // provider. See the parcel-level comment for why.
  shippingSlip: {
    url: String,
    publicId: String,
    provider: { type: String, enum: ['cloudinary', 'r2'], default: undefined },
    uploadedAt: Date
  },
  trackingEvents: [{
    timestamp: {
      type: Date,
      default: Date.now
    },
    status: String,
    location: String,
    description: String,
    scannedBy: String
  }],
  // estimatedDeliveryDate and actualDeliveryDate removed — unused duplicates of estimatedDelivery / deliveredAt
  estimatedDelivery: Date,
  deliveredAt: Date,
  cancelledAt: Date,
  cancellationReason: String,
  // WHO initiated the cancellation — drives the admin "Cancelled by …" label and
  // lets the CRM/analytics tell an admin cancel apart from a customer self-cancel.
  // `system` is reserved for automated/expiry cancels. Only set when status=cancelled.
  cancelledBy: {
    type: String,
    enum: ["admin", "customer", "system"]
  },
  fulfillmentMetrics: {
    confirmedAt: Date,
    processingStartedAt: Date,
    shippedAt: Date,
    deliveredAt: Date,
    timeToShip: Number, // hours from confirmation to shipping
    timeToDeliver: Number // hours from shipping to delivery
  },
  returnRequest: {
    requestedAt: Date,
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    },
    reason: {
      type: String,
      enum: ["defective", "wrong_item", "other"]
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "item_received", "completed", "cancelled", "refund_processed"]
      // NO `default` here on purpose. `returnRequest` is a Mongoose *nested path*
      // (a plain object, not a sub-schema), so a leaf default would materialize the
      // whole subdoc on EVERY order at creation — a phantom "pending" return with no
      // requestedAt. That polluted the customer order page, hid the Return button
      // (its gate checks !returnRequest.status), and flooded the admin queue. The
      // status is always set explicitly by the real write paths (returnController /
      // orderController), which also stamp `requestedAt` — the "is this real?" marker.
    },
    items: [{
      product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Product"
      },
      quantity: Number,
      reason: String
    }],
    images: [{
      url: String,
      description: String
    }],
    adminNotes: String,
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    },
    approvedAt: Date,
    rejectedReason: String,
    returnShippingLabel: String,
    itemReceivedAt: Date,
    inspectionNotes: String
  },
  /*
    MONEY: the refund fence. Every refund that draws on this order's capture — a return
    (gateway or offline), a line cancellation, the whole-order cancellation — advances
    this by one when it claims, conditional on the value it read with the order. Two
    refunds that computed "what is left" from the same snapshot cannot both commit: the
    second finds the counter moved and claims nothing. See orderRepository.refundFence.

    No default ON PURPOSE: a hydrated order then never carries it as a modified path, so
    an order.save() later in a refund flow can never write back the stale value it read.
  */
  refundSeq: { type: Number },
  refundDetails: {
    requestedAt: Date,
    amount: Number,
    refundType: {
      type: String,
      enum: ["full", "partial"]
    },
    refundMethod: {
      type: String,
      // `offline` = the money was handed back outside the gateway (cash at the counter,
      // NEFT, UPI, cheque) and an admin recorded it. Without this value the mirror write
      // in returnController threw a validation error AFTER the refund had already been
      // committed on the ReturnRequest — see initiateReturnRefund.
      enum: ["original_payment", "store_credit", "bank_transfer", "offline"]
    },
    itemsRefunded: [{
      product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Product"
      },
      quantity: Number,
      amount: Number
    }],
    status: {
      type: String,
      enum: ["pending", "processing", "completed", "failed"]
      // NO `default` — same nested-path footgun as returnRequest above. A default
      // here stamped every order with a phantom ₹0 "pending" refund, which showed on
      // the order page and matched the admin refunds-queue filter. Real refunds are
      // always written with an explicit status + `requestedAt` by the refund flow.
    },
    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    },
    processedAt: Date,
    transactionId: String,
    failureReason: String,
    // Free-text marker. `refundMathService.remainingRefundable` keys off the
    // "Return <id>" prefix to tell a return-sourced mirror apart from a real
    // cancellation refund, so markRefundProcessing CLEARS it when claiming a
    // cancellation — a stale note surviving from a prior return would otherwise
    // make a genuine cancellation refund invisible to the already-refunded total.
    notes: String,
    // Once-only guard for the cumulative Payment.refundAmount write ($inc, hence not
    // idempotent). Mirrors ReturnRequest.refund.paymentRecorded; reset by
    // markRefundProcessing so a retry after a failed attempt can record again.
    paymentRecorded: { type: Boolean, default: false },
    // Set when "Check Razorpay" found this refund on Razorpay rather than our API
    // sending it (see services/refundReconcileService.js). Audit only.
    reconciledAt: Date,
    reconciledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },

    // Money settled outside the gateway + the admin reversal of that record.
    // See models/shared/offlineRefundFields.js for why these are all scalars.
    ...offlineRefundFields()
  },
  notes: String,
  /**
   * Admin corrections to `shippingAddress`, newest last, capped by the writer
   * (services/orderAddressService.js). The order keeps its own trail because the
   * AuditLog collection expires rows after 90 days, and an order is a financial
   * record kept far longer. PIN code and state are never changed this way (they
   * set the delivery charge), so `before`/`after` only ever differ in contact
   * and street fields.
   */
  addressChanges: {
    type: [{
      _id: false,
      at: { type: Date, required: true },
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
      reason: { type: String, maxlength: 300 },
      before: { type: mongoose.Schema.Types.Mixed },
      after: { type: mongoose.Schema.Types.Mixed },
    }],
    default: undefined,
  }
}, {
  timestamps: true 
});

// Indexes for order queries
// COMPOUND indexes for common query patterns
OrderSchema.index({ user: 1, createdAt: -1 }); // User order history (sorted by date)
// Admin orders list: the 🎁 "has an unpacked reward" filter is served by a partial
// index built in config/db.js as `spin_reward_fulfilment`, NOT declared here.
// Declaring it in both places makes MongoDB reject the second one ("Index already
// exists with a different name"), which aborted the whole index-verification pass —
// see the note on SpinResult.order.
OrderSchema.index({ user: 1, status: 1 });      // User orders filtered by status (order tracking page)
OrderSchema.index({ status: 1, createdAt: -1 }); // Admin dashboard (filter by status, sort by date)
// Team panel: a sales member's own orders, newest first (keyset by createdAt/_id).
// Partial: only staff-created orders carry salesUser, so web orders add no entries.
OrderSchema.index(
  { salesUser: 1, createdAt: -1, _id: -1 },
  { partialFilterExpression: { salesUser: { $type: 'objectId' } } }
);
// Team panel: every staff-created order by payment state (sales head, accounts,
// procurement), newest first.
OrderSchema.index(
  { paymentStatus: 1, createdAt: -1, _id: -1 },
  { partialFilterExpression: { salesUser: { $type: 'objectId' } }, name: 'staff_sales_by_payment' }
);
// Team work queues: orders some team still has work on, oldest first (keyset).
// Partial on `open: true`, so the index only ever holds the live queue.
OrderSchema.index(
  { 'workflow.open': 1, 'workflow.enteredAt': 1, _id: 1 },
  { partialFilterExpression: { 'workflow.open': true }, name: 'team_workflow_open' }
);
// Accounts' "Waiting for your approval" → supplier changes, oldest first (keyset).
// Partial on the date, so it holds only orders with a change waiting — a handful.
// Built by scripts/create-supplier-review-index.js (prod runs autoIndex off).
OrderSchema.index(
  { 'workflow.reviewPendingAt': 1, _id: 1 },
  { partialFilterExpression: { 'workflow.reviewPendingAt': { $type: 'date' } }, name: 'workflow_review_pending' }
);
// Item refunds recorded but not yet paid out — the admin's "refunds to pay"
// (admin Company overview). Partial: only orders that have a cancellation.
OrderSchema.index(
  { 'cancellations.refund.status': 1 },
  { partialFilterExpression: { 'cancellations.0': { $exists: true } }, name: 'cancellation_refund_status' }
);
// Price corrections waiting for approval or for the money to be sent — the Accounts
// queue. Partial: only the few orders that ever had a correction are in it.
OrderSchema.index(
  { 'priceCorrections.status': 1, _id: -1 },
  { partialFilterExpression: { 'priceCorrections.status': { $exists: true } }, name: 'price_correction_status' }
);
// Team "Paid orders": every order in the team workflow, newest first.
OrderSchema.index(
  { paymentStatus: 1, createdAt: -1, _id: -1 },
  { partialFilterExpression: { 'workflow.enteredAt': { $type: 'date' } }, name: 'team_workflow_paid' }
);
// Staff lists by list date (paid date, or created date while unpaid) — the
// listDate twins of the three createdAt indexes above, plus the admin list and
// the open work queues. Built by scripts/backfill-order-list-date.js (prod runs
// autoIndex off). The createdAt ones stay until $indexStats shows them unused.
OrderSchema.index(
  { salesUser: 1, listDate: -1, _id: -1 },
  { partialFilterExpression: { salesUser: { $type: 'objectId' } }, name: 'staff_sales_by_list_date' }
);
OrderSchema.index(
  { paymentStatus: 1, listDate: -1, _id: -1 },
  { partialFilterExpression: { salesUser: { $type: 'objectId' } }, name: 'staff_sales_by_payment_list_date' }
);
OrderSchema.index(
  { paymentStatus: 1, listDate: -1, _id: -1 },
  { partialFilterExpression: { 'workflow.enteredAt': { $type: 'date' } }, name: 'team_workflow_paid_list_date' }
);
OrderSchema.index(
  { 'workflow.open': 1, listDate: 1, _id: 1 },
  { partialFilterExpression: { 'workflow.open': true }, name: 'team_workflow_open_list_date' }
);
OrderSchema.index({ listDate: -1, _id: -1 }, { name: 'order_list_date' });
// "Ship before payment" orders (services/payLaterService.js): the accounts list
// (newest approval first), the outstanding-limit sum and the hourly chase. Partial,
// so it holds only the handful of orders the admin ever let ship unpaid.
OrderSchema.index(
  { paymentStatus: 1, 'payLater.approvedAt': -1, _id: -1 },
  { partialFilterExpression: { 'payLater.approvedAt': { $type: 'date' } }, name: 'order_pay_later' }
);
// Pre-order bookings (services/preOrderStaffService.js): the staff list and the sweep.
// Partial, so it holds only confirmed bookings.
OrderSchema.index(
  { 'preOrder.confirmedAt': -1, _id: -1 },
  { partialFilterExpression: { 'preOrder.confirmedAt': { $type: 'date' } }, name: 'order_pre_order' }
);
// Accounts' B2B / B2C check (services/salesTypeService.js): both lists, newest
// first. Partial, so it holds only GTM orders that carry a check — not every order.
OrderSchema.index(
  { 'buyerTypeCheck.status': 1, createdAt: -1, _id: -1 },
  { partialFilterExpression: { 'buyerTypeCheck.status': { $exists: true } }, name: 'order_sales_type_check' }
);

// SINGLE-FIELD indexes for specific lookups
// Declared retroactively from $indexStats (2026-08-21): these were hand-built in
// production and existed in NO schema, so `audit-index-drift` reported them as EXTRA
// forever and `--allow-drop` would have deleted indexes that real traffic depends on.
// The ops counts below are measured over a 162h window, not assumed.
OrderSchema.index({ status: 1 }); // 1,023 ops — status-only filters (admin counts)

OrderSchema.index({ trackingNumber: 1 }); // Tracking lookup
OrderSchema.index({ 'returnRequest.status': 1 }); // Return request queries
OrderSchema.index({ 'refundDetails.status': 1 }); // Refund status queries
// Refund-webhook fallback lookup by Razorpay refund id (findOneByRefundId). Sparse: only
// orders that have actually been refunded carry a transactionId.
OrderSchema.index({ 'refundDetails.transactionId': 1 }, { sparse: true });

// CRITICAL: Guest order lookup (order confirmation page, guest order tracking).
//
// PLAIN, deliberately — NOT `partialFilterExpression: { sessionId: { $type: 'string' } }`.
// That form was tried and is a trap: MongoDB's planner does not infer that an
// equality predicate satisfies a `$type` partial filter, so `findOne({ sessionId })`
// is not provably inside the filter, the index is discarded, and the query
// COLLSCANs — the exact scan this index exists to prevent. The identical mistake on
// `carts` cost a 59,638-document scan per cart read and triggered an Atlas
// query-targeting alert (see repositories/cartRepository.js).
//
// Unlike the cart indexes this one is NOT unique, so the partial filter bought no
// correctness — only a marginal index-size saving — while breaking every read.
// A plain index is always planner-usable and is what production actually has.
// Do not "fix the drift" by making this partial again.
OrderSchema.index({ sessionId: 1 });
// "Where is my order?" on WhatsApp (services/rexa/tools.js): the assistant may only
// read orders whose delivery phone IS the number messaging us, so the lookup is an
// exact match on a short list of spellings of that number — never a regex scan.
// Plain, for the same planner reason as sessionId above. Build it with
// `npm run create-whatsapp-assistant-indexes -- --apply` (prod runs autoIndex off).
OrderSchema.index({ 'shippingAddress.phone': 1, createdAt: -1 }, { name: 'order_shipping_phone' });
// Reconciliation of quotation-first payment parts (paymentReconciliationService
// .reconcileSalesLinks): only orders with a WAITING part are indexed.
OrderSchema.index(
  { 'paymentParts.status': 1, _id: 1 },
  { name: 'order_payment_parts_pending', partialFilterExpression: { 'paymentParts.status': 'pending' } }
);

/*
  Affiliate attribution reporting ("which orders did this affiliate bring, newest first")
  is indexed in config/db.js as `affiliate_attribution`, and deliberately NOT here.

  ⚠️ It was `{ sparse: true }`, which was wrong. A COMPOUND sparse index omits a document
  only when it is missing EVERY indexed key — and `createdAt` is on every order — so it
  indexed the entire collection while the comment claimed it indexed a small minority.
  Measured on 3,000 orders with 5% referred: sparse 49,152 bytes vs partial 20,480.

  The correct form is `partialFilterExpression: { 'affiliate.affiliate': { $exists: true } }`,
  and `$exists` is safe here where `$type` would not be: the planner CAN prove an equality
  on a non-null value is contained by an `$exists` filter, so the query still uses the
  index (verified by explain, 1 key examined). That is the same construction the
  spin_reward_fulfilment index uses a few lines above it.

  Declared only in db.js because it carries an explicit name — see models/SpinResult.js
  for why a named index declared in both places aborts the whole verification pass.
*/

// Paid date + list date (utils/orderListDate.js): every save, so no path that
// marks an order paid can leave it listed under its created date.
OrderSchema.pre('save', function() {
  stampListDate(this);
});

// Pre-save middleware to add initial status to history
OrderSchema.pre('save', function() {
  // Only add to history if this is a new document or status changed
  if (this.isNew || this.isModified('status')) {
    // Initialize statusHistory if it doesn't exist
    if (!this.statusHistory) {
      this.statusHistory = [];
    }
    
    // Add current status to history if not already there
    const lastHistoryStatus = this.statusHistory.length > 0 
      ? this.statusHistory[this.statusHistory.length - 1].status 
      : null;
    
    if (lastHistoryStatus !== this.status) {
      this.statusHistory.push({
        status: this.status,
        timestamp: new Date()
      });
    }
  }
});

// Method to get valid next statuses
OrderSchema.methods.getValidNextStatuses = function() {
  const transitions = {
    'pending': ['confirmed', 'cancelled', 'failed'],
    'confirmed': ['processing', 'cancelled'],
    'processing': ['shipped', 'cancelled'],
    'shipped': ['delivered'],
    'delivered': ['refunded'],
    'cancelled': [],
    'refunded': [],
    'failed': []
  };
  return transitions[this.status] || [];
};

// Method to check if status transition is valid
OrderSchema.methods.canTransitionTo = function(newStatus) {
  const validStatuses = this.getValidNextStatuses();
  return validStatuses.includes(newStatus);
};

const Order = mongoose.model("Order", OrderSchema);

export default Order;
