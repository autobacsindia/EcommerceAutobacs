import mongoose from 'mongoose';

/**
 * The GTM daily target (owner 2026-12-17: "at least 50 follow-ups per person per day,
 * configurable"). One document (_id "default"); the admin changes it on the GTM
 * report screen. A change applies from that moment: past days keep the count they
 * had, and are judged against the target as it is now.
 */
export const SALES_TARGET_DEFAULTS = Object.freeze({ dailyFollowUps: 50, dailyNewLeads: 50, monthlyTeamSales: 4_000_000 });
export const SALES_TARGET_MAX = 500;
/** ₹100 crore: only stops a slipped key. */
export const MONTHLY_SALES_TARGET_MAX = 1_000_000_000;

const SalesTargetConfigSchema = new mongoose.Schema(
  {
    // One document, _id "default": the primary key is the only index, nothing to build.
    _id: { type: String, default: 'default' },
    dailyFollowUps: { type: Number, default: SALES_TARGET_DEFAULTS.dailyFollowUps, min: 1, max: SALES_TARGET_MAX },
    // New leads each person should take a day (owner 2026-12-18). Same rules as above.
    dailyNewLeads: { type: Number, default: SALES_TARGET_DEFAULTS.dailyNewLeads, min: 1, max: SALES_TARGET_MAX },
    // Rupees the whole GTM team should sell in a month (owner 2026-12-28: ₹40 lakh together, not each).
    monthlyTeamSales: { type: Number, default: SALES_TARGET_DEFAULTS.monthlyTeamSales, min: 1, max: MONTHLY_SALES_TARGET_MAX },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true, collection: 'salestargetconfig' },
);

export default mongoose.models.SalesTargetConfig || mongoose.model('SalesTargetConfig', SalesTargetConfigSchema);
