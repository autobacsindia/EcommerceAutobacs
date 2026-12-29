import mongoose from 'mongoose';

/**
 * "This customer needs an installer" — one record per order, kept beside the order
 * and never on it: nothing that reads or writes an order (payment, dispatch, status,
 * the customer's own pages) can see it or be blocked by it.
 *
 * Any staff member who can open the order marks it; Operations finds the installer
 * by hand and fills in who it is. Rules: services/orderInstallerService.js.
 *
 * `_id` IS the order's id. That alone makes "one per order" true (two people marking
 * the same order at once cannot make two records) and serves every read by order,
 * so this collection needs no index beyond the built-in one. The Operations list
 * filters on `status` without an index on purpose: the collection only ever holds
 * the few orders someone marked. Add { status: 1, neededAt: -1 } when that list is
 * measured slow, through a migration (prod runs with autoIndex off).
 */
export const INSTALLER_STATUS = Object.freeze({
  NEEDED: 'needed',   // Operations is looking for one
  FOUND: 'found',     // the installer's details are filled in
  DONE: 'done',       // the fitting is finished
  REMOVED: 'removed', // marked by mistake, or no longer needed; kept for its history
});

const HistorySchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  byName: { type: String, default: '' },
  team: { type: String, default: '' },
  action: { type: String, required: true },
  note: { type: String, default: '', maxlength: 1000 },
}, { _id: false });

const OrderInstallerRequestSchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  status: { type: String, enum: Object.values(INSTALLER_STATUS), required: true },

  // Who asked, and what they know (from whoever talked to the customer).
  note: { type: String, default: '', maxlength: 500 },
  neededAt: { type: Date, required: true },
  neededBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  neededByName: { type: String, default: '' },
  neededByTeam: { type: String, default: '' },

  // What Operations found. A snapshot: editing the installer list later never
  // rewrites who was sent to this customer. `installerId` is set when they were
  // picked from that list (models/Installer.js).
  installer: {
    type: new mongoose.Schema({
      installerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Installer', default: null },
      name: { type: String, required: true, maxlength: 120 },
      phone: { type: String, default: '', maxlength: 20 },
      place: { type: String, default: '', maxlength: 200 },
      date: { type: String, default: '' }, // YYYY-MM-DD, the fitting day in India
    }, { _id: false }),
    default: null,
  },
  operationsNote: { type: String, default: '', maxlength: 500 },
  updatedByName: { type: String, default: '' },

  /** Bumped by every change: an edit made from an old copy is refused, never merged. */
  rev: { type: Number, default: 1 },
  history: { type: [HistorySchema], default: [] },
}, { timestamps: true, versionKey: false });

export default mongoose.models.OrderInstallerRequest
  || mongoose.model('OrderInstallerRequest', OrderInstallerRequestSchema);
