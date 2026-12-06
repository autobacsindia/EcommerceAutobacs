import mongoose from 'mongoose';

/**
 * Which Updates-feed items a supplier's phones were already told about.
 *
 * The feed (services/supplierPortal/notifications.js) is DERIVED from the
 * records, so there is no "event row" to mark as pushed. Instead the push sweep
 * remembers the feed item ids it has sent (newest MAX_SENT_IDS), one row per
 * supplier account. `rev` makes the claim a compare-and-set: two sweeps racing
 * on one account cannot both send the same update.
 */
const SupplierPushStateSchema = new mongoose.Schema(
  {
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount', required: true },
    sentIds: { type: [String], default: [] },
    rev: { type: Number, default: 0 },
  },
  { timestamps: true },
);

SupplierPushStateSchema.index({ account: 1 }, { unique: true, name: 'partner_push_state_account' });

export default mongoose.models.SupplierPushState || mongoose.model('SupplierPushState', SupplierPushStateSchema);
