import mongoose from 'mongoose';

/**
 * One Indian day of website behaviour, as totals (services/journey/report.js). Kept for
 * good: it holds no visitor, account or order, so it outlives the 90-day visits.
 */
const journeyDaySchema = new mongoose.Schema({
  _id: { type: String }, // '2026-12-31'
  report: { type: mongoose.Schema.Types.Mixed, required: true },
  savedAt: { type: Date, required: true },
}, { collection: 'journeydays', versionKey: false, minimize: false });

export default mongoose.models.JourneyDay || mongoose.model('JourneyDay', journeyDaySchema);
