import AppInboxItem, { INBOX_RETENTION_DAYS } from '../models/AppInboxItem.js';

export { INBOX_RETENTION_DAYS };

/** Customer app inbox (models/AppInboxItem.js). Data access only. */
const appInboxRepository = {
  /** Insert once per key; a second call with the same key changes nothing. */
  insertOnce: (key, doc) => AppInboxItem.updateOne({ key }, { $setOnInsert: { key, ...doc } }, { upsert: true }),

  /** One page, newest first, `limit` rows (the caller asks for one extra to know if more exist). */
  findPage: (userId, beforeId, limit) => AppInboxItem.find(beforeId ? { user: userId, _id: { $lt: beforeId } } : { user: userId })
    .sort({ _id: -1 })
    .limit(limit)
    .select('type title body url orderId slug read createdAt')
    .lean(),

  /** Unread rows for the badge, counted no further than `cap`. */
  countUnread: (userId, cap) => AppInboxItem.countDocuments({ user: userId, read: false }, { limit: cap }),

  /** Mark this user's unread rows read (all, or only `ids`). */
  markRead: (userId, ids, at) => AppInboxItem.updateMany(
    ids ? { user: userId, read: false, _id: { $in: ids } } : { user: userId, read: false },
    { $set: { read: true, readAt: at } },
  ),
};

export default appInboxRepository;
