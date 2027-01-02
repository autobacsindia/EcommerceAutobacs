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

// ── The installer journey (owner, 2026-12-30): services/installerJourney/ ─────
// Each team's own track, all optional: absent = not done yet. Written only as a
// whole and only through the `rev` guard, so two teams never overwrite each other.
const only = (shape) => ({ type: new mongoose.Schema(shape, { _id: false }), default: null });
const signed = {
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  byName: { type: String, default: '' },
  note: { type: String, default: '', maxlength: 500 },
};
const day = { type: String, required: true }; // YYYY-MM-DD in India
const PhotoSchema = new mongoose.Schema({
  publicId: { type: String, required: true }, provider: String, url: String, contentType: String, name: String,
});
/** One look at the product. `answers` holds 'ok' or 'problem' for every line of the checklist. */
const check = {
  ...signed,
  answers: { type: Map, of: String, default: undefined },
  skipped: { type: Boolean, default: false }, // nobody could look; `note` says why
  late: { type: Boolean, default: false },    // written down after the goods had already left
  photos: { type: [PhotoSchema], default: [] },
};
const problem = {
  ...signed,
  source: { type: String, enum: ['before', 'after', 'later'], required: true },
  points: { type: String, enum: ['before_dispatch', 'in_transit', 'after_receipt', 'unknown'], required: true },
  photos: { type: [PhotoSchema], default: [] },
  closed: only({ ...signed, how: { type: String, enum: ['replaced', 'fine'], required: true } }),
};
const product = {
  before: only(check),
  /** Life cycle: a head or an admin let the goods go to the garage without the usual steps, and why. */
  release: only(signed),
  arrived: only({ ...signed, date: day }), after: only(check), problem: only(problem),
};
const JourneySchema = new mongoose.Schema({
  customer: only({ ...signed, date: day }),       // GTM: the day the customer can come
  ask: only(signed),                              // Operations asked GTM for another day, and why
  agreed: only({ ...signed, date: day }),         // Operations: the installer agreed to that day
  ...product,
  fitted: only({ ...signed, date: day }),
  handover: only({ ...signed, date: day }),
  /** Earlier rounds, kept with their photos: a replaced product or a changed workshop starts a new one. */
  rounds: { type: [new mongoose.Schema({ why: String, at: Date, installerName: String, ...product }, { _id: false })], default: [] },
  /** The last save's own id: the same form sent twice is answered, never saved twice. */
  lastRequest: { type: String, default: '', maxlength: 64 },
}, { _id: false });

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
      workshop: { type: String, default: '', maxlength: 120 },
      address: { type: String, default: '', maxlength: 300 },
      place: { type: String, default: '', maxlength: 200 }, // where the customer brings the vehicle
      date: { type: String, default: '' }, // YYYY-MM-DD, the fitting day in India
    }, { _id: false }),
    default: null,
  },
  operationsNote: { type: String, default: '', maxlength: 500 },
  updatedByName: { type: String, default: '' },
  /**
   * The order is in the life cycle (services/lifeCycle/): the product is checked when it
   * reaches us, and goes to the garage only once that check and the garage are confirmed.
   * Set when the order is marked and kept: a record never changes rules half way.
   */
  lifeCycle: { type: Boolean, default: false },
  journey: { type: JourneySchema, default: null },
  /** The customer's date email (services/installerJourney/customerMessage.js): what they were last told, and the sender's claim. */
  customerMessage: only({ hash: { type: String, default: '' }, at: Date, claimHash: { type: String, default: '' }, claimedAt: Date }),

  /** Bumped by every change: an edit made from an old copy is refused, never merged. */
  rev: { type: Number, default: 1 },
  history: { type: [HistorySchema], default: [] },
}, { timestamps: true, versionKey: false });

export default mongoose.models.OrderInstallerRequest
  || mongoose.model('OrderInstallerRequest', OrderInstallerRequestSchema);
