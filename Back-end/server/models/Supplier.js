import mongoose from 'mongoose';
import { encryptField } from '../utils/fieldEncryption.js';

/** Where they are, for the team: a copy of the names picked (services/locations/supplierLocations.js). */
const LocationSchema = new mongoose.Schema({
  stateCode: { type: String, required: true, maxlength: 3 },
  state: { type: String, required: true, maxlength: 60 },
  districtCode: { type: String, required: true, maxlength: 6 },
  district: { type: String, required: true, maxlength: 80 },
  place: { type: String, default: '', maxlength: 80 },
}, { _id: false });

/**
 * A supplier procurement buys from — saved once, picked from a list when a
 * supplier payment is raised (services/supplierService.js).
 *
 *   • The bank account number is encrypted at rest (FIELD_ENCRYPTION_KEY) and
 *     never selected by default; `payment.accountLast4` is what lists show.
 *   • A payment request COPIES these details when it is raised, so editing a
 *     supplier never rewrites what was already paid.
 *   • Changing where the money goes (method, UPI, account, IFSC / SWIFT) stamps
 *     `bankChangedAt` / `bankChangedByName`; payments raised soon after carry a
 *     warning to accounts and the admin — the usual shape of supplier fraud.
 *   • Never deleted (payments point here); `active: false` hides it from the picker.
 */
const SupplierSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // Lower-cased, single-spaced name: duplicates and prefix search.
    nameKey: { type: String, required: true },
    contactPerson: { type: String, default: '', maxlength: 120 },
    phone: { type: String, default: '', maxlength: 20 },
    email: { type: String, default: '', maxlength: 160 },
    gstin: { type: String, default: '', maxlength: 15 },
    address: { type: String, default: '', maxlength: 500 },
    // The city their parcels leave from (config/shipsFromCities.js), '' until procurement
    // sets it. The ONLY supplier fact a customer may ever read, as "Partner warehouse, Delhi".
    // An order copies it when procurement confirms (Order.workflow.shipsFrom).
    shipsFromCity: { type: String, default: '', maxlength: 60 },
    // State, district and town. null on suppliers saved before 2027-01 and on those abroad.
    // Never shown to a customer; choosing one also sets shipsFromCity from its district.
    location: { type: LocationSchema, default: null },
    notes: { type: String, default: '', maxlength: 6000 },

    payment: {
      // 'none': saved from a price enquiry before we know how to pay them — a payment
      // raised to them is refused until bank or UPI details are added (payeeFor).
      method: { type: String, enum: ['bank', 'upi', 'none'], required: true },
      upiId: { type: String, default: '', maxlength: 100 },
      accountName: { type: String, default: '', maxlength: 120 },
      accountNumber: { type: String, default: '', select: false, set: encryptField },
      accountLast4: { type: String, default: '', maxlength: 4 },
      ifsc: { type: String, default: '', maxlength: 11 },
      // A foreign bank: SWIFT / BIC instead of an IFSC (exactly one is set).
      swift: { type: String, default: '', maxlength: 11 },
      bankName: { type: String, default: '', maxlength: 120 },
    },

    active: { type: Boolean, default: true },
    // A lock, not a balance: every change to this supplier's credit (models/SupplierLedgerEntry.js)
    // bumps it inside its transaction, so two at once cannot both spend the same credit.
    ledgerSeq: { type: Number, default: 0 },
    bankChangedAt: { type: Date, default: null },
    bankChangedByName: { type: String, default: '' },
    createdByName: { type: String, default: '' },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

SupplierSchema.index({ nameKey: 1 }, { unique: true, name: 'supplier_name' });
// The picker: active suppliers by name (keyset on nameKey).
SupplierSchema.index({ active: 1, nameKey: 1 }, { name: 'supplier_active_name' });

export default mongoose.models.Supplier || mongoose.model('Supplier', SupplierSchema);
