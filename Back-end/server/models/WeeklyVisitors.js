import mongoose from 'mongoose';

/**
 * "N people visited in the last 7 days": the REAL figure from Google Analytics (Active
 * users), fetched by services/presence/weeklyVisitors.js. One document with a fixed _id,
 * replaced on every fetch: no index beyond _id is needed.
 */
export const WEEKLY_VISITORS_ID = 'last-7-days';

const weeklyVisitorsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: WEEKLY_VISITORS_ID },
    people: { type: Number, required: true, min: 1 },
    /** Last day the figure covers, in India: YYYY-MM-DD. */
    throughDay: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  },
  { timestamps: true, collection: 'weeklyvisitors' },
);

export default mongoose.models.WeeklyVisitors || mongoose.model('WeeklyVisitors', weeklyVisitorsSchema);
