import mongoose from 'mongoose';

/**
 * One row per customer PHONE: the last time sales sent that customer a fresh payment
 * link from the checkout-rescue queue (services/checkoutRescueService.js).
 *
 * `_id` IS the key — `p:<last 10 digits>` — so "at most one nudge per customer per
 * window" is enforced by MongoDB's own `_id` uniqueness. No extra index to build
 * (prod runs with autoIndex off), and two clicks from two salespeople at the same
 * moment cannot both win: the loser's upsert hits a duplicate `_id`.
 *
 * State, per send:
 *   creating → the claim is taken, the new order + link are being made
 *   ready    → the order and its link exist; the WhatsApp message is the order's
 *              `checkout_rescue` event (NotificationLog says whether it went out)
 *   failed   → nothing reached the customer (no order made); a new send may claim it
 */
const CheckoutRescueSchema = new mongoose.Schema(
  {
    _id: { type: String },
    phone: { type: String, required: true }, // 10 digits
    state: { type: String, enum: ['creating', 'ready', 'failed'], required: true },
    at: { type: Date, required: true }, // when this send was claimed
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, default: '' },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    sourceOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    total: { type: Number, default: null }, // the new order's server-computed total
    note: { type: String, default: '' }, // why it failed, in plain words
    sends: { type: Number, default: 0 }, // how many times this customer was nudged
  },
  { timestamps: true, versionKey: false },
);

export const rescueIdOf = (tenDigits) => `p:${tenDigits}`;

export default mongoose.models.CheckoutRescue || mongoose.model('CheckoutRescue', CheckoutRescueSchema);
