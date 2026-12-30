import ChatPushDevice from '../models/ChatPushDevice.js';

/** RV Chats phones (models/ChatPushDevice.js). Data access only. */
const chatPushRepository = {
  /** Save a phone for `userId`; the same token moves to whoever registers it last. */
  upsertDevice: (userId, { token, platform, callRing = false }) => ChatPushDevice.findOneAndUpdate(
    { token },
    // `updatedAt` explicitly: a re-register of an unchanged row still counts as "seen".
    { $set: { user: userId, platform, callRing, updatedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean(),

  removeForUser: (userId, token) => ChatPushDevice.deleteOne({ user: userId, token }),
  removeByTokens: (tokens) => ChatPushDevice.deleteMany({ token: { $in: tokens } }),

  /** The phones of these people, bounded (a few per person). */
  findForUsers: (userIds, limit) => ChatPushDevice.find({ user: { $in: userIds } })
    .sort({ updatedAt: -1 }).limit(limit).select('user token pausedUntil callRing').lean(),

  /** Pause (or resume, until = null) chat pop-ups on one of the caller's own phones. */
  setPause: (userId, token, until) => ChatPushDevice.updateOne({ user: userId, token }, { $set: { pausedUntil: until } }),
  findOwn: (userId, token) => ChatPushDevice.findOne({ user: userId, token }).select('pausedUntil').lean(),

  /** Ids of a user's phones beyond the newest `keep`. */
  findOverflowIds: async (userId, keep) => {
    const rows = await ChatPushDevice.find({ user: userId }).sort({ updatedAt: -1 }).limit(keep + 50).select('_id').lean();
    return rows.slice(keep).map((r) => r._id);
  },
  removeByIds: (ids) => ChatPushDevice.deleteMany({ _id: { $in: ids } }),

  /** Is any RV Chats phone registered at all? (Skips the recipient scan when none is.) */
  anyDevice: async () => !!(await ChatPushDevice.exists({})),

  removeNotSeenSince: (before) => ChatPushDevice.deleteMany({ updatedAt: { $lt: before } }),
};

export default chatPushRepository;
