import mongoose from 'mongoose';

/**
 * Append-only: every change to a company calendar event, with the values before and after.
 * Written in the same transaction as the change. `_id` is `<event id>:<rev>`, so one save
 * can never leave two rows. No expiry.
 */
const { ObjectId, Mixed } = mongoose.Schema.Types;

const CompanyEventChangeSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  event: { type: ObjectId, ref: 'CompanyEvent', required: true },
  rev: { type: Number, required: true },
  title: { type: String, default: '' },
  personal: { type: Boolean, default: undefined }, // nobody but its owner may read it
  // created | edited | date_changed | date_cancelled | ended | cancelled | restored | date_restored
  action: { type: String, required: true },
  by: { type: ObjectId, ref: 'User', required: true },
  byName: { type: String, default: '' },
  changes: {
    type: [new mongoose.Schema({ field: { type: String, required: true }, from: { type: Mixed, default: null }, to: { type: Mixed, default: null } }, { _id: false })],
    default: [],
  },
  note: { type: String, default: '', maxlength: 300 },
  at: { type: Date, required: true },
}, { versionKey: false, collection: 'companyeventchanges' });

CompanyEventChangeSchema.index({ event: 1, rev: -1 }, { name: 'company_change_event_rev' });
CompanyEventChangeSchema.index({ at: -1, _id: -1 }, { name: 'company_change_at' });

const appendOnly = function appendOnly() { throw new Error('CompanyEventChange is append-only'); };
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
  CompanyEventChangeSchema.pre(op, appendOnly);
}

export default mongoose.models.CompanyEventChange || mongoose.model('CompanyEventChange', CompanyEventChangeSchema);
