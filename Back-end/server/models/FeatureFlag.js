import mongoose from 'mongoose';
import { FEATURE_APP_KEYS } from '../config/featureFlags.js';

/**
 * One feature switch that someone has CHANGED from its coded default.
 *
 * The list of switches and their defaults is code (config/featureFlags.js); a row
 * here only records the current on/off and who set it. A row whose app/key is no
 * longer in that list is ignored by services/featureFlagService.js.
 *
 * Every change is also written to the audit log (who, when, from, to).
 *
 * Index built by scripts/create-feature-flag-indexes.js — prod runs with autoIndex
 * off, so a deploy never builds it.
 */
const featureFlagSchema = new mongoose.Schema(
  {
    app: { type: String, required: true, enum: FEATURE_APP_KEYS },
    key: { type: String, required: true, maxlength: 64 },
    enabled: { type: Boolean, required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByName: { type: String, default: null, maxlength: 120 },
  },
  { timestamps: true, collection: 'featureflags' },
);

// One row per switch; also serves "all switches of one app".
featureFlagSchema.index({ app: 1, key: 1 }, { unique: true, name: 'app_1_key_1' });

export default mongoose.models.FeatureFlag || mongoose.model('FeatureFlag', featureFlagSchema);
