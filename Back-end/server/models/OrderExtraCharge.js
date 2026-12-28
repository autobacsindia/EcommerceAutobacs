import mongoose from 'mongoose';
import { offlineRefundFields } from './shared/offlineRefundFields.js';

/**
 * An extra amount the customer agreed to pay on an order they have ALREADY paid.
 *
 *   awaiting_accounts ──accounts approves──▶ approved ──customer pays──▶ paid
 *          │                                    │
 *          ├──accounts rejects──▶ rejected      └──GTM cancels──▶ cancelled
 *          └──GTM cancels──▶ cancelled
 *
 * ORDERS ARE IMMUTABLE FINANCIAL RECORDS. Nothing here changes the Order: not
 * totalAmount, paymentStatus, paidAt, listDate or invoiceNo. The server works out
 * "original + paid extras" from these rows (utils/extraCharge.js).
 *
 * Its own collection, like BankTransfer: the Accounts queue and the bell read a few
 * rows, and an extra has its own payment, receipt and refund.
 *
 * Every change is a compare-and-set on `status`, so a double click or two people at
 * once act once. A financial record: never deleted.
 *
 * MONEY ALREADY RECEIVED (paidVia 'received_outside'): the customer paid outside the
 * website (UPI / bank). The Admin, the Marketing head or Accounts records it with a
 * screenshot and a reason; it is born 'paid' — no Accounts step. The same three may
 * EDIT it (each change kept in `history`, `rev` counts the edits) or VOID a wrong one
 * ('paid' → 'voided', with a reason). Every total only counts 'paid', so a voided
 * entry drops out everywhere and stays on the record.
 */
const ProofFileSchema = new mongoose.Schema({
  publicId: { type: String, required: true },
  provider: { type: String, default: '' },
  contentType: { type: String, required: true },
  bytes: { type: Number, default: 0 },
  name: { type: String, default: '' },
});
const LinkSchema = new mongoose.Schema({
  id: { type: String, required: true },
  url: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  status: { type: String, enum: ['pending', 'paid', 'cancelled', 'expired'], default: 'pending' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  createdAt: { type: Date, default: Date.now },
}, { _id: false });

const HistorySchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  byName: { type: String, default: '' },
  action: { type: String, required: true },
  note: { type: String, default: '', maxlength: 1000 },
}, { _id: false });

const RefundSchema = new mongoose.Schema({
  status: { type: String, enum: ['due', 'processing', 'completed', 'failed'], required: true },
  dueReason: { type: String, default: '' },
  method: { type: String, enum: ['razorpay', 'offline'], default: undefined },
  amountPaise: { type: Number, default: undefined },
  razorpayRefundId: { type: String, default: undefined },
  failureReason: { type: String, default: undefined },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
  byName: { type: String, default: undefined },
  completedAt: { type: Date, default: undefined },
  ...offlineRefundFields(),
}, { _id: false });

