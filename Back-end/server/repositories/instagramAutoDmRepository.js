import InstagramAutoDmRule from '../models/InstagramAutoDmRule.js';
import InstagramCommentReply from '../models/InstagramCommentReply.js';
import { RULES_MAX } from '../config/instagramAutoDm.js';

/**
 * Data access for the Instagram comment auto-DM: keyword rules and the per-comment
 * reply log (which is also the idempotency record — see models/InstagramCommentReply.js).
 */
const RULE_FIELDS = 'name keywords normalizedKeywords matchMode mediaIds message link active createdAt updatedAt';
const LOG_FIELDS = 'commentId mediaId commenterId username text commentedAt rule ruleName keyword status reason errorCode attempts sentAt lead leadError createdAt updatedAt';

const instagramAutoDmRepository = {
  ruleModel: InstagramAutoDmRule,
  replyModel: InstagramCommentReply,

  // ── Rules ──────────────────────────────────────────────────────────────────

  /** Active rules, oldest first: the first match wins. Bounded (a handful exist). */
  activeRules() {
    return InstagramAutoDmRule.find({ active: true }).sort({ createdAt: 1, _id: 1 }).limit(RULES_MAX).select(RULE_FIELDS).lean();
  },

  listRules() {
    return InstagramAutoDmRule.find({}).sort({ createdAt: -1, _id: -1 }).limit(RULES_MAX).select(RULE_FIELDS).lean();
  },

  countRules() {
    return InstagramAutoDmRule.estimatedDocumentCount();
  },

  findRule(id) {
    return InstagramAutoDmRule.findById(id).select(RULE_FIELDS).lean();
  },

  async createRule(doc) {
    const created = await InstagramAutoDmRule.create(doc);
    return created.toObject();
  },

  updateRule(id, set) {
    return InstagramAutoDmRule.findByIdAndUpdate(id, { $set: set }, { returnDocument: 'after', runValidators: true }).select(RULE_FIELDS).lean();
  },

  // ── Reply log / idempotency ────────────────────────────────────────────────

  /**
   * Claim a comment for sending. Atomic:
   *   - first sighting → inserts the row as `sending` (attempts 1) → 'claimed'
   *   - a row parked as `retrying` → moves it back to `sending` → 'claimed'
   *   - anything else (sending / sent / failed / skipped) → 'duplicate'. Never re-sent.
   * @returns {Promise<'claimed'|'duplicate'>}
   */
  async claimComment(row, now = new Date()) {
    try {
      await InstagramCommentReply.create({ ...row, status: 'sending', attempts: 1, createdAt: now, updatedAt: now });
      return 'claimed';
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
    const resumed = await InstagramCommentReply.findOneAndUpdate(
      { commentId: row.commentId, status: 'retrying' },
      { $set: { status: 'sending', updatedAt: now }, $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    ).select('_id').lean();
    return resumed ? 'claimed' : 'duplicate';
  },

  /** Record a skipped comment (no send). A duplicate is ignored. */
  async recordSkipped(row, reason, now = new Date()) {
    try {
      await InstagramCommentReply.create({ ...row, status: 'skipped', reason, createdAt: now, updatedAt: now });
      return true;
    } catch (err) {
      if (err?.code === 11000) return false;
      throw err;
    }
  },

  /** Move a claimed row on (only from `sending`, so two settles cannot fight). */
  settle(commentId, set, now = new Date()) {
    return InstagramCommentReply.updateOne({ commentId, status: 'sending' }, { $set: { ...set, updatedAt: now } });
  },

  findByCommentId(commentId) {
    return InstagramCommentReply.findOne({ commentId }).select(LOG_FIELDS).lean();
  },

  setLead(commentId, { lead = null, leadError = '' }) {
    return InstagramCommentReply.updateOne({ commentId }, { $set: { lead, leadError } });
  },

  /** One keyset page of the log. `q` and `sort` come from utils/listQuery keysetPage. */
  listPage(q, { sort, limit }) {
    return InstagramCommentReply.find(q).sort(sort).limit(limit).select(LOG_FIELDS).lean();
  },

  countByStatus() {
    return InstagramCommentReply.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
  },
};

export default instagramAutoDmRepository;
