import mongoose from 'mongoose';
import { SERIALS_PER_MOVE_MAX, STOCK_REASONS } from '../config/supplierPortal.js';

/**
 * One change to a supplier's own stock count (their inventory in the Autobacs
 * Partner app). Written in the same transaction as the count it changes, so the
 * history always adds up to the number shown.
 *
 * Supplier-side ONLY: nothing here changes Product.stock or anything a customer
 * sees (owner, 2026-11-29).
 *
 * `key` is the app's idempotency key: a retried "received 10" (lost reply, double
 * tap) finds its earlier move and changes nothing.
 */
const SupplierStockMoveSchema = new mongoose.Schema(
  {
    supplierAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount', required: true },
    listing: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierListing', required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // Snapshot for the history list (a later rename does not rewrite history).
    title: { type: String, default: '', maxlength: 200 },
    variantName: { type: String, default: '', maxlength: 80 },
    reason: { type: String, enum: STOCK_REASONS, required: true },
    delta: { type: Number, required: true, validate: Number.isInteger },
    qtyAfter: { type: Number, required: true, min: 0, validate: Number.isInteger },
    note: { type: String, default: '', trim: true, maxlength: 200 },
    // Where: null = the main godown. A transfer keeps the total (delta 0) and moves
    // `qty` units from `godown` to `toGodown`.
    godown: { type: mongoose.Schema.Types.ObjectId, default: null },
    toGodown: { type: mongoose.Schema.Types.ObjectId, default: null },
    qty: { type: Number, default: null },
    // Serial-tracked products: the serials this move took in, out or across, as
    // matching keys (capitals, no spaces — SupplierSerial.serialKey).
    serials: { type: [String], default: undefined, validate: (v) => !v || v.length <= SERIALS_PER_MOVE_MAX },
    key: { type: String, default: undefined, maxlength: 64 },
    // The supplier's own price of one unit at that moment (sales value, variance value).
    // Absent on moves from before 2026-12-22.
    unitCostPaise: { type: Number, default: undefined, min: 0 },
    // 'low' / 'out' when this change crossed the reorder level: the app says it once.
    alert: { type: String, enum: ['low', 'out'], default: undefined },
    // The stock take this count belongs to (models/SupplierStockTake.js).
    take: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierStockTake', default: undefined },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// One product's history, newest first (keyset).
SupplierStockMoveSchema.index({ supplierAccount: 1, listing: 1, createdAt: -1, _id: -1 }, { name: 'stock_move_listing' });
// All of a supplier's moves, newest first (keyset).
SupplierStockMoveSchema.index({ supplierAccount: 1, createdAt: -1, _id: -1 }, { name: 'stock_move_owner' });
// A serial's history ("when was this one sold?"). Multikey; only moves that carry serials.
SupplierStockMoveSchema.index(
  { supplierAccount: 1, serials: 1, createdAt: -1 },
  { name: 'stock_move_serial', partialFilterExpression: { serials: { $type: 'string' } } }
);
// One stock take's counts, for its variance report.
SupplierStockMoveSchema.index(
  { supplierAccount: 1, take: 1, createdAt: 1, _id: 1 },
  { name: 'stock_move_take', partialFilterExpression: { take: { $type: 'objectId' } } }
);
// Idempotency: one move per app key per supplier.
SupplierStockMoveSchema.index(
  { supplierAccount: 1, key: 1 },
  { unique: true, name: 'stock_move_key', partialFilterExpression: { key: { $type: 'string' } } }
);

export default mongoose.models.SupplierStockMove || mongoose.model('SupplierStockMove', SupplierStockMoveSchema);
