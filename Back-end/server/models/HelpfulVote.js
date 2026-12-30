import mongoose from 'mongoose';

/**
 * One browser's answer to "Was this helpful?" for one FAQ or one chat.
 *
 * `_id` is a hash of the item and the browser's random id, so the index every
 * collection already has is what stops a repeat vote: no extra index to build in
 * production. No name, email, account, IP address or chat text is kept.
 */
const helpfulVoteSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  item: { type: String, required: true },
  helpful: { type: Boolean, required: true },
  /** A comment was left with this vote (one per vote). */
  commented: { type: Boolean, default: undefined },
}, { timestamps: true });

export default mongoose.models.HelpfulVote || mongoose.model('HelpfulVote', helpfulVoteSchema);
