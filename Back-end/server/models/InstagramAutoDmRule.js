import mongoose from 'mongoose';

/**
 * One keyword rule for the Instagram comment auto-DM (config/instagramAutoDm.js).
 *
 * "Comment PRICE on any reel → DM this text + link". Staff create, edit and switch
 * rules off on the staff panel; there is no delete (a rule a lead points at stays).
 *
 * `keywords` is what staff typed; `normalizedKeywords` is the matching form
 * (services/instagram/keywordMatch.js normalizeText), written on every save so the
 * worker never re-normalizes.
 *
 * The collection is tiny (a handful of rules), and the worker reads every active
 * rule per comment, so only one index: active rules oldest first (first match wins).
 */
const InstagramAutoDmRuleSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, required: true },
    keywords: { type: [String], default: [] },
    normalizedKeywords: { type: [String], default: [] },
    matchMode: { type: String, enum: ['exact', 'contains'], default: 'contains' },
    // Instagram media ids. Empty = every post and reel.
    mediaIds: { type: [String], default: [] },
    message: { type: String, required: true },
    link: { type: String, default: '' },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

InstagramAutoDmRuleSchema.index({ active: 1, createdAt: 1 }, { name: 'igrule_active_created' });

export default mongoose.models.InstagramAutoDmRule
  || mongoose.model('InstagramAutoDmRule', InstagramAutoDmRuleSchema);
