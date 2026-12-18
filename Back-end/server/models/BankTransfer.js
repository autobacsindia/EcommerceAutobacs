import mongoose from 'mongoose';
import { SlipReadSchema } from './shared/slipReadSchema.js';

/**
 * A customer paid a sales order by bank transfer (NEFT / RTGS / IMPS / UPI to the
 * company account) instead of the website or a payment link.
 *
 *   pending   — GTM recorded it with the screenshot and UTR; the order is still
 *               unpaid and its payment links have been cancelled.
 *   confirmed — accounts (or the admin) found the money in the bank; the order is paid.
 *   rejected  — not found / wrong amount; the order is unpaid again, with the reason.
 *
 * A screenshot is not money, so nothing here marks an order paid until a person
 * who can see the bank account confirms it (services/bankTransferService.js).
 *
 * Its own small collection rather than a field on Order: the "waiting for
 * accounts" list and the bell count then scan a few rows, not every order, and the
 * UTR can be unique across orders.
 */
const FileSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true },
    provider: { type: String },
    contentType: { type: String },
    bytes: { type: Number },
    name: { type: String },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const HistorySchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String },
    action: { type: String, enum: ['recorded', 'edited', 'withdrawn', 'confirmed', 'rejected'], required: true },
    note: { type: String },
  },
  { _id: false },
);

/**
 * One bank credit. A customer may pay one order in pieces (₹1,00,000 by NEFT one
 * day, ₹85,000 by UPI the next): each piece has its own UTR, amount and date, and
 * the rows add up to `amount`. Transfers recorded before 2026-12-18 have no rows —
 * their one UTR is `reference` (utils read both through paymentRows()).
 */
const PaymentRowSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true },
    referenceKey: { type: String, required: true },
    amount: { type: Number, required: true, min: 0.01 },
    paidOn: { type: Date, required: true },
  },
  { _id: false },
);

const BankTransferSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    orderNumber: { type: String },
    // Set when this transfer pays one EXTRA charge (models/OrderExtraCharge.js) on an
    // already-paid order: `amount` is then that extra's, and the order is not touched.
    extraCharge: { type: mongoose.Schema.Types.ObjectId, ref: 'OrderExtraCharge', default: undefined },
    salesUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    salesUserName: { type: String },
    customer: { name: String, city: String },
    /** Rupees — always the order's full total at the time it was recorded. */
    amount: { type: Number, required: true, min: 0 },
    /** The bank's UTR / reference, as typed. With several payments: every UTR, comma-separated (for display and search). */
    reference: { type: String, required: true },
    /** Upper-cased, spaces and dashes removed — what uniqueness is checked on. With several payments: the first one's. */
    referenceKey: { type: String, required: true },
    /** With several payments: the LAST one's date — the day the full amount was in the bank. */
    paidOn: { type: Date, required: true },
    /** Each bank credit (1–5), adding up to `amount`. Absent on transfers recorded before rows existed. */
    payments: { type: [PaymentRowSchema], default: undefined },
    note: { type: String },
    files: { type: [FileSchema], default: [] },
    /** Which of reference / date were read from the slip vs typed (models/shared/slipReadSchema.js). */
    slipRead: { type: SlipReadSchema, default: null },
    status: { type: String, enum: ['pending', 'confirmed', 'rejected', 'withdrawn'], default: 'pending', required: true },
    /**
     * true while pending or confirmed. The UTR index is unique over active rows
     * only, so a REJECTED transfer (wrong UTR typed, say) does not block the right
     * one — but one real UTR can never pay two orders.
     */
    active: { type: Boolean, default: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    recordedByName: { type: String },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedByName: { type: String },
    reviewedAt: { type: Date },
    reviewNote: { type: String },
    history: { type: [HistorySchema], default: [] },
  },
  { timestamps: true },
);

// One real UTR pays one order. Also built at startup by config/db.js
// ensureCriticalIndexes (autoIndex is off in production). `active: true`, not
// `$ne` — MongoDB rejects `$ne` in a partialFilterExpression.
BankTransferSchema.index(
  { referenceKey: 1 },
  { unique: true, partialFilterExpression: { active: true }, name: 'bank_transfer_utr_active' },
);
// The same, for every UTR of a transfer paid in several pieces: one UTR can never
// be a second piece of another transfer either. Partial on `$type: 'string'` so the
// older transfers without rows are left out (they would all index as null and
// collide). Also built at startup by config/db.js ensureCriticalIndexes.
BankTransferSchema.index(
  { 'payments.referenceKey': 1 },
  { unique: true, partialFilterExpression: { active: true, 'payments.referenceKey': { $type: 'string' } }, name: 'bank_transfer_payment_utr_active' },
);
// The lists: newest first, by status (keyset on createdAt/_id).
BankTransferSchema.index({ status: 1, createdAt: -1, _id: -1 }, { name: 'bank_transfer_status_recent' });
// The list's "Amount" and "Latest paid date" sorts (TRANSFER_SORTS). Measured on
// 100,000 transfers: without these, a page of the confirmed tab read all 82,225
// confirmed rows and sorted them in memory (~50 ms); with them it reads 26.
// Also built at startup by config/db.js ensureCriticalIndexes.
BankTransferSchema.index({ status: 1, amount: -1, _id: -1 }, { name: 'bank_transfer_status_amount' });
BankTransferSchema.index({ status: 1, paidOn: -1, _id: -1 }, { name: 'bank_transfer_status_paid_on' });
BankTransferSchema.index({ order: 1, createdAt: -1 }, { name: 'bank_transfer_order' });

export default mongoose.models.BankTransfer || mongoose.model('BankTransfer', BankTransferSchema);
