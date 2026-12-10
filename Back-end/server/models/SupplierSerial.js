import mongoose from 'mongoose';
import { SERIAL_MAX_LEN, SERIAL_STATUSES } from '../config/supplierPortal.js';

/**
 * One serial-numbered unit of a supplier's own stock (Autobacs Partner app):
 * a dash cam, a battery — anything sold with a warranty by serial number.
 *
 * Written ONLY inside a stock move's transaction (repositories/supplierStockRepository.js),
 * so for a serial-tracked product, "in stock" serials at a godown always equal
 * the count there. Supplier-side only; never shown to customers.
 *
 * `serialKey` is the serial in capitals without spaces, unique per supplier: a
 * serial belongs to one product and is never in stock twice.
 */
const SupplierSerialSchema = new mongoose.Schema(
  {
    supplierAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount', required: true },
    listing: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierListing', required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
    serial: { type: String, required: true, trim: true, maxlength: SERIAL_MAX_LEN },
    serialKey: { type: String, required: true, maxlength: SERIAL_MAX_LEN },
    status: { type: String, enum: SERIAL_STATUSES, required: true },
    // Where it is while in stock (null = main godown); where it was last, otherwise.
    godown: { type: mongoose.Schema.Types.ObjectId, default: null },
    receivedAt: { type: Date, default: null },
    soldAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// One serial per supplier (the lookup, and "never in stock twice").
SupplierSerialSchema.index({ supplierAccount: 1, serialKey: 1 }, { unique: true, name: 'supplier_serial_key' });
// A product's serials by status, keyset on _id (the "in stock" list and the count check).
SupplierSerialSchema.index({ supplierAccount: 1, listing: 1, status: 1, _id: 1 }, { name: 'supplier_serial_listing' });

export default mongoose.models.SupplierSerial || mongoose.model('SupplierSerial', SupplierSerialSchema);
