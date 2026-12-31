import mongoose from 'mongoose';

/**
 * Per-order Roav Points inputs the order itself does not record: "special
 * sourcing" (air-urgent or sub-dealer, earns 75%), set by an admin, and a change
 * of "Sold by" the ledger still has to follow. Kept OFF the Order document on purpose: the order is the customer's
 * financial record and other sessions own its writes.
 *
 * `rev` bumps on every change. The ledger keys its earn rows by revision, so a
 * change after the order already earned is applied as "reverse rev N, earn rev
 * N+1" — never by rewriting a row. A change of seller bumps it too, so a person
 * credited again after being removed earns under fresh keys.
 */
const IncentiveOrderFlagSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    specialSourcing: { type: Boolean, default: false },
    rev: { type: Number, default: 0 },
    // "Sold by" was set to nobody: no one earns, not even the CRM rep on the order.
    // Read only while the order has no salesUser.
    sellerCleared: { type: Boolean, default: false },
    // Set in the same transaction as the seller change; removed by the sweep once the
    // ledger has followed it. Present = work still owed.
    sellerChangedAt: { type: Date },
    note: { type: String, default: '', maxlength: 300 },
    setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    setByName: { type: String, default: '' },
  },
  { timestamps: true }
);

IncentiveOrderFlagSchema.index({ order: 1 }, { unique: true, name: 'incentive_flag_order' });

export default mongoose.model('IncentiveOrderFlag', IncentiveOrderFlagSchema);
