import mongoose from 'mongoose';

/**
 * A stock take: one supplier counting one godown over an hour or a few days
 * (Autobacs Partner app, 2026-12-22). Each count is an ordinary stock move
 * (reason 'count') that carries `take`, so the shelf numbers are right at once
 * and the variance report is only a sum over those moves.
 *
 * One OPEN take per godown: two phones counting the same godown share it.
 * Supplier-side only, like every stock record.
 */
const SupplierStockTakeSchema = new mongoose.Schema(
  {
    supplierAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount', required: true },
    godown: { type: mongoose.Schema.Types.ObjectId, default: null }, // null = the main godown
    status: { type: String, enum: ['open', 'finished'], default: 'open', required: true },
    // Counts saved so far. Raised in the count's own transaction, so finishing and
    // a last count can never both think they came first.
    counts: { type: Number, default: 0, min: 0 },
    finishedAt: { type: Date, default: null },
    // Fixed when finished: the report's totals, and what had stock here but was never
    // counted (stock keeps changing afterwards; this list must not).
    totals: {
      type: new mongoose.Schema({
        products: Number, counted: Number, found: Number, missing: Number, foundPaise: Number, missingPaise: Number,
      }, { _id: false }),
      default: undefined,
    },
    notCounted: {
      type: [new mongoose.Schema({
        listing: { type: mongoose.Schema.Types.ObjectId, required: true },
        title: { type: String, default: '' },
        variantName: { type: String, default: '' },
        qty: { type: Number, required: true },
      }, { _id: false })],
      default: undefined,
    },
    notCountedTotal: { type: Number, default: 0 },
  },
  { timestamps: true }
);

SupplierStockTakeSchema.index(
  { supplierAccount: 1, godown: 1 },
  { unique: true, name: 'stock_take_one_open', partialFilterExpression: { status: 'open' } }
);
// The list, newest first (keyset on _id).
SupplierStockTakeSchema.index({ supplierAccount: 1, _id: -1 }, { name: 'stock_take_owner' });

export default mongoose.models.SupplierStockTake || mongoose.model('SupplierStockTake', SupplierStockTakeSchema);
