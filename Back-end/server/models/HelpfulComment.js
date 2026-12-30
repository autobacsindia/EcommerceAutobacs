import mongoose from 'mongoose';
import { HELPFUL_COMMENT_MAX } from '../config/helpfulFeedback.js';

/**
 * An optional comment left with a "Was this helpful?" vote. Emails and phone numbers are
 * taken out before it is saved (utils/clientErrorScrub.js). Listed newest first by `_id`.
 */
const helpfulCommentSchema = new mongoose.Schema({
  item: { type: String, required: true },
  helpful: { type: Boolean, required: true },
  comment: { type: String, required: true, maxlength: HELPFUL_COMMENT_MAX },
}, { timestamps: { createdAt: true, updatedAt: false } });

export default mongoose.models.HelpfulComment || mongoose.model('HelpfulComment', helpfulCommentSchema);
