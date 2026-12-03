import WorkspacePushDevice from '../models/WorkspacePushDevice.js';
import WorkspaceNotification from '../models/WorkspaceNotification.js';
import WorkspacePushPref from '../models/WorkspacePushPref.js';
import StaffTaskInbox from '../models/StaffTaskInbox.js';

/**
 * RV Workspace phones, notification lines and mute settings
 * (models/WorkspacePush*.js, models/WorkspaceNotification.js). Data access
 * only — who gets what lives in services/workspacePush. Every read is scoped
 * to a user and bounded.
 */
const isDup = (e) => (e?.code ?? e?.err?.code) === 11000;

const workspacePushRepository = {
  // ── phones ────────────────────────────────────────────────────────────────
  /** Save a phone for `userId`; the same token moves to whoever registers it last. */
  upsertDevice: (userId, { token, platform }) => WorkspacePushDevice.findOneAndUpdate(
    { token },
    // `updatedAt` explicitly: re-registering an unchanged row still counts as "seen".
    { $set: { user: userId, platform, updatedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean(),
  removeForUser: (userId, token) => WorkspacePushDevice.deleteOne({ user: userId, token }),
  removeByTokens: (tokens) => WorkspacePushDevice.deleteMany({ token: { $in: tokens } }),
  removeByIds: (ids) => WorkspacePushDevice.deleteMany({ _id: { $in: ids } }),
  findForUsers: (userIds, limit) => WorkspacePushDevice.find({ user: { $in: userIds } })
    .sort({ updatedAt: -1 }).limit(limit).select('user token').lean(),
  findOverflowIds: async (userId, keep) => {
    const rows = await WorkspacePushDevice.find({ user: userId }).sort({ updatedAt: -1 }).limit(keep + 50).select('_id').lean();
    return rows.slice(keep).map((r) => r._id);
  },
  removeNotSeenSince: (before) => WorkspacePushDevice.deleteMany({ updatedAt: { $lt: before } }),

  // ── lines ─────────────────────────────────────────────────────────────────
  /**
   * Write lines; one whose { user, key } is already there is skipped (unordered,
   * the rest still land). Returns ONLY the rows that are new — the ones to push.
   */
  insertNew: async (rows) => {
    if (!rows.length) return [];
    try {
      return await WorkspaceNotification.insertMany(rows, { ordered: false });
    } catch (err) {
      const errors = err?.writeErrors ?? (err?.code != null ? [err] : null);
      if (errors && errors.every(isDup)) return err.insertedDocs ?? [];
      throw err;
    }
  },
  markPushed: (ids) => (ids.length ? WorkspaceNotification.updateMany({ _id: { $in: ids } }, { $set: { pushed: true } }) : null),

  /** Newest first, `limit` rows below `before` (an _id) when given. A range on ws_notif_list. */
  page: (user, { unreadOnly, before, limit }) => WorkspaceNotification.find({
    user,
    read: unreadOnly ? false : { $in: [false, true] },
    ...(before ? { _id: { $lt: before } } : {}),
  }).sort({ _id: -1 }).limit(limit).lean(),

  /** Capped unread count (the badge shows "99+"). */
  countUnread: (user, cap) => WorkspaceNotification.countDocuments({ user, read: false }, { limit: cap }),

  setRead: (user, id, read) => WorkspaceNotification.findOneAndUpdate(
    { _id: id, user }, { $set: { read } }, { new: true },
  ).select('key read').lean(),

  /** Every unread line up to and including `upTo`. Returns their keys (for the Inbox mirror). */
  readUpTo: async (user, upTo, max) => {
    const rows = await WorkspaceNotification.find({ user, read: false, _id: { $lte: upTo } })
      .sort({ _id: -1 }).limit(max).select('_id key').lean();
    if (!rows.length) return [];
    await WorkspaceNotification.updateMany({ _id: { $in: rows.map((r) => r._id) }, user }, { $set: { read: true } });
    return rows.map((r) => r.key);
  },

  /** Mirror "read" to the panel's Inbox lines with the same keys (unread → read only). */
  readInboxKeys: (user, keys) => (keys.length
    ? StaffTaskInbox.updateMany({ user, key: { $in: keys }, state: 'unread' }, { $set: { state: 'read' } })
    : null),

  // ── settings ──────────────────────────────────────────────────────────────
  prefFor: (user) => WorkspacePushPref.findOne({ user }).select('muted').lean(),
  prefsFor: (users) => WorkspacePushPref.find({ user: { $in: users }, 'muted.0': { $exists: true } }).select('user muted').lean(),
  setMuted: (user, muted) => WorkspacePushPref.findOneAndUpdate(
    { user }, { $set: { muted } }, { upsert: true, new: true, setDefaultsOnInsert: true },
  ).select('muted').lean(),
};

export default workspacePushRepository;
