import mongoose from 'mongoose';
import { EXPENSE_CATEGORIES, EXPENSE_METHODS, MAX_EXPENSE_PAISE } from '../config/supplierPortal.js';

/**
 * One line in a supplier's PRIVATE expenses ledger (Autobacs Partner app).
 *
 * The supplier's own bookkeeping — rent, salaries, transport — never read by
 * procurement, never part of what Autobacs owes or pays (that is PaymentRequest).
 * There is no staff route to this collection.
 *
 * `day` is the IST calendar day as YYYY-MM-DD (what the supplier picked), so a
 * month is a plain string range and sorts correctly. `key` is the app's
 * idempotency key: a retried "save" finds its earlier line and adds nothing.
 */
const SupplierExpenseSchema = new mongoose.Schema(
  {
    supplierAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount', required: true },
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    category: { type: String, enum: EXPENSE_CATEGORIES, required: true },
    amountPaise: { type: Number, required: true, min: 1, max: MAX_EXPENSE_PAISE, validate: Number.isInteger },
    method: { type: String, enum: EXPENSE_METHODS, default: 'cash' },
    paidTo: { type: String, default: '', trim: true, maxlength: 80 },
    note: { type: String, default: '', trim: true, maxlength: 200 },
    key: { type: String, default: undefined, maxlength: 64 },
  },
  { timestamps: true }
);

// The ledger, newest day first (keyset on day, _id); also the month range of the report.
SupplierExpenseSchema.index({ supplierAccount: 1, day: -1, _id: -1 }, { name: 'expense_owner_day' });
// Idempotency: one line per app key per supplier.
SupplierExpenseSchema.index(
  { supplierAccount: 1, key: 1 },
  { unique: true, name: 'expense_key', partialFilterExpression: { key: { $type: 'string' } } }
);

export default mongoose.models.SupplierExpense || mongoose.model('SupplierExpense', SupplierExpenseSchema);
