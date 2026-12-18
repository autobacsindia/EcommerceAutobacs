import mongoose from 'mongoose';

/**
 * The GTM daily target (owner 2026-12-17: "at least 50 follow-ups per person per day,
 * configurable"). One document (_id "default"); the admin changes it on the GTM
 * report screen. A change applies from that moment: past days keep the count they
 * had, and are judged against the target as it is now.
 */
export const SALES_TARGET_DEFAULTS = Object.freeze({ dailyFollowUps: 50, dailyNewLeads: 50 });
export const SALES_TARGET_MAX = 500;

const SalesTargetConfigSchema = new mongoose.Schema(
  {
    // One document, _id "default": the primary key is the only index, nothing to build.
    _id: { type: String, default: 'default' },
    dailyFollowUps: { type: Number, default: SALES_TARGET_DEFAULTS.dailyFollowUps, min: 1, max: SALES_TARGET_MAX },
    // New leads each person should take a day (owner 2026-12-18). Same rules as above.
    dailyNewLeads: { type: Number, default: SALES_TARGET_DEFAULTS.dailyNewLeads, min: 1, max: SALES_TARGET_MAX },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true, collection: 'salestargetconfig' },
);

export default mongoose.models.SalesTargetConfig || mongoose.model('SalesTargetConfig', SalesTargetConfigSchema);
