import mongoose from 'mongoose';
import { REPLY_LOG_TTL_SECONDS } from '../config/instagramAutoDm.js';

/**
 * One Instagram comment that matched a keyword rule: the idempotency record AND the
 * row on the staff panel's "DMs sent" log.
 *
 * `commentId` is UNIQUE. The worker claims a comment by inserting this row, so a
 * webhook retry, a duplicate delivery or two workers can never DM the same comment
 * twice (Meta also refuses a second private reply to one comment — belt and braces).
 *
 * status:
 *   sending   claimed; the send is in flight (or a worker died mid-send — never re-sent)
 *   retrying  Instagram said "slow down" / was briefly down; the job will try again
 *   sent      Instagram accepted the DM
 *   failed    not sent — `reason` says why in plain words, `errorCode` is Meta's code
 *   skipped   not sent on purpose (comment older than 7 days)
 *
 * Comments that match no rule are not stored at all.
 */
const InstagramCommentReplySchema = new mongoose.Schema(
  {
    commentId: { type: String, required: true },
    mediaId: { type: String, default: '' },
    commenterId: { type: String, required: true },
    username: { type: String, default: '' },
    text: { type: String, default: '' },
    commentedAt: { type: Date, default: null },
    rule: { type: mongoose.Schema.Types.ObjectId, ref: 'InstagramAutoDmRule', default: null },
    ruleName: { type: String, default: '' },
    keyword: { type: String, default: '' },
    status: { type: String, enum: ['sending', 'retrying', 'sent', 'failed', 'skipped'], required: true },
    reason: { type: String, default: '' },
    errorCode: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    messageId: { type: String, default: '' },
    sentAt: { type: Date, default: null },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    leadError: { type: String, default: '' },
  },
  { timestamps: true },
);

InstagramCommentReplySchema.index({ commentId: 1 }, { unique: true, name: 'igreply_comment_unique' });
// The log, newest first (keyset cursor on createdAt + _id), optionally by status.
InstagramCommentReplySchema.index({ createdAt: -1, _id: -1 }, { name: 'igreply_recent' });
InstagramCommentReplySchema.index({ status: 1, createdAt: -1, _id: -1 }, { name: 'igreply_status_recent' });
// A flat collection (no subdocument arrays), and a send log rather than a business
// record — a plain TTL is safe here.
InstagramCommentReplySchema.index({ createdAt: 1 }, { expireAfterSeconds: REPLY_LOG_TTL_SECONDS, name: 'igreply_ttl' });

export default mongoose.models.InstagramCommentReply
  || mongoose.model('InstagramCommentReply', InstagramCommentReplySchema);
