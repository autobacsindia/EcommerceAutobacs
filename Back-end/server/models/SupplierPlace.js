import mongoose from 'mongoose';

/**
 * A town or area Procurement added because the government list does not have it
 * (services/locations/supplierLocations.js). For the team only: customers never read it.
 *
 * `_id` is "<district code>:<the name by sound>", so the same place cannot be saved twice,
 * whoever clicks when. MongoDB keeps `_id` unique by itself: no index has to be created in
 * production for that to hold, and a district's places are one range of it.
 */
const SupplierPlaceSchema = new mongoose.Schema({
  _id: { type: String, required: true, match: /^\d{1,6}:[a-z]{2,40}$/ },
  name: { type: String, required: true, maxlength: 40 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  createdByName: { type: String, default: '', maxlength: 120 },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

export default mongoose.models.SupplierPlace || mongoose.model('SupplierPlace', SupplierPlaceSchema);
