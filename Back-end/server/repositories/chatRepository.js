import ChatChannel from '../models/ChatChannel.js';
import ChatMessage from '../models/ChatMessage.js';
import ChatReadState from '../models/ChatReadState.js';
import ChatStar from '../models/ChatStar.js';
import ChatStatus from '../models/ChatStatus.js';
import ChatThreadFollow from '../models/ChatThreadFollow.js';
import { reactionStage } from '../utils/reactions.js';
import { escapeRegex } from '../utils/listQuery.js';

/**
 * Team-chat data access (channels, messages, read positions). Access decisions
 * live in services/chatService.js — this layer only reads and writes.
 */
const SENDER_FIELDS = 'name role staff avatar.url';

/** Leaves out what `user` deleted for themselves. Every per-person read uses it. */
const notHidden = (user) => ({ hiddenFor: { $ne: user } });
const LIVE_SPACE = { kind: 'space', archived: false };

const chatRepository = {
  // ── channels ──
  countByKeys: (keys) => ChatChannel.countDocuments({ key: { $in: keys } }),
  upsertByKey: (key, doc) =>
    ChatChannel.updateOne({ key }, { $setOnInsert: doc }, { upsert: true }),
  findChannels: (filter, select) => ChatChannel.find(filter).select(select).lean(),
  findChannelById: (id) => ChatChannel.findById(id).lean(),
  findChannelByKey: (key) => ChatChannel.findOne({ key }).lean(),
  /** Is a live space called this, ignoring case, spaces, dashes and underscores? `key` is the name without them. */
  spaceNameTaken: (key, exceptId = null) => ChatChannel.exists({
    kind: 'space',
    archived: false,
    $or: ['name', 'customName'].map((f) => ({ [f]: { $regex: `^[\\s_-]*${Array.from(key, escapeRegex).join('[\\s_-]*')}[\\s_-]*$`, $options: 'i' } })),
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  }),
  createChannel: async (doc) => (await ChatChannel.create(doc)).toObject(),
  /** Add / remove members of a custom space; returns the updated channel (null if not one). */
  addMembers: (id, userIds) => ChatChannel.findOneAndUpdate(
    { _id: id, kind: 'space', audience: 'members', archived: false },
    { $addToSet: { members: { $each: userIds } }, $pull: { joinRequests: { user: { $in: userIds } } } },
    { new: true },
  ).lean(),
  /**
   * Automatic spaces: apply the admin's changes on top of the team (models/ChatChannel.js).
   * `put` = extra people, `back` = no longer taken out, `drop` = no longer extra or
   * group admin, `out` = taken out. One write, so a retry lands in the same state.
   */
  adjustAutoMembers: (id, { put = [], back = [], drop = [], out = [] }) => ChatChannel.findOneAndUpdate(
    { _id: id, ...LIVE_SPACE, system: true },
    {
      ...(put.length || out.length ? { $addToSet: {
        ...(put.length ? { members: { $each: put } } : {}), ...(out.length ? { removed: { $each: out } } : {}),
      } } : {}),
      ...(back.length || drop.length || put.length ? { $pull: {
        ...(put.length ? { joinRequests: { user: { $in: put } } } : {}),
        ...(back.length ? { removed: { $in: back } } : {}),
        ...(drop.length ? { members: { $in: drop }, groupAdmins: { $in: drop } } : {}),
      } } : {}),
    },
    { new: true },
  ).lean(),
  /** Groups listed for the whole company (whoJoins 'ask' or 'open'), newest talk first. */
  findListedGroups: (limit) => ChatChannel.find({ ...LIVE_SPACE, whoJoins: { $in: ['ask', 'open'] } })
    .sort({ lastMessageAt: -1, _id: 1 }).limit(limit)
    .select('kind key name customName description customDescription audience team teams members removed system whoJoins joinRequests').lean(),
  /** Let someone in: only while the group still lets anyone join, or (`asked`) while their request is still there. */
  joinGroup: (id, userId, { asked = false } = {}) => ChatChannel.findOneAndUpdate(
    { _id: id, ...LIVE_SPACE, removed: { $ne: userId }, ...(asked ? { 'joinRequests.user': userId } : { whoJoins: 'open' }) },
    { $addToSet: { members: userId }, $pull: { joinRequests: { user: userId } } },
    { new: true },
  ).lean(),
  /** Ask to be let in. Null = it no longer takes requests, too many wait, or this person already asked. */
  askToJoin: (id, userId, { at, max }) => ChatChannel.findOneAndUpdate(
    { _id: id, ...LIVE_SPACE, whoJoins: 'ask', removed: { $ne: userId }, 'joinRequests.user': { $ne: userId }, [`joinRequests.${max - 1}`]: { $exists: false } },
    { $push: { joinRequests: { user: userId, at } } },
    { new: true },
  ).lean(),
  dropJoinRequest: (id, userId) => ChatChannel.findOneAndUpdate(
    { _id: id, ...LIVE_SPACE }, { $pull: { joinRequests: { user: userId } } }, { new: true },
  ).lean(),
  /** Delete (archive) a custom group: hidden from everyone, its messages kept as a record. */
  archiveGroup: (id, by) => ChatChannel.findOneAndUpdate(
    { _id: id, kind: 'space', audience: 'members', archived: false, system: { $ne: true } },
    { $set: { archived: true, archivedAt: new Date(), archivedBy: by } },
    { new: true },
  ).lean(),
  removeMember: (id, userId) => ChatChannel.findOneAndUpdate(
    { _id: id, kind: 'space', audience: 'members', archived: false },
    { $pull: { members: userId, groupAdmins: userId, moderators: userId } },
    { new: true },
  ).lean(),
  /**
   * Set who runs a group (and optionally take someone out of it), only if
   * the list is still the one the decision was made on: two admins stepping down
   * at the same moment must not leave the group with nobody. Null = it changed.
   */
  setGroupAdmins: (id, { seen, admins, mustBeMember, leaving }) => ChatChannel.findOneAndUpdate(
    { _id: id, ...LIVE_SPACE, groupAdmins: seen ?? { $exists: false }, ...(mustBeMember ? { members: mustBeMember } : {}) },
    { $set: { groupAdmins: admins }, $pull: { moderators: { $in: admins }, ...(leaving ? { members: leaving } : {}) } },
    { new: true },
  ).lean(),
  /** Make someone in a custom group a moderator of it, or step them down. Null = they are no longer in it. */
  setModerator: (id, userId, on) => ChatChannel.findOneAndUpdate(
    { _id: id, ...LIVE_SPACE, audience: 'members', system: { $ne: true }, ...(on ? { members: userId } : {}) },
    on ? { $addToSet: { moderators: userId } } : { $pull: { moderators: userId } },
    { new: true },
  ).lean(),
  /** Groups that were deleted, newest first (the admin can bring one back). */
  findDeletedGroups: (limit) => ChatChannel.find({ kind: 'space', audience: 'members', archived: true })
    .sort({ archivedAt: -1 }).limit(limit).select('name description members archivedAt archivedBy').populate('archivedBy', 'name').lean(),
  restoreGroup: (id, name) => ChatChannel.findOneAndUpdate(
    { _id: id, kind: 'space', audience: 'members', archived: true },
    { $set: { archived: false, name }, $unset: { archivedAt: 1, archivedBy: 1 } },
    { new: true },
  ).lean(),
  /** Rename / describe a group, or change its settings. A field given as undefined is cleared. */
  updateGroup: (id, fields) => {
    const entries = Object.entries(fields);
    const set = entries.filter(([, v]) => v !== undefined);
    const unset = entries.filter(([, v]) => v === undefined);
    return ChatChannel.findOneAndUpdate({ _id: id, ...LIVE_SPACE }, {
      ...(set.length ? { $set: Object.fromEntries(set) } : {}),
      ...(unset.length ? { $unset: Object.fromEntries(unset.map(([k]) => [k, 1])) } : {}),
    }, { new: true }).lean();
  },
  /** Set (or with null, remove) the group's photo. Returns the channel as it WAS, so the old file can be removed. */
  setGroupPhoto: (id, photo) => ChatChannel.findOneAndUpdate(
    { _id: id, ...LIVE_SPACE },
    photo ? { $set: { photo } } : { $unset: { photo: 1 } },
    { new: false },
  ).lean(),
  /**
   * Atomically take the next message number in a channel. The Home-list
   * preview of the message about to be written rides in the same update, so
   * whichever of two racing sends takes the higher seq also leaves its preview.
   */
  nextSeq: async (channelId, at, lastPreview) => {
    const updated = await ChatChannel.findOneAndUpdate(
      { _id: channelId },
      { $inc: { lastMessageSeq: 1 }, $set: { lastMessageAt: at, ...(lastPreview ? { lastPreview } : {}) } },
      { new: true, projection: { lastMessageSeq: 1 } }
    ).lean();
    return updated?.lastMessageSeq ?? null;
  },
  /**
   * Change the preview only while it still shows `messageId` — an edit or a
   * delete of an older message must not overwrite a newer one's preview.
   * Returns true when the preview changed.
   */
  setPreviewIfLatest: async (channelId, messageId, fields) => {
    const set = Object.fromEntries(Object.entries(fields).map(([k, v]) => [`lastPreview.${k}`, v]));
    const res = await ChatChannel.updateOne({ _id: channelId, 'lastPreview.message': messageId }, { $set: set });
    return res.modifiedCount > 0;
  },
  /** Point the preview at `lastPreview` only while it still shows `ghostId` (see insertMessage). */
  repointPreview: async (channelId, ghostId, lastPreview) => {
    const res = await ChatChannel.updateOne({ _id: channelId, 'lastPreview.message': ghostId }, { $set: { lastPreview } });
    return res.modifiedCount > 0;
  },

  // ── messages ──
  findMessageById: (id) => ChatMessage.findById(id).lean(),
  findMessageWithSender: (id) => ChatMessage.findById(id).populate('sender', SENDER_FIELDS).lean(),
  findByClientId: (channel, sender, clientId) =>
    ChatMessage.findOne({ channel, sender, clientId }).populate('sender', SENDER_FIELDS).lean(),
  /** True when any of these stored files is already in a message here (rides the Files-tab partial index). */
  fileInUse: async (channel, publicIds) => !!(await ChatMessage.exists({
    channel, 'attachments.0': { $exists: true }, 'attachments.publicId': { $in: publicIds },
  })),
  findMessagesAfter: (channel, after, limit, user) =>
    ChatMessage.find({ channel, seq: { $gt: after }, ...notHidden(user) }).sort({ seq: 1 }).limit(limit)
      .populate('sender', SENDER_FIELDS).lean(),
  /** The channel timeline: top-level messages, newest activity first (index chat_timeline). */
  findTimelineBefore: (channel, before, limit, user) =>
    ChatMessage.find({ channel, threadRoot: null, ...notHidden(user), ...(before != null ? { activitySeq: { $lt: before } } : {}) })
      .sort({ activitySeq: -1 }).limit(limit).populate('sender', SENDER_FIELDS).lean(),
  /**
   * A thread's replies, oldest first (index chat_thread_replies).
   * The `$type` is not redundant: the index is partial on it, and the planner
   * only uses a partial index when the query states the filter itself —
   * `{ threadRoot: id }` alone was measured as a full collection scan.
   */
  findThreadReplies: (threadRoot, after, limit, user) =>
    ChatMessage.find({
      threadRoot: { $eq: threadRoot, $type: 'objectId' },
      ...notHidden(user),
      ...(after != null ? { seq: { $gt: after } } : {}),
    })
      .sort({ seq: 1 }).limit(limit).populate('sender', SENDER_FIELDS).lean(),
  findOrderThreadRoot: (channel, threadOrder) =>
    ChatMessage.findOne({ channel, threadOrder }).populate('sender', SENDER_FIELDS).lean(),
  /**
   * Record a reply on its root. The summary and activitySeq move only forward:
   * when two replies race, the newer one's summary wins whichever lands last.
   * Returns the root as it now stands.
   */
  bumpThread: async (rootId, { seq, at, preview, by, mentions }) => {
    const bumped = await ChatMessage.findOneAndUpdate(
      { _id: rootId, activitySeq: { $lt: seq } },
      {
        $set: {
          activitySeq: seq, lastReplyAt: at, lastReplyPreview: preview, lastReplyBy: by, lastReplyMentions: mentions,
        },
        $inc: { replyCount: 1 },
      },
      { new: true },
    ).populate('sender', SENDER_FIELDS).lean();
    if (bumped) return bumped;
    return ChatMessage.findOneAndUpdate({ _id: rootId }, { $inc: { replyCount: 1 } }, { new: true })
      .populate('sender', SENDER_FIELDS).lean();
  },
  createMessage: async (doc) => (await ChatMessage.create(doc)).toObject(),
  /**
   * Search message text across a set of channels, newest first.
   *
   * `channels` is resolved by the service from the caller's access rules and
   * passed in already narrowed — this layer never decides who may see what.
   * Deleted messages are excluded here rather than filtered afterwards: their
   * text is withheld by the API, so a hit the reader cannot be shown is a hit
   * that should never have been counted toward the page.
   */
  searchMessages: (channels, q, { before, limit, user, from = null, since = null, files = false }) =>
    ChatMessage.find({
      channel: { $in: channels },
      deletedAt: null,
      ...notHidden(user),
      $text: { $search: q },
      ...(from ? { sender: from } : {}),
      ...(files ? { 'attachments.0': { $exists: true } } : {}),
      ...(before || since ? { createdAt: { ...(before ? { $lt: before } : {}), ...(since ? { $gte: since } : {}) } } : {}),
    })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('sender', SENDER_FIELDS)
      .lean(),
  /**
   * Newest messages carrying at least one attachment — the channel's Files tab.
   * `includeDeleted` is for admins, who see every message: a file its author
   * deleted is still a file the company received.
   */
  findMessagesWithFiles: (channel, before, limit, { includeDeleted = false, user } = {}) =>
    ChatMessage.find({
      channel,
      ...notHidden(user),
      ...(includeDeleted ? {} : { deletedAt: null }),
      'attachments.0': { $exists: true },
      ...(before ? { createdAt: { $lt: new Date(before) } } : {}),
    })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('sender', SENDER_FIELDS)
      .lean(),
  softDeleteMessage: (id, by, at = new Date()) =>
    ChatMessage.updateOne({ _id: id, deletedAt: null }, { $set: { deletedAt: at, deletedBy: by } }),

  /*
    ── Author edits and deletes ───────────────────────────────────────────────
    Each is ONE conditional write whose filter carries every rule: the author,
    a person's message (not a system post), not already deleted, and sent after
    `notBefore` (the edit window). Checking those in the service and then
    writing would let a request read "inside the window" at 14:59 and land at
    15:01; in the filter, the database is the clock that decides.
  */
  /**
   * Replace the text, keeping the old one in `editHistory`. `fromText` is a
   * compare-and-set: two edits racing from the same version cannot both
   * succeed, so neither silently drops the other from the history.
   * Returns the updated message, or null when no rule allowed the write.
   */
  editOwnMessage: (id, sender, { fromText, toText, notBefore, at = new Date(), keep = 20 }) =>
    ChatMessage.findOneAndUpdate(
      { _id: id, sender, kind: 'user', deletedAt: null, createdAt: { $gte: notBefore }, text: fromText },
      {
        $set: { text: toText, editedAt: at },
        $push: { editHistory: { $each: [{ text: fromText, editedAt: at }], $slice: -keep } },
      },
      { new: true },
    ).populate('sender', SENDER_FIELDS).lean(),
  /**
   * Put `userId`'s `emoji` on a message (`on`) or take it off — one atomic
   * pipeline write, so it is safe to retry (adding twice is one reaction,
   * removing twice is a no-op) and two people reacting at the same moment
   * cannot overwrite each other the way a read-modify-write would.
   *
   * A new emoji is only added while the message has fewer than `max` different
   * ones; the caller tells "capped" from "added" by looking at the result.
   * Deleted messages are left alone. Returns { channel, threadRoot, reactions },
   * or null when the message is gone or deleted.
   */
  setReaction: (id, userId, emoji, on, max) => ChatMessage.findOneAndUpdate(
    { _id: id, deletedAt: null },
    [reactionStage(userId, emoji, on, max)],
    { new: true, updatePipeline: true, projection: { channel: 1, threadRoot: 1, reactions: 1 } },
  ).lean(),
  /**
   * Replace one person's whole choice on a poll in ONE write: take them off
   * every option, then add them to `optionIds`. Atomic per document, so two
   * people voting at once never lose a vote and a retry lands in the same
   * state. Null if the message is gone, deleted, or not a poll.
   */
  setPollVote: (id, userId, optionIds) => ChatMessage.findOneAndUpdate(
    { _id: id, deletedAt: null, 'poll.options.0': { $exists: true } },
    [{
      $set: {
        'poll.options': {
          $map: {
            input: '$poll.options',
            as: 'o',
            in: {
              $mergeObjects: ['$$o', {
                votes: {
                  $concatArrays: [
                    { $filter: { input: { $ifNull: ['$$o.votes', []] }, as: 'v', cond: { $ne: ['$$v', userId] } } },
                    { $cond: [{ $in: ['$$o.id', optionIds] }, [userId], []] },
                  ],
                },
              }],
            },
          },
        },
      },
    }],
    // Mongoose 9 refuses an array (pipeline) update unless this is set.
    { new: true, projection: { channel: 1, threadRoot: 1, poll: 1 }, updatePipeline: true },
  ).lean(),
  /** Soft-delete. Returns the message as it now stands, or null. */
  deleteOwnMessage: (id, sender, { notBefore, at = new Date() }) =>
    ChatMessage.findOneAndUpdate(
      { _id: id, sender, kind: 'user', deletedAt: null, createdAt: { $gte: notBefore } },
      { $set: { deletedAt: at, deletedBy: sender } },
      { new: true },
    ).lean(),
  /** Soft-delete any person's message: for whoever runs the group (the service checks that). */
  deleteAnyMessage: (id, by, { at = new Date() } = {}) =>
    ChatMessage.findOneAndUpdate(
      { _id: id, kind: 'user', deletedAt: null },
      { $set: { deletedAt: at, deletedBy: by } },
      { new: true },
    ).lean(),

  /*
    Quotes are snapshots, so the quoted words live on in every reply that
    quoted them. Scoped by channel — a quote is always from the same channel
    (chatService enforces it), and the channel prefix keeps this on the
    { channel, seq } index instead of scanning every message in chat.
  */
  /** The quoted message was deleted: flag every quote of it. */
  markQuotesDeleted: (channel, messageId) =>
    ChatMessage.updateMany({ channel, 'quote.message': messageId }, { $set: { 'quote.deleted': true } }),
  /** The quoted message was edited: quotes show the corrected words. */
  refreshQuotePreviews: (channel, messageId, preview) =>
    ChatMessage.updateMany({ channel, 'quote.message': messageId }, { $set: { 'quote.preview': preview } }),

  /** A thread's newest reply that is still visible to everyone, or null. */
  findLatestLiveReply: (threadRoot) =>
    ChatMessage.findOne({ threadRoot, deletedAt: null })
      .sort({ seq: -1 })
      .populate('sender', SENDER_FIELDS)
      .lean(),
  /**
   * Rewrite a thread's "last reply" summary in place. Position (activitySeq)
   * and replyCount are left alone: a deleted reply still sits in the thread as
   * "This message was deleted", and the thread should not jump in the timeline
   * because someone corrected a typo.
   */
  setThreadSummary: (rootId, { preview, by, mentions }) =>
    ChatMessage.findOneAndUpdate(
      { _id: rootId },
      { $set: { lastReplyPreview: preview, lastReplyBy: by, lastReplyMentions: mentions } },
      { new: true },
    ).populate('sender', SENDER_FIELDS).lean(),

  /**
   * Store a link preview — only if the message still says what it said when
   * the preview was fetched (an edit in between would make it the wrong card).
   */
  setPreview: (id, text, preview) =>
    ChatMessage.findOneAndUpdate(
      { _id: id, text, deletedAt: null },
      preview ? { $set: { preview } } : { $unset: { preview: 1 } },
      { new: true, projection: { channel: 1, threadRoot: 1, preview: 1 } },
    ).lean(),

  setMeetUrl: (channel, url) =>
    ChatChannel.updateOne({ _id: channel }, url ? { $set: { meetUrl: url } } : { $unset: { meetUrl: 1 } }),

  // ── pins (shared per conversation) ──
  /** Live pinned messages in a channel, newest pin first (index chat_pins). */
  findPins: (channel, limit, user) =>
    ChatMessage.find({ channel, pinnedAt: { $type: 'date' }, deletedAt: null, ...notHidden(user) })
      .sort({ pinnedAt: -1 }).limit(limit).populate('sender', SENDER_FIELDS).lean(),
  countPins: (channel) => ChatMessage.countDocuments({ channel, pinnedAt: { $type: 'date' }, deletedAt: null }),
  /** Pin (only if not already pinned — the first pin's time and author stand). */
  pin: (id, { by, byName, at = new Date() }) =>
    ChatMessage.findOneAndUpdate(
      { _id: id, deletedAt: null, pinnedAt: { $exists: false } },
      { $set: { pinnedAt: at, pinnedBy: by, pinnedByName: byName } },
      { new: true },
    ).lean(),
  unpin: (id) =>
    ChatMessage.findOneAndUpdate(
      { _id: id, pinnedAt: { $exists: true } },
      { $unset: { pinnedAt: 1, pinnedBy: 1, pinnedByName: 1 } },
      { new: true },
    ).lean(),

  // ── status (one row per person; a small collection, one per member of staff) ──
  /** Statuses still in force at `now`. */
  findLiveStatuses: (now = new Date()) =>
    ChatStatus.find({ $or: [{ until: null }, { until: { $gt: now } }] }).select('user text until').lean(),
  setStatus: (user, { text, until }) =>
    ChatStatus.findOneAndUpdate({ user }, { $set: { text, until } }, { upsert: true, new: true }).lean(),
  clearStatus: (user) => ChatStatus.deleteOne({ user }),

  // ── "delete for me" ──
  /** Hide a message from one person (or bring it back). Idempotent both ways. */
  setHidden: (id, user, on) =>
    ChatMessage.updateOne({ _id: id }, on ? { $addToSet: { hiddenFor: user } } : { $pull: { hiddenFor: user } }),
  /** Remember that this person hid the channel's newest message, so the chats list knows to look further back. */
  setHiddenLatest: (user, channel, message) =>
    ChatReadState.updateOne({ user, channel }, { $set: { hiddenLatest: message } }, { upsert: true }),
  /** The newest message in a channel that `user` still sees (index { channel, seq }). */
  findLatestVisible: (channel, user) =>
    ChatMessage.findOne({ channel, ...notHidden(user) }).sort({ seq: -1 }).populate('sender', SENDER_FIELDS).lean(),

  // ── stars (private per person) ──
  /** Star a message. Upsert on the unique { user, message }, so a retry is one star. */
  addStar: (user, message, channel) =>
    ChatStar.updateOne({ user, message }, { $setOnInsert: { channel } }, { upsert: true }),
  removeStar: (user, message) => ChatStar.deleteOne({ user, message }),
  /** Which of `messageIds` has `user` starred? One indexed lookup for a whole page. */
  findStarredAmong: (user, messageIds) =>
    messageIds.length
      ? ChatStar.find({ user, message: { $in: messageIds } }).select('message').lean()
      : Promise.resolve([]),
  /** The Starred list, newest first, keyset on _id. */
  findStars: (user, before, limit) =>
    ChatStar.find({ user, ...(before ? { _id: { $lt: before } } : {}) })
      .sort({ _id: -1 }).limit(limit).select('message channel').lean(),
  /**
   * Messages that address `user` — by name, `team`, or @all — in `channels`,
   * newest first, older than the `before` id. Each $or branch repeats its
   * partial-index condition (models/ChatMessage.js MENTION_INDEXES) so the
   * planner can use those indexes; channel, sender and deletedAt filter the
   * few rows the merge produces. My own messages are left out: an @all I sent
   * is not a mention of me.
   */
  findMentions: (user, team, channels, before, limit) => {
    // Every filter is repeated INSIDE each branch. With the cursor or the
    // channel/sender/deleted filters at the top level beside the $or, the
    // planner dropped the _id bound from each index scan, so page N re-read
    // every row of pages 1..N-1 (measured on 100k messages: page 2 examined
    // 53 keys for 25 rows; distributed, 27 — the same as page 1).
    const rest = {
      ...(before ? { _id: { $lt: before } } : {}),
      channel: { $in: channels },
      sender: { $ne: user },
      deletedAt: null,
      ...notHidden(user),
    };
    const branches = [
      { mentions: user, 'mentions.0': { $exists: true }, ...rest },
      ...(team ? [{ mentionTeams: team, 'mentionTeams.0': { $exists: true }, ...rest }] : []),
      { mentionAll: true, ...rest },
    ];
    return ChatMessage.find({ $or: branches })
      .sort({ _id: -1 }).limit(limit).populate('sender', SENDER_FIELDS).lean();
  },
  findMessagesByIds: (ids) =>
    ChatMessage.find({ _id: { $in: ids } }).populate('sender', SENDER_FIELDS).lean(),

  // ── threads I'm in ──
  /**
   * A reply landed in thread `root`: the replier is in it (and has read up to
   * their own reply), the root's author is in it, and everyone already in it
   * sees the thread move. Upserts on the unique { root, user }, and every
   * field moves only forward ($max), so a retried or out-of-order write is
   * harmless. One round trip.
   */
  recordThreadReply: ({ root, channel, replier, rootAuthor, rootSeq, seq, at }) => {
    const ops = [];
    if (replier) {
      ops.push({ updateOne: {
        filter: { root, user: replier },
        update: { $setOnInsert: { channel }, $max: { readSeq: seq, lastActivityAt: at } },
        upsert: true,
      } });
    }
    if (rootAuthor && String(rootAuthor) !== String(replier)) {
      ops.push({ updateOne: {
        filter: { root, user: rootAuthor },
        // Starts as "read up to my own message": the replies are new to them.
        update: { $setOnInsert: { channel, readSeq: rootSeq }, $max: { lastActivityAt: at } },
        upsert: true,
      } });
    }
    ops.push({ updateMany: { filter: { root }, update: { $max: { lastActivityAt: at } } } });
    return ChatThreadFollow.bulkWrite(ops, { ordered: false });
  },
  /** I opened the thread: everything up to `seq` is read. No row (not in the thread) = nothing to do. */
  markThreadRead: (root, user, seq) =>
    ChatThreadFollow.updateOne({ root, user, readSeq: { $lt: seq } }, { $max: { readSeq: seq } }),
  /** My threads, newest activity first, after the (lastActivityAt, _id) cursor. */
  findThreadFollows: (user, cursor, limit) =>
    ChatThreadFollow.find({
      user,
      // `$lte` beside the $or gives the index scan a starting bound; the $or
      // alone left it reading from the newest row (page 2 examined 50 keys for 25).
      ...(cursor
        ? {
          lastActivityAt: { $lte: cursor.at },
          $or: [{ lastActivityAt: { $lt: cursor.at } }, { lastActivityAt: cursor.at, _id: { $lt: cursor.id } }],
        }
        : {}),
    })
      .sort({ lastActivityAt: -1, _id: -1 }).limit(limit).select('root channel readSeq lastActivityAt').lean(),
  /**
   * Unread replies per thread: replies past each read position that are still
   * visible. Every branch is a range on chat_thread_replies (the $type states
   * that partial index's condition, as findThreadReplies explains).
   * @param {{ root: ObjectId, readSeq: number }[]} rows
   */
  countUnreadReplies: (rows, user) => {
    if (!rows.length) return Promise.resolve([]);
    return ChatMessage.aggregate([
      { $match: { $or: rows.map((r) => ({ threadRoot: { $eq: r.root, $type: 'objectId' }, seq: { $gt: r.readSeq || 0 } })) } },
      { $match: { deletedAt: null, ...notHidden(user) } },
      { $group: { _id: '$threadRoot', n: { $sum: 1 } } },
    ]);
  },

  // ── read positions ──
  findReadStates: (user, channelIds) =>
    ChatReadState.find({ user, channel: { $in: channelIds } }).select('channel lastReadSeq lastReadUpdatesSeq notify mutedUntil hiddenLatest').lean(),
  /** Set one person's notification setting for a channel. Leaves read positions alone. */
  setNotify: (user, channel, notify) =>
    ChatReadState.updateOne({ user, channel }, { $set: { notify }, $unset: { mutedUntil: 1 } }, { upsert: true }),
  /** Mute a channel for one person until a time (null = un-mute). Their `notify` choice is kept for afterwards. */
  setMutedUntil: (user, channel, until) =>
    ChatReadState.updateOne({ user, channel }, until ? { $set: { mutedUntil: until } } : { $unset: { mutedUntil: 1 } }, { upsert: true }),
  /**
   * Who among `users` has quietened `channel` ('mentions' or 'off'). Point
   * lookups on the { user, channel } index — one per person, and the people
   * who can read a channel are a few dozen at most.
   * @returns {Promise<{ user: ObjectId, notify: string }[]>}
   */
  /**
   * How far each of `users` has read `channel` (Chat tab) — for "Seen by".
   * Point lookups on the { user, channel } index, like findQuietened.
   * @returns {Promise<{ user: ObjectId, lastReadSeq: number }[]>}
   */
  /**
   * Read positions of the OTHER people in a batch of direct-message chats (the
   * chats list's ✓✓). One query: each branch is a { user, channel } index range.
   * @param {{ channel: ObjectId, users: ObjectId[] }[]} rows
   * @returns {Promise<{ user: ObjectId, channel: ObjectId, lastReadSeq: number }[]>}
   */
  findReadPositionsMany: (rows) => {
    const branches = rows.filter((r) => r.users.length);
    if (!branches.length) return Promise.resolve([]);
    return ChatReadState.find({ $or: branches.map((r) => ({ user: { $in: r.users }, channel: r.channel })) })
      .select('user channel lastReadSeq').lean();
  },
  findReadPositions: (channel, users) =>
    ChatReadState.find({ user: { $in: users }, channel }).select('user lastReadSeq').lean(),
  findQuietened: async (channel, users, now = new Date()) =>
    (await ChatReadState.find({
      user: { $in: users }, channel, $or: [{ notify: { $in: ['mentions', 'off'] } }, { mutedUntil: { $gt: now } }],
    }).select('user notify mutedUntil').lean())
      // Muted for now = off for now.
      .map((r) => ({ user: r.user, notify: r.mutedUntil > now ? 'off' : r.notify })),
  /**
   * Move a read position forward only (never backwards). `part`: 'chat',
   * 'updates', or 'all' (both — what a client from before the split sends).
   *
   * An update pipeline, because the Order-updates position of an old row is
   * implicit (= lastReadSeq): it is written down from the OLD lastReadSeq first,
   * so moving Chat forward can never silently mark order updates read.
   */
  advanceRead: (user, channel, seq, part = 'all') => {
    const chat = { $ifNull: ['$lastReadSeq', 0] };
    const updates = { $ifNull: ['$lastReadUpdatesSeq', chat] };
    return ChatReadState.updateOne({ user, channel }, [
      {
        $set: {
          lastReadUpdatesSeq: part === 'chat' ? updates : { $max: [updates, seq] },
          lastReadSeq: part === 'updates' ? chat : { $max: [chat, seq] },
        },
      },
    ], { upsert: true, updatePipeline: true });
  },

  /**
   * "Mark as unread": move ONE tab's read position back to `seq` (never
   * forward — a message that is already unread stays where it is). The other
   * tab's position is written down as it stands, exactly as advanceRead does,
   * so an older row with only lastReadSeq does not drag Order updates along.
   */
  moveReadBack: (user, channel, seq, part) => {
    const chat = { $ifNull: ['$lastReadSeq', 0] };
    const updates = { $ifNull: ['$lastReadUpdatesSeq', chat] };
    return ChatReadState.findOneAndUpdate({ user, channel }, [
      {
        $set: {
          lastReadUpdatesSeq: part === 'updates' ? { $min: [updates, seq] } : updates,
          lastReadSeq: part === 'chat' ? { $min: [chat, seq] } : chat,
        },
      },
    ], { upsert: true, new: true, updatePipeline: true }).select('lastReadSeq lastReadUpdatesSeq').lean();
  },

  /**
   * Unread messages that address `user` — by name, their `team`, or @all — per
   * channel. Only asked for channels set to "@mentions only" that have unread,
   * so it walks the same few unread rows as countUnreadByLane.
   * @param {{ channel: ObjectId, chatFrom: number, updatesFrom: number }[]} positions
   * @returns {Promise<{ _id: ObjectId, n: number }[]>}
   */
  countUnreadMentions: (positions, user, team) => {
    if (!positions.length) return Promise.resolve([]);
    const isUpdates = { $or: [{ kind: 'system' }, { lane: 'updates' }] };
    const addressed = [{ mentions: user }, { mentionAll: true }, ...(team ? [{ mentionTeams: team }] : [])];
    // Every branch keeps its own { channel, seq } prefix, so each one is an
    // index range over that channel's unread rows; who is addressed is a filter
    // on those rows (an $and around two $ors would hide the prefix from the planner).
    return ChatMessage.aggregate([
      {
        $match: {
          $or: positions.flatMap((p) => [
            { channel: p.channel, seq: { $gt: p.chatFrom }, kind: { $ne: 'system' }, lane: { $ne: 'updates' }, $or: addressed },
            { channel: p.channel, seq: { $gt: p.updatesFrom }, $and: [isUpdates, { $or: addressed }] },
          ]),
        },
      },
      // Deleted, or deleted by this person for themselves: nothing left to open,
      // so it must not hold a number on the badge. A second $match, as in countUnreadByLane.
      { $match: { deletedAt: null, ...notHidden(user) } },
      { $group: { _id: '$channel', n: { $sum: 1 } } },
    ]);
  },

  /**
   * Unread per tab, for the channels that have any: one aggregate over the
   * { channel, seq } index, touching only messages past each read position.
   * @param {{ channel: ObjectId, chatFrom: number, updatesFrom: number }[]} positions
   * @returns {Promise<{ _id: { channel: ObjectId, updates: boolean }, n: number }[]>}
   */
  countUnreadByLane: (positions, user) => {
    if (!positions.length) return Promise.resolve([]);
    const isUpdates = { $or: [{ kind: 'system' }, { lane: 'updates' }] };
    return ChatMessage.aggregate([
      {
        $match: {
          $or: positions.flatMap((p) => [
            /*
              Only what the Chat tab itself shows as new: a reply sits inside its
              thread (the Threads list counts it). Counting replies put numbers on
              a chat that opened with nothing new in it. Order updates keep their
              replies — that tab shows each order's thread in full.
            */
            { channel: p.channel, seq: { $gt: p.chatFrom }, kind: { $ne: 'system' }, lane: { $ne: 'updates' }, threadRoot: null },
            { channel: p.channel, seq: { $gt: p.updatesFrom }, ...isUpdates },
          ]),
        },
      },
      // A deleted message is gone from both tabs. A second $match, so the first
      // keeps its { channel, seq } index ranges.
      { $match: { deletedAt: null, ...notHidden(user) } },
      {
        $group: {
          _id: { channel: '$channel', updates: { $or: [{ $eq: ['$kind', 'system'] }, { $eq: ['$lane', 'updates'] }] } },
          n: { $sum: 1 },
        },
      },
    ]);
  },
};

export default chatRepository;
