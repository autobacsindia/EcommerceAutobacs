import mongoose from 'mongoose';

/**
 * One saved (bookmarked) reel, by one person. Private to that person — there is no
 * public save count. The unique (user, reel) index IS the idempotency: a double tap
 * or a retried request cannot save twice.
 */
const ReelSaveSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reel: { type: mongoose.Schema.Types.ObjectId, ref: 'Reel', required: true },
  createdAt: { type: Date, required: true, default: Date.now },
}, { versionKey: false });

// Idempotency + "which of these reels has this viewer saved" ({ user, reel: {$in} }).
ReelSaveSchema.index({ user: 1, reel: 1 }, { unique: true, name: 'reel_save_user_reel' });
// The "Saved reels" list: newest save first, keyset-paged.
ReelSaveSchema.index({ user: 1, createdAt: -1, _id: -1 }, { name: 'reel_save_user_recent' });
// Both names are also created in config/db.js ensureCriticalIndexes.

export default mongoose.models.ReelSave || mongoose.model('ReelSave', ReelSaveSchema);
