import mongoose from 'mongoose';
import { encryptField } from '../utils/fieldEncryption.js';

/**
 * A courier partner we pay (Delhivery, DTDC, a local transporter…) — saved once by
 * procurement or operations, picked when a courier payment is recorded
 * (services/courierPartnerService.js). Kept apart from suppliers on purpose
 * (owner, 2026-12-15): its own list, its own payments, its own "pay together".
 *
 * Same rules as models/Supplier.js:
 *   • The bank account number is encrypted at rest and never selected by default;
 *     `payment.accountLast4` is what lists show.
 *   • A courier payment COPIES these details when it is recorded, so editing the
 *     partner never rewrites what was already paid.
 *   • Changing where the money goes stamps `bankChangedAt`; payments recorded soon
 *     after carry a warning to accounts and the admin.
 *   • Never deleted (payments point here); `active: false` hides it from the picker.
 */
const CourierPartnerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // Lower-cased, single-spaced name: duplicates and prefix search.
    nameKey: { type: String, required: true },
    contactPerson: { type: String, default: '', maxlength: 120 },
    phone: { type: String, default: '', maxlength: 20 },
    email: { type: String, default: '', maxlength: 160 },
    gstin: { type: String, default: '', maxlength: 15 },
    address: { type: String, default: '', maxlength: 500 },
    notes: { type: String, default: '', maxlength: 6000 },

    payment: {
      // 'none': saved before we know how to pay them — a payment can still be
      // recorded (accounts fills the details in), but it cannot be paid together.
      // 'qr': paid by scanning their payment QR (`qr` below) — owner, 2026-12-15.
      method: { type: String, enum: ['bank', 'upi', 'qr', 'none'], required: true },
      upiId: { type: String, default: '', maxlength: 100 },
      accountName: { type: String, default: '', maxlength: 120 },
      accountNumber: { type: String, default: '', select: false, set: encryptField },
      accountLast4: { type: String, default: '', maxlength: 4 },
      ifsc: { type: String, default: '', maxlength: 11 },
      swift: { type: String, default: '', maxlength: 11 },
      bankName: { type: String, default: '', maxlength: 120 },
    },

    // Their payment QR picture (private storage). Each payment recorded for the
    // partner gets its OWN copy, so replacing this never changes a past payment.
    // `sha256` of the picture names the account: payments carrying the same QR may
    // be paid in one transfer (utils/payee.js payKeyOf).
    qr: {
      type: new mongoose.Schema({
        publicId: { type: String, required: true },
        provider: { type: String, required: true },
        url: { type: String, default: '' },
        contentType: { type: String, required: true },
        bytes: { type: Number, required: true },
        name: { type: String, default: '', maxlength: 200 },
        sha256: { type: String, required: true },
        uploadedAt: { type: Date, default: Date.now },
        uploadedByName: { type: String, default: '' },
      }, { _id: false }),
      default: null,
    },

    active: { type: Boolean, default: true },
    bankChangedAt: { type: Date, default: null },
    bankChangedByName: { type: String, default: '' },
    createdByName: { type: String, default: '' },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

CourierPartnerSchema.index({ nameKey: 1 }, { unique: true, name: 'courier_partner_name' });
// The list and the picker: active partners by name (keyset on nameKey).
CourierPartnerSchema.index({ active: 1, nameKey: 1 }, { name: 'courier_partner_active_name' });

export default mongoose.models.CourierPartner || mongoose.model('CourierPartner', CourierPartnerSchema);
