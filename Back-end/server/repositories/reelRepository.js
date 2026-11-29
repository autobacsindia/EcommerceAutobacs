import mongoose from 'mongoose';
import Reel from '../models/Reel.js';
import ReelLike from '../models/ReelLike.js';
import ReelReport from '../models/ReelReport.js';
import ReelSave from '../models/ReelSave.js';

/**
 * Data access for shoppable reels (models/Reel.js, ReelLike.js, ReelReport.js, ReelSave.js).
 *
 * Every list read is a bounded keyset page (`after` = an `afterClause` from
 * utils/listQuery.js), lean, and projected to what a card needs.
 */

/** What any reel card needs. Never the whole document. */
const CARD_FIELDS = 'creator uploadedBy product media caption status rejectReason approvedAt likeCount reportCount source createdAt moderatedAt';

const isDuplicateKey = (err) => err?.code === 11000;

class ReelRepository {
  async create(doc) {
    const created = await Reel.create(doc);
    return created.toObject();
  }

  async findById(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    return Reel.findById(id).select(CARD_FIELDS).lean();
  }

  async findByPublicId(publicId) {
    return Reel.findOne({ 'media.publicId': publicId }).select(CARD_FIELDS).lean();
  }

  /**
   * One page of reels in `status`, ordered by `sortField` desc then _id desc.
   * `after` is the afterClause for the previous page's last row (or null).
   * Served by reel_feed (approvedAt) / reel_status_queue (createdAt).
   */
  async findPageByStatus({ status, sortField, after = null, limit }) {
    const query = after ? { status, ...after } : { status };
    return Reel.find(query)
      .select(CARD_FIELDS)
      .sort({ [sortField]: -1, _id: -1 })
      .limit(limit)
      .lean();
  }

  /** One page of a creator's own reels, any status, newest first (reel_creator_recent). */
  async findPageByCreator({ creator, after = null, limit }) {
    const query = after ? { creator, ...after } : { creator };
    return Reel.find(query)
      .select(CARD_FIELDS)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();
  }

  /**
   * Move a reel between states ATOMICALLY: the update only matches while the reel is
   * still in one of `from`, so two moderators acting at once cannot both win, and an
   * illegal transition writes nothing. Returns the updated reel, or null.
   */
  async transition(id, from, set, { where = {}, unset = null } = {}) {
    if (!mongoose.isValidObjectId(id)) return null;
    return Reel.findOneAndUpdate(
      { _id: id, status: { $in: from }, ...where },
      { $set: set, ...(unset ? { $unset: unset } : {}) },
      { new: true, projection: CARD_FIELDS },
    ).lean();
  }

  /**
   * Reels still in `status` that were created before `before`, oldest first, bounded.
   * Served by reel_status_queue. Used by the stuck-conversion sweep.
   */
  async findOlderInStatus({ status, before, limit }) {
    return Reel.find({ status, createdAt: { $lt: before } })
      .select('_id createdAt')
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean();
  }

  /** The fields the conversion job needs, nothing else. */
  async findForConversion(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    return Reel.findById(id).select('status source uploadedBy media').lean();
  }

  /**
   * Like, idempotently. The unique (reel, user) row is the truth; the counter moves
   * only when a row is genuinely inserted, so a double tap or retry is one like.
   * @returns {Promise<boolean>} true when this call created the like
   */
  async like(reelId, userId, at = new Date()) {
    let inserted = false;
    try {
      const res = await ReelLike.updateOne(
        { reel: reelId, user: userId },
        { $setOnInsert: { reel: reelId, user: userId, createdAt: at } },
        { upsert: true },
      );
      inserted = res.upsertedCount === 1;
    } catch (err) {
      // Two concurrent upserts can both miss and race on the unique index; the
      // loser lands here. The like exists — this call just did not create it.
      if (!isDuplicateKey(err)) throw err;
    }
    if (inserted) await Reel.updateOne({ _id: reelId }, { $inc: { likeCount: 1 } });
    return inserted;
  }

  /** Unlike, idempotently. @returns {Promise<boolean>} true when a like was removed */
  async unlike(reelId, userId) {
    const res = await ReelLike.deleteOne({ reel: reelId, user: userId });
    if (res.deletedCount !== 1) return false;
    // Guarded so a counter that ever drifted can never go negative.
    await Reel.updateOne({ _id: reelId, likeCount: { $gt: 0 } }, { $inc: { likeCount: -1 } });
    return true;
  }

  async likeCount(reelId) {
    const row = await Reel.findById(reelId).select('likeCount').lean();
    return row?.likeCount ?? 0;
  }

  /** The subset of `reelIds` this user has liked — one indexed read for a whole page. */
  async likedReelIds(userId, reelIds) {
    if (!userId || !reelIds?.length) return new Set();
    const rows = await ReelLike.find({ reel: { $in: reelIds }, user: userId })
      .select('reel')
      .limit(reelIds.length)
      .lean();
    return new Set(rows.map((r) => String(r.reel)));
  }

  /** Report, idempotently (one per person per reel). @returns {Promise<boolean>} created */
  async report(reelId, userId, reason, at = new Date()) {
    let inserted = false;
    try {
      const res = await ReelReport.updateOne(
        { reel: reelId, user: userId },
        { $setOnInsert: { reel: reelId, user: userId, reason, createdAt: at } },
        { upsert: true },
      );
      inserted = res.upsertedCount === 1;
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
    }
    if (inserted) await Reel.updateOne({ _id: reelId }, { $inc: { reportCount: 1 } });
    return inserted;
  }

  /**
   * Save (bookmark), idempotently. The unique (user, reel) row is the truth.
   * @returns {Promise<boolean>} true when this call created the save
   */
  async save(reelId, userId, at = new Date()) {
    try {
      const res = await ReelSave.updateOne(
        { user: userId, reel: reelId },
        { $setOnInsert: { user: userId, reel: reelId, createdAt: at } },
        { upsert: true },
      );
      return res.upsertedCount === 1;
    } catch (err) {
      // Concurrent upserts race on the unique index; the save exists either way.
      if (isDuplicateKey(err)) return false;
      throw err;
    }
  }

  /** Unsave, idempotently. @returns {Promise<boolean>} true when a save was removed */
  async unsave(reelId, userId) {
    const res = await ReelSave.deleteOne({ user: userId, reel: reelId });
    return res.deletedCount === 1;
  }

  /** The subset of `reelIds` this user has saved — one indexed read for a whole page. */
  async savedReelIds(userId, reelIds) {
    if (!userId || !reelIds?.length) return new Set();
    const rows = await ReelSave.find({ user: userId, reel: { $in: reelIds } })
      .select('reel')
      .limit(reelIds.length)
      .lean();
    return new Set(rows.map((r) => String(r.reel)));
  }

  /** One page of a user's saves, newest first (reel_save_user_recent). */
  async findSavePage({ userId, after = null, limit }) {
    const query = after ? { user: userId, ...after } : { user: userId };
    return ReelSave.find(query)
      .select('reel createdAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();
  }

  /** Reels by id (any status), card fields only. Bounded by the ids given. */
  async findByIds(ids) {
    if (!ids?.length) return [];
    return Reel.find({ _id: { $in: ids } }).select(CARD_FIELDS).limit(ids.length).lean();
  }
}

export default new ReelRepository();
