import mongoose from 'mongoose';

/**
 * A salesperson's claim that they handled a website order (the customer called us).
 * The marketing head or an admin approves it, linked to a real order, or rejects it
 * with a reason. Approving credits the order to the salesperson (`Order.salesUser`),
 * so its Roav Points come from the ordinary ledger. No points are stored here.
 *
 * Status: waiting → approved | rejected. Both are final; a corrected claim is a new one.
 *
 * `_id` is made by the form (one per form, an ObjectId), not by the server: a double
 * click or a retry inserts the same `_id`, so MongoDB's own unique `_id` index refuses
 * the second one. No other index is needed: lists page on `_id`, and the collection
 * grows by a few rows a day.
 *
 * Every detail is optional (owner, 2026-12-29); the service refuses only an empty form.
 */
const OrderClaimSchema = new mongoose.Schema(
  {
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    submittedByName: { type: String, default: '' },

    customerName: { type: String, default: '' },
    customerPhone: { type: String, default: '' }, // last 10 digits
    customerEmail: { type: String, default: '' },
    orderRef: { type: String, default: '' }, // exactly what was typed
    note: { type: String, default: '' },

    // The real order: matched when the claim was sent, or linked while approving.
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },

    status: { type: String, enum: ['waiting', 'approved', 'rejected'], default: 'waiting' },
    reason: { type: String, default: '' }, // why it was rejected
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedByName: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model('OrderClaim', OrderClaimSchema);
