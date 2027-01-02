import mongoose from 'mongoose';

/**
 * What the team recorded on an order's life cycle that the order itself does not hold:
 * the customer call (what they need, fitting or not, the handover date). One record per
 * order, beside it and never on it: nothing here reads or writes money or the status.
 *
 * `_id` IS the order's id, so "one per order" is true without any extra index and every
 * read is by `_id`. Rules: services/lifeCycle/.
 */
const only = (shape) => ({ type: new mongoose.Schema(shape, { _id: false }), default: null });
const signed = {
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  byName: { type: String, default: '' },
};

const HistorySchema = new mongoose.Schema({
  ...signed,
  team: { type: String, default: '' },
  action: { type: String, required: true },
  note: { type: String, default: '', maxlength: 1000 },
}, { _id: false });

const OrderLifeCycleSchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  call: only({
    ...signed,
    needs: { type: String, required: true, maxlength: 500 },
    fitting: { type: Boolean, required: true },
    handoverDate: { type: String, required: true }, // YYYY-MM-DD in India
  }),
  /** A head or an admin let the goods leave before the customer was called, and why. */
  release: only({ ...signed, reason: { type: String, required: true, maxlength: 300 } }),
  /** GTM asked the customer how it went, after the handover. A problem always says what. */
  feedback: only({ ...signed, result: { type: String, enum: ['good', 'problem'], required: true }, note: { type: String, default: '', maxlength: 500 } }),
  /** The last save's own id: the same form sent twice is answered, never saved twice. */
  lastRequest: { type: String, default: '', maxlength: 64 },
  /** Bumped by every change: an edit made from an old copy is refused, never merged. */
  rev: { type: Number, default: 1 },
  history: { type: [HistorySchema], default: [] },
}, { timestamps: true, versionKey: false });

export default mongoose.models.OrderLifeCycle || mongoose.model('OrderLifeCycle', OrderLifeCycleSchema);
