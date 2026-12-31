import mongoose from 'mongoose';

/**
 * A calendar notice waiting to go out. One row per thing that changed, so several edits in a
 * few minutes are one message about where it ended up (services/companyCalendar/notices.js).
 *
 *   _id     'event:<id>' | 'replies:<id>' | 'holidays' | 'salary:<YYYY-MM>'
 *   sendAt  when it is due; pushed on while it is being sent, so a crash retries it
 *   was     how it stood when people last heard about it; null = they never did
 *   items   holiday changes or answers, in order
 *   seq     goes up with every change; a row is only removed at the seq that was sent
 *
 * Removed once sent: a handful of rows at any time, so it needs no index of its own.
 */
const CompanyNoticeSchema = new mongoose.Schema({
  _id: { type: String },
  event: { type: mongoose.Schema.Types.ObjectId, default: null },
  sendAt: { type: Date, required: true },
  was: { type: mongoose.Schema.Types.Mixed, default: null },
  items: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  by: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  byName: { type: String, default: '' },
  seq: { type: Number, default: 0 },
  tries: { type: Number, default: 0 },
}, { timestamps: true, collection: 'companynotices', minimize: false });

export default mongoose.models.CompanyNotice || mongoose.model('CompanyNotice', CompanyNoticeSchema);
