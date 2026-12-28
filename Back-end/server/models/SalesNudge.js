import mongoose from 'mongoose';

/**
 * One row per sales reminder already sent (services/gtmSales/nudges.js). The _id says
 * which one ("no_sale|<user>|<last sale day>|1"), so inserting it is the claim: a second
 * sweep, replica or restart finds it there and sends nothing. The _id is the only index.
 * A handful of rows a week. "_id: start" holds the day the reminders began.
 */
const SalesNudgeSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  at: { type: Date, required: true },
}, { collection: 'salesnudges', versionKey: false });

export default mongoose.models.SalesNudge || mongoose.model('SalesNudge', SalesNudgeSchema);
