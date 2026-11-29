import AppPushDevice from '../models/AppPushDevice.js';
import AppPushSend from '../models/AppPushSend.js';

/** Customer app push: devices + send claims (models/AppPushDevice.js, AppPushSend.js). Data access only. */
const appPushRepository = {
  /** Save a phone for `userId`; the same token moves to whoever registers it last. */
  upsertDevice: (userId, { token, platform }) => AppPushDevice.findOneAndUpdate(
    { token },
    // `updatedAt` is set explicitly so a re-register of an unchanged row still
    // counts as "seen" (Mongoose skips timestamps on a no-op $set).
    { $set: { user: userId, platform, updatedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean(),

  removeForUser: (userId, token) => AppPushDevice.deleteOne({ user: userId, token }),
  removeByTokens: (tokens) => AppPushDevice.deleteMany({ token: { $in: tokens } }),

  /** A user's phones, newest first, bounded. */
  findForUser: (userId, limit) => AppPushDevice.find({ user: userId })
    .sort({ updatedAt: -1 }).limit(limit).select('token').lean(),

  /** Ids of a user's phones beyond the newest `keep`. */
  findOverflowIds: async (userId, keep) => {
    // One user's phones: a handful of rows, read whole (bounded) and sliced.
    const rows = await AppPushDevice.find({ user: userId }).sort({ updatedAt: -1 }).limit(keep + 50).select('_id').lean();
    return rows.slice(keep).map((r) => r._id);
  },
  removeByIds: (ids) => AppPushDevice.deleteMany({ _id: { $in: ids } }),

  /** Expo took a message for these phones. `timestamps:false` keeps "last seen" honest. */
  markSent: (tokens) => AppPushDevice.updateMany({ token: { $in: tokens } }, { $set: { lastSentAt: new Date() } }, { timestamps: false }),

  removeNotSeenSince: (before) => AppPushDevice.deleteMany({ updatedAt: { $lt: before } }),

  /**
   * Claim a message key. true = this caller sends it; false = already claimed.
   * The unique index on `key` is what makes two concurrent claims send once.
   */
  claimSend: async (key, userId = null) => {
    try {
      await AppPushSend.create({ key, user: userId });
      return true;
    } catch (err) {
      if (err?.code === 11000) return false;
      throw err;
    }
  },
  releaseSend: (key) => AppPushSend.deleteOne({ key }),
  hasSent: async (key) => !!(await AppPushSend.exists({ key })),
};

export default appPushRepository;
