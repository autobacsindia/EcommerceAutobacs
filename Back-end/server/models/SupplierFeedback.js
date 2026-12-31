import mongoose from 'mongoose';
import { CRITERIA_KEYS, PROBLEM_KEYS, COMMENT_MAX, REASON_MAX, feedbackIdFor } from '../utils/supplierFeedback.js';

/**
 * How one supplier did on one past order, as procurement judged it (services/supplierFeedbackService.js).
 *
 *   • One per supplier per order, and that holds with no extra index: `_id` is worked out
 *     from the two ids (feedbackIdFor), so a double tap or a retry hits the _id index that
 *     every collection always has — production runs with autoIndex off.
 *   • A correction moves the version it replaces into `history` (who wrote it, when), and
 *     says why. Nothing is ever deleted.
 *   • `score` is worked out by the server from `scores`; a supplier's overall rating is
 *     always aggregated from these rows and never stored.
 *   • INTERNAL: never in a supplier-portal, partner-app, customer or public response.
 */
const score = { type: Number, min: 1, max: 5, default: null };
const ScoresSchema = new mongoose.Schema(Object.fromEntries(CRITERIA_KEYS.map((k) => [k, score])), { _id: false });

/** What one version of the feedback says, and who wrote it. */
const version = () => ({
  scores: { type: ScoresSchema, required: true },
  score: { type: Number, required: true, min: 1, max: 5 },
  problems: { type: [{ type: String, enum: PROBLEM_KEYS }], default: [] },
  comment: { type: String, default: '', maxlength: COMMENT_MAX },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  byName: { type: String, default: '', maxlength: 120 },
  at: { type: Date, required: true },
  // Why this version replaced the one before; '' on the first.
  reason: { type: String, default: '', maxlength: REASON_MAX },
});

const SupplierFeedbackSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, required: true },
    supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    // Snapshots: the entry still reads correctly if the supplier or the order changes later.
    supplierName: { type: String, required: true, maxlength: 120 },
    orderNumber: { type: String, default: '', maxlength: 40 },
    orderDate: { type: Date, default: null },
    items: { type: [{ itemId: mongoose.Schema.Types.ObjectId, name: String, _id: false }], default: [] },

    ...version(),
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    rev: { type: Number, default: 1 }, // compare-and-set for corrections
    history: { type: [new mongoose.Schema(version(), { _id: false })], default: [] }, // earlier versions, oldest first
  },
  { timestamps: true }
);

SupplierFeedbackSchema.pre('validate', function matchId() {
  if (this.isNew && String(this._id) !== String(feedbackIdFor(this.supplier, this.order))) {
    throw new Error('SupplierFeedback._id must be feedbackIdFor(supplier, order)');
  }
});

// One supplier's feedback, newest first (keyset on createdAt, _id), and its rating.
// Prod: scripts/create-supplier-feedback-indexes.js --apply. Speed only, never correctness.
SupplierFeedbackSchema.index({ supplier: 1, createdAt: -1, _id: -1 }, { name: 'supplier_feedback_supplier' });
// Which suppliers on these orders already have feedback (the "Past orders" list).
SupplierFeedbackSchema.index({ order: 1 }, { name: 'supplier_feedback_order' });

export default mongoose.models.SupplierFeedback || mongoose.model('SupplierFeedback', SupplierFeedbackSchema, 'supplier_feedback');