const OrderExtraChargeSchema = new mongoose.Schema({
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  orderNumber: { type: String, default: '' },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // the customer
  salesUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  salesUserName: { type: String, default: '' },
  customer: { name: { type: String, default: '' }, city: { type: String, default: '' } },

  sequence: { type: Number, required: true }, // "Extra 2" on this order
  // A fresh key per form opened: pressing Save twice makes one extra.
  clientKey: { type: String, required: true, maxlength: 64 },

  amount: { type: Number, required: true, min: 1 }, // rupees, GST included
  reason: { type: String, required: true, maxlength: 500 },
  customerConfirmed: { type: Boolean, required: true },
  // The price difference of a changed product (Order.productChanges): which change, on
  // which line. Once paid it counts as that line's new price (utils/productChange.js).
  productChange: {
    type: new mongoose.Schema({
      changeId: { type: mongoose.Schema.Types.ObjectId, required: true },
      lineId: { type: mongoose.Schema.Types.ObjectId, required: true },
      name: { type: String, default: '' },
    }, { _id: false }),
    default: undefined,
  },

  status: {
    type: String,
    enum: ['awaiting_accounts', 'approved', 'paid', 'rejected', 'cancelled', 'voided'],
    default: 'awaiting_accounts',
    required: true,
  },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  requestedByName: { type: String, default: '' },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  decidedByName: { type: String, default: '' },
  decidedAt: { type: Date, default: null },
  decisionNote: { type: String, default: '', maxlength: 500 },

  // Every Razorpay link made for this extra; at most one is live at a time.
  links: { type: [LinkSchema], default: [] },
  // A bank transfer is recorded and waiting for Accounts (models/BankTransfer.js).
  bankTransferPendingAt: { type: Date, default: undefined },
  transfer: { type: mongoose.Schema.Types.ObjectId, ref: 'BankTransfer', default: undefined },

  // Filled once, when the money is confirmed.
  paidVia: { type: String, enum: ['razorpay', 'bank_transfer', 'received_outside'], default: undefined },
  paidAt: { type: Date, default: null }, // what sales reports count it under
  gatewayPaymentId: { type: String, default: undefined },
  payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: undefined },
  // Its own number from the invoice series, assigned once when the receipt is made.
  receiptNo: { type: Number, default: undefined },
  receiptEmailedAt: { type: Date, default: undefined },

  // Money already received outside the website (see the header).
  received: {
    type: new mongoose.Schema({
      on: { type: Date, required: true }, // the day the customer paid
      // What it was for (config/extraCharges.js RECEIVED_PURPOSES). Product money carries
      // GST inside the amount and counts in margin + Roav Points; charges do not.
      purpose: { type: String, enum: ['product', 'delivery', 'packing', 'other'], default: 'product' },
      // Snapshot of the GST split at entry, in rupees (computed in paise): amount = taxable + gst.
      gstRate: { type: Number, default: 0 },
      taxable: { type: Number, default: 0 },
      gst: { type: Number, default: 0 },
      reference: { type: String, default: '' }, // UTR, optional
      referenceKey: { type: String, default: undefined }, // unique while the entry stands; cleared on void
      proof: { type: [ProofFileSchema], default: [] },
      orderTotal: { type: Number, required: true }, // the order's original total, for the summary
      // A price change is for ONE product line: the order page shows that line at the
      // new price. Snapshot of which line (index in order.items + its id and title).
      // Absent on entries saved before 2026-12-04: spread over the lines by value.
      item: {
        type: new mongoose.Schema({
          lineId: { type: mongoose.Schema.Types.ObjectId, required: true },
          name: { type: String, default: '' },
        }, { _id: false }),
        default: undefined,
      },
    }, { _id: false }),
    default: undefined,
  },
  voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
  voidedByName: { type: String, default: undefined },
  voidedAt: { type: Date, default: undefined },
  voidReason: { type: String, default: undefined, maxlength: 500 },
  // Received entries: how many times it was edited. An edit is a compare-and-set on
  // this, so two people editing at once cannot overwrite each other; Roav Points key
  // their award on it, so a changed amount reverses the old award and earns anew.
  rev: { type: Number, default: undefined },
  editedAt: { type: Date, default: undefined },
  editedByName: { type: String, default: undefined },

  refund: { type: RefundSchema, default: undefined },
  history: { type: [HistorySchema], default: [] },
}, { timestamps: true });

// Also built at startup by config/db.js ensureCriticalIndexes (autoIndex is off in production).
OrderExtraChargeSchema.index({ order: 1, sequence: 1 }, { unique: true, name: 'extra_charge_order_sequence' });
OrderExtraChargeSchema.index({ order: 1, clientKey: 1 }, { unique: true, name: 'extra_charge_order_client_key' });
OrderExtraChargeSchema.index({ status: 1, createdAt: -1, _id: -1 }, { name: 'extra_charge_status_recent' });
OrderExtraChargeSchema.index({ salesUser: 1, createdAt: -1, _id: -1 }, { name: 'extra_charge_seller_recent' });
// Sales reports: money received in a date range.
OrderExtraChargeSchema.index({ status: 1, paidAt: -1 }, { name: 'extra_charge_status_paid_at' });
// Webhook lookup and the missed-webhook sweep.
OrderExtraChargeSchema.index(
  { 'links.id': 1 },
  { name: 'extra_charge_link_id', partialFilterExpression: { 'links.id': { $type: 'string' } } },
);
OrderExtraChargeSchema.index(
  { 'links.status': 1, _id: 1 },
  { name: 'extra_charge_link_pending', partialFilterExpression: { 'links.status': 'pending' } },
);
// "Extra payments received" summary (keyset on createdAt) and the UTR duplicate check.
OrderExtraChargeSchema.index(
  { paidVia: 1, createdAt: -1, _id: -1 },
  { name: 'extra_charge_received_recent', partialFilterExpression: { paidVia: 'received_outside' } },
);
OrderExtraChargeSchema.index(
  { 'received.referenceKey': 1 },
  { unique: true, name: 'extra_charge_received_reference', partialFilterExpression: { 'received.referenceKey': { $type: 'string' } } },
);
// Admin's "refund due" list.
OrderExtraChargeSchema.index(
  { 'refund.status': 1, createdAt: -1, _id: -1 },
  { name: 'extra_charge_refund_status', partialFilterExpression: { 'refund.status': { $type: 'string' } } },
);

export default mongoose.models.OrderExtraCharge || mongoose.model('OrderExtraCharge', OrderExtraChargeSchema, 'order_extra_charges');
