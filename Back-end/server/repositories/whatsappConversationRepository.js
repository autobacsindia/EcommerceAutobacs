import mongoose from 'mongoose';
import WhatsAppConversation from '../models/WhatsAppConversation.js';
import { chatChanged } from '../services/rexa/liveChats.js';
import { cutText } from '../utils/cutText.js';
import { CONVERSATION_TTL_DAYS, MAX_STORED_MESSAGES, REPLY_LEASE_MS } from '../config/whatsappAssistant.js';

/**
 * Data access for customer chats: WhatsApp (models/WhatsAppConversation.js, the default
 * export) and Instagram (createConversationRepository with its own collection). Every
 * write is one atomic update keyed by the chat id (WhatsApp: the phone number), so a
 * webhook retry, two workers or a burst of messages cannot double-count or double-reply.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const expiryFrom = (at) => new Date(at.getTime() + CONVERSATION_TTL_DAYS * DAY_MS);
const MAX_INBOUND_IDS = 200;
const MAX_OUTBOUND_KEYS = 200;
const MAX_RESOLUTION_LOG = 50;
const pushResolution = (entry) => ({ resolutionLog: { $each: [entry], $slice: -MAX_RESOLUTION_LOG } });
const pushMessage = (message) => ({ $each: [message], $slice: -MAX_STORED_MESSAGES });

const LIST_FIELDS = {
  contactName: 1, paused: 1, needsHuman: 1, handoff: 1, hiddenAt: 1, resolution: 1, lastInboundAt: 1, lastMessageAt: 1, owner: 1, ownerName: 1, waplifyOwnerId: 1, waplifyOwnerName: 1,
  // The last message only — the list shows a one-line preview.
  messages: { $slice: -1 },
};

const ownerSet = (user, at, agentId) => ({
  owner: user._id,
  ownerName: String(user.name || '').slice(0, 100),
  ownerAssignedAt: at,
  ownerSyncedAt: at,
  ...(agentId ? { waplifyOwnerId: String(agentId), waplifyOwnerName: String(user.name || '').slice(0, 100) } : {}),
});

const escapeRegex = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The panel's search box. `{ phone }` is an exact number (the _id: one index lookup).
 * `{ text }` matches part of the customer's name, or part of the number when it holds
 * 3+ digits. Bounded by the list's own limit and cursor.
 */
function searchFilter(search, searchFields) {
  if (!search) return {};
  if (search.phone) return { _id: search.phone };
  const text = String(search.text || '').trim().slice(0, 50);
  if (!text) return {};
  const or = searchFields.map((f) => ({ [f]: { $regex: escapeRegex(text), $options: 'i' } }));
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 3) or.push({ _id: { $regex: escapeRegex(digits) } });
  return { $or: or };
}

/**
 * Customer messages that are shown but never answered: a reaction (👍), and a STOP /
 * START that turned WhatsApp messages off or back on (shown since 2026-12-17, so staff
 * see why the reply box is blocked), or an Instagram story that tags us. Stored as
 * `skipped`: no reply job, no "waiting".
 */
export const NO_ANSWER_TYPES = new Set(['reaction', 'opt_out', 'opt_in', 'story_mention']);

/*
  "Customer is waiting" not yet told for the newest customer message: never told, or
  told before that message and longer than `throttleMs` ago (a chatty customer is
  one alert per half hour, not one per message).
*/
const waitingUnalerted = (now, throttleMs) => ({
  $or: [
    { needsHumanAlertedAt: null },
    { needsHumanAlertedAt: { $lt: new Date(now.getTime() - throttleMs) }, $expr: { $lt: ['$needsHumanAlertedAt', '$lastInboundAt'] } },
  ],
});

const buildRepository = (Conversation, { listFields, searchFields }) => ({
  model: Conversation,

  /**
   * Store one inbound message, ONCE. A second call with the same Waplify message id
   * (a webhook retry) changes nothing.
   * @returns {Promise<'new'|'duplicate'>}
   */
  async recordInbound(phone, { waId, text, type = 'text', name = '', at = new Date(), media = null, awaitTeam = false }) {
    const message = {
      // A reaction (👍 on one of our messages) is shown, never answered: stored as
      // `skipped`, so no reply job and no "waiting for a reply" clock picks it up.
      dir: 'in', by: 'customer', text: cutText(text, 4096), type, waId, state: NO_ANSWER_TYPES.has(type) ? 'skipped' : 'pending', at,
      ...(media?.url ? { media: { url: String(media.url).slice(0, 2000), ...(media.mime ? { mime: String(media.mime).slice(0, 100) } : {}), ...(media.filename ? { filename: String(media.filename).slice(0, 200) } : {}) } } : {}),
    };
    const filter = { _id: phone, inboundIds: { $ne: waId } };
    const update = {
      $push: { messages: pushMessage(message), inboundIds: { $each: [waId], $slice: -MAX_INBOUND_IDS } },
      $set: {
        lastInboundAt: at, lastMessageAt: at, expiresAt: expiryFrom(at),
        // The customer wrote again: a hidden or resolved chat comes back to the list.
        hiddenAt: null, resolution: null,
        // No AI answers this chat: it now waits for someone from the team ("Waiting for
        // a reply" tab + badge) until a staff or Waplify-inbox reply clears it. Not for a
        // reaction (👍), which needs no answer.
        ...(awaitTeam && !NO_ANSWER_TYPES.has(type) ? { needsHuman: true } : {}),
        ...(name ? { contactName: String(name).slice(0, 100) } : {}),
      },
    };
    try {
      const res = await Conversation.updateOne(filter, update, { upsert: true });
      return res.matchedCount || res.upsertedCount ? 'new' : 'duplicate';
    } catch (err) {
      if (err?.code !== 11000) throw err;
      // The insert lost on the primary key. Either the chat already holds this id
      // (a real duplicate), or a DIFFERENT first message created the chat at the same
      // moment — then this one must still be stored. The chat exists now, so a plain
      // update settles which: it matches only if this id is not there yet.
      const retry = await Conversation.updateOne(filter, update);
      return retry.matchedCount ? 'new' : 'duplicate';
    }
  },

  /** The list-row fields only (last message, no history), or null. */
  summaryOf: (phone) => Conversation.findById(phone).select(listFields).lean(),

  /** The whole chat (lean), or null. */
  get: (phone) => Conversation.findById(phone).lean(),

  /**
   * Take the "I am replying to this number" lease. Null when another job holds it
   * (or the chat does not exist). The lease expires by itself, so a crashed worker
   * cannot silence a customer for good.
   */
  acquireLease: (phone, now = new Date()) => Conversation.findOneAndUpdate(
    { _id: phone, $or: [{ replyLockUntil: null }, { replyLockUntil: { $lte: now } }] },
    { $set: { replyLockUntil: new Date(now.getTime() + REPLY_LEASE_MS) } },
    { new: true },
  ).lean(),

  releaseLease: (phone) => Conversation.updateOne({ _id: phone }, { $set: { replyLockUntil: null } }),

  /** Move inbound messages (by Waplify id) to a new state. */
  markInbound: (phone, waIds, state, note) => (waIds.length
    ? Conversation.updateOne(
      { _id: phone },
      {
        $set: {
          'messages.$[m].state': state,
          ...(note ? { 'messages.$[m].note': String(note).slice(0, 300) } : {}),
        },
      },
      { arrayFilters: [{ 'm.dir': 'in', 'm.waId': { $in: waIds } }] },
    )
    : Promise.resolve(null)),

  /**
   * The last gate before an automatic reply goes out, in ONE atomic write: the chat is
   * not paused and no team message arrived at or after `since` (the first unanswered
   * customer message). Only then are the messages marked answered — before the send,
   * so a retry can lose a reply but never send it twice.
   * @returns {Promise<boolean>} false: a person got there first, send nothing.
   */
  async commitAiReply(phone, waIds, since) {
    if (!waIds.length) return false;
    const res = await Conversation.updateOne(
      {
        _id: phone,
        paused: { $ne: true },
        messages: { $not: { $elemMatch: { dir: 'out', by: 'staff', state: { $ne: 'failed' }, at: { $gte: since } } } },
      },
      { $set: { 'messages.$[m].state': 'answered' } },
      { arrayFilters: [{ 'm.dir': 'in', 'm.waId': { $in: waIds }, 'm.state': 'pending' }] },
    );
    return res.modifiedCount === 1;
  },

  /**
   * The gate for the small-talk note on a chat the AI handed to the team
   * (services/rexa/smallTalk.js), in ONE atomic write: still paused by THAT hand-over
   * (`handoffAt`), no team message since it, and no note in the last `gapMs`. Marks the
   * messages answered before the send, like commitAiReply.
   * @returns {Promise<boolean>}
   */
  async commitWaitingNote(phone, waIds, { handoffAt, gapMs, note }, now = new Date()) {
    if (!waIds.length || !handoffAt) return false;
    const res = await Conversation.updateOne(
      {
        _id: phone,
        paused: true,
        'handoff.at': handoffAt,
        messages: { $not: { $elemMatch: { dir: 'out', $or: [
          { by: 'staff', state: { $ne: 'failed' }, at: { $gte: handoffAt } },
          { note, at: { $gte: new Date(now.getTime() - gapMs) } },
        ] } } },
      },
      { $set: { 'messages.$[m].state': 'answered' } },
      { arrayFilters: [{ 'm.dir': 'in', 'm.waId': { $in: waIds }, 'm.state': 'pending' }] },
    );
    return res.modifiedCount === 1;
  },

  /** The chat was closed in Waplify. Only moves forward, so a late retry is harmless. */
  noteClosed: (phone, at) => Conversation.updateOne({ _id: phone }, { $max: { closedAt: at } }),

  /** Append what we sent, drafted or blocked. */
  appendOutbound(phone, { by = 'assistant', text, state, waId, note, tools }, at = new Date()) {
    const message = {
      dir: 'out', by, text: cutText(text, 4096), type: 'text', state, at,
      ...(waId ? { waId: String(waId).slice(0, 200) } : {}),
      ...(note ? { note: String(note).slice(0, 300) } : {}),
      ...(tools?.length ? { tools: tools.slice(0, 10) } : {}),
    };
    return Conversation.updateOne(
      { _id: phone },
      { $push: { messages: pushMessage(message) }, $set: { lastMessageAt: at, expiresAt: expiryFrom(at) } },
    );
  },

  /**
   * Claim one staff send, ONCE per panel key: the message is stored as `sending`
   * and the chat is taken over by a person (the assistant goes quiet; "needs a
   * person" clears — someone is answering). Only an existing chat.
   * @returns {Promise<'new'|'duplicate'>}
   */
  async claimStaffSend(phone, key, { text, template, staff, staffName, pause = true, type = 'text' }, at = new Date()) {
    const message = {
      dir: 'out', by: 'staff', text: cutText(text, 4096), type, state: 'sending', at, key,
      ...(template ? { template: String(template).slice(0, 200) } : {}),
      ...(staff ? { staff } : {}),
      ...(staffName ? { staffName: String(staffName).slice(0, 100) } : {}),
    };
    const res = await Conversation.updateOne(
      { _id: phone, outboundKeys: { $ne: key } },
      {
        $push: { messages: pushMessage(message), outboundKeys: { $each: [key], $slice: -MAX_OUTBOUND_KEYS } },
        $set: { lastMessageAt: at, expiresAt: expiryFrom(at), needsHuman: false },
      },
    );
    if (!res.matchedCount) return 'duplicate';
    // AI_REPLY_STYLE=salesman: no pause — the AI stays quiet while this reply is recent
    // (the staff message itself is the signal) and picks the chat up once the person
    // has been quiet AI_HUMAN_ACTIVE_MINUTES.
    if (!pause) return 'new';
    // The assistant must not talk over a person. Keep an earlier hand-over's reason.
    await Conversation.updateOne(
      { _id: phone, paused: { $ne: true } },
      { $set: { paused: true, handoff: { reason: 'staff', summary: `${staffName || 'Staff'} replied from the panel`, at, ...(staff ? { by: staff } : {}) } } },
    );
    return 'new';
  },

  // ── the one automatic welcome reply (services/rexa/firstReplyService.js) ──

  /**
   * Book the welcome reply for this chat: true for exactly ONE caller per chat, ever
   * (the chat's 90-day life). Only a chat nobody has written to yet: no staff, assistant
   * or system message already in it.
   */
  async scheduleFirstReply(phone, dueAt, now = new Date()) {
    const res = await Conversation.updateOne(
      { _id: phone, 'firstReply.state': { $exists: false }, 'messages.dir': { $ne: 'out' } },
      { $set: { firstReply: { state: 'scheduled', dueAt, at: now } } },
    );
    return res.modifiedCount === 1;
  },

  /**
   * Take the scheduled welcome reply to write it. A claim older than `staleMs` (the
   * worker died while writing) can be taken again — nothing was sent from `claimed`.
   * @returns the chat (lean) or null when it is not this caller's to write.
   */
  claimFirstReply: (phone, now = new Date(), staleMs = REPLY_LEASE_MS) => Conversation.findOneAndUpdate(
    {
      _id: phone,
      $or: [
        { 'firstReply.state': 'scheduled' },
        { 'firstReply.state': 'claimed', 'firstReply.claimedAt': { $lte: new Date(now.getTime() - staleMs) } },
      ],
    },
    { $set: { 'firstReply.state': 'claimed', 'firstReply.claimedAt': now } },
    { new: true },
  ).lean(),

  /**
   * The last gate before the provider call, in ONE atomic write: still ours, no person
   * has paused the chat, and no team message is in it. Marked `sending` BEFORE the
   * send, so a crash or retry can lose the welcome but never send it twice.
   * @returns {Promise<boolean>}
   */
  async commitFirstReply(phone, now = new Date()) {
    const res = await Conversation.updateOne(
      {
        _id: phone,
        'firstReply.state': 'claimed',
        paused: { $ne: true },
        messages: { $not: { $elemMatch: { dir: 'out', by: 'staff', state: { $ne: 'failed' } } } },
      },
      { $set: { 'firstReply.state': 'sending', 'firstReply.at': now } },
    );
    return res.modifiedCount === 1;
  },

  /** Move the welcome reply on from `from` (one state or a list) to `state`. */
  async settleFirstReply(phone, from, state, note = '', now = new Date()) {
    const res = await Conversation.updateOne(
      { _id: phone, 'firstReply.state': { $in: [].concat(from) } },
      { $set: { 'firstReply.state': state, 'firstReply.at': now, ...(note ? { 'firstReply.note': String(note).slice(0, 300) } : {}) } },
    );
    return res.modifiedCount === 1;
  },

  /** Record how a claimed staff send ended: sent (with the wamid), shadow or failed. */
  settleStaffSend: (phone, key, { state, waId, note, media, unconfirmed = false }) => Conversation.updateOne(
    { _id: phone },
    {
      $set: {
        'messages.$[m].state': state,
        // Waplify timed out: it may still have gone out (confirmUnconfirmedStaffSend).
        ...(unconfirmed ? { 'messages.$[m].unconfirmed': true } : {}),
        ...(media ? { 'messages.$[m].media': media } : {}),
        ...(waId ? { 'messages.$[m].waId': String(waId).slice(0, 200) } : {}),
        ...(note ? { 'messages.$[m].note': String(note).slice(0, 300) } : {}),
        // The reply did not go out: the customer is still waiting for the team.
        ...(state === 'failed' ? { needsHuman: true } : {}),
      },
    },
    { arrayFilters: [{ 'm.by': 'staff', 'm.key': key }] },
  ),

  /**
   * Waplify echoed a message (`message.sent`) whose id is not on the chat, and a panel
   * reply on this chat timed out shortly before it: that echo IS the reply, which went
   * out after all. Mark the OLDEST such reply sent with the id, so it is neither shown
   * as "Not delivered" nor doubled by a "[Sent from the Waplify inbox]" bubble.
   *
   * Only a reply claimed within `windowMs` before the echo (and not after it, give or
   * take a minute of clock skew) counts. Compare-and-set on `unconfirmed`: two echoes
   * racing can never both take the same reply.
   * @returns {Promise<boolean>} true when a reply was confirmed.
   */
  async confirmUnconfirmedStaffSend(phone, waId, sentAt, windowMs) {
    const id = String(waId).slice(0, 200);
    const from = new Date(sentAt.getTime() - windowMs);
    const to = new Date(sentAt.getTime() + 60 * 1000);
    const c = await Conversation.findOne({ _id: phone }, { messages: 1 }).lean();
    const candidates = (c?.messages || [])
      .filter((m) => m.by === 'staff' && m.unconfirmed && m.state === 'failed' && !m.waId
        && new Date(m.at) >= from && new Date(m.at) <= to)
      .sort((a, b) => new Date(a.at) - new Date(b.at));
    for (const m of candidates) {
      const res = await Conversation.updateOne(
        { _id: phone, messages: { $elemMatch: { _id: m._id, unconfirmed: true } }, 'messages.waId': { $ne: id } },
        {
          $set: { 'messages.$[m].state': 'sent', 'messages.$[m].waId': id, needsHuman: false },
          $unset: { 'messages.$[m].unconfirmed': '', 'messages.$[m].note': '' },
        },
        { arrayFilters: [{ 'm._id': m._id, 'm.unconfirmed': true }] },
      );
      if (res.modifiedCount === 1) return true;
    }
    return false;
  },

  /** Replace one message's media ref (our own copy of a customer's photo). */
  setMessageMedia: (phone, messageId, media) => Conversation.updateOne(
    { _id: phone },
    { $set: { 'messages.$[m].media': media } },
    { arrayFilters: [{ 'm._id': new mongoose.Types.ObjectId(String(messageId)) }] },
  ),

  /** The stored staff message for a panel key, or null. */
  async findStaffSend(phone, key) {
    const c = await Conversation.findOne({ _id: phone }, { messages: { $elemMatch: { by: 'staff', key } } }).lean();
    return c?.messages?.[0] || null;
  },

  /**
   * Take the "refresh this number's sales lead" turn: true for exactly one caller per
   * `everyMs` (an atomic compare-and-set on leadSyncedAt), so a burst of messages or a
   * webhook retry touches the lead once.
   */
  async claimLeadSync(phone, everyMs, now = new Date()) {
    const res = await Conversation.updateOne(
      { _id: phone, $or: [{ leadSyncedAt: null }, { leadSyncedAt: { $lte: new Date(now.getTime() - everyMs) } }] },
      { $set: { leadSyncedAt: now } },
    );
    return res.modifiedCount === 1;
  },

  /** The refresh failed: give the turn back so the next message tries again. */
  releaseLeadSync: (phone) => Conversation.updateOne({ _id: phone }, { $set: { leadSyncedAt: null } }),

  setLead: (phone, leadId) => Conversation.updateOne({ _id: phone }, { $set: { lead: leadId } }),

  /**
   * Give an UNOWNED chat to `user` (free in the panel AND in Waplify). Compare-and-set:
   * of two simultaneous assignments exactly one wins. `agentId` = the Waplify agent it
   * was mirrored to, when known. @returns true when this call set it.
   */
  async setOwnerIfNone(phone, user, at = new Date(), agentId = null) {
    const res = await Conversation.updateOne(
      { _id: phone, owner: null, waplifyOwnerId: { $in: [null, ''] } },
      { $set: ownerSet(user, at, agentId) },
    );
    return res.modifiedCount === 1;
  },

  /** Move a chat to `user` (the GTM head or the admin decided; already done in Waplify). */
  setOwner: (phone, user, at = new Date(), agentId = null) => Conversation.findOneAndUpdate(
    { _id: phone },
    { $set: ownerSet(user, at, agentId) },
    { new: true },
  ).lean(),

  /**
   * Apply an assignment Waplify reported (webhook or GET /assignment). `user` is the
   * matching panel login or null (unassigned, or an agent with no panel login). Ignored
   * when the chat already holds a newer assignment, so a late or retried event cannot
   * undo a later move. @returns 'applied' | 'stale' | 'none' (no such chat)
   */
  async applyWaplifyOwner(phone, { user = null, agentId = null, agentName = '', at }) {
    const res = await Conversation.updateOne(
      { _id: phone, $or: [{ ownerSyncedAt: null }, { ownerSyncedAt: { $lte: at } }] },
      {
        $set: {
          owner: user?._id ?? null,
          ownerName: String(user?.name || agentName || '').slice(0, 100),
          ownerAssignedAt: agentId ? at : null,
          waplifyOwnerId: agentId ? String(agentId) : null,
          waplifyOwnerName: String(agentName || '').slice(0, 100),
          ownerSyncedAt: at,
        },
      },
    );
    if (res.matchedCount === 1) return 'applied';
    return (await Conversation.exists({ _id: phone })) ? 'stale' : 'none';
  },

  /** Chats active since `since`, oldest id first, for the owner repair script. */
  ownersPage: ({ since, afterId = null, limit }) => Conversation.find({
    lastMessageAt: { $gte: since },
    ...(afterId ? { _id: { $gt: afterId } } : {}),
  }).select('_id owner ownerName waplifyOwnerId waplifyOwnerName ownerSyncedAt lastMessageAt')
    .sort({ _id: 1 }).limit(limit).lean(),

  /**
   * A message a person sent from the Waplify inbox (services/rexa/inboxSendService.js).
   * Stored ONCE per Waplify message id, as a staff reply with no text (Waplify does
   * not share it). Does not pause the assistant: like a panel reply in salesman style,
   * the message itself tells the AI a person is on the chat.
   * `createChat` (Instagram): open the chat when our side wrote first.
   * @returns {Promise<'new'|'duplicate'>}
   */
  async recordInboxSend(phone, { waId, staffName, text, note = 'Sent from the Waplify inbox', personOnChat = true, createChat = false }, at = new Date()) {
    const key = `wa:${String(waId).slice(0, 200)}`;
    const message = {
      // Not a person for sure (Waplify's own automatic reply, maybe): 'system', so the
      // AI timing and "a person is on the chat" checks do not count it.
      dir: 'out', by: personOnChat ? 'staff' : 'system', text: cutText(text, 4096), type: 'text', state: 'sent', at,
      waId: String(waId).slice(0, 200), staffName: String(staffName || '').slice(0, 100),
      note: String(note).slice(0, 300),
    };
    const filter = { _id: phone, outboundKeys: { $ne: key } };
    const update = {
      $push: { messages: pushMessage(message), outboundKeys: { $each: [key], $slice: -MAX_OUTBOUND_KEYS } },
      $set: { lastMessageAt: at, expiresAt: expiryFrom(at), ...(personOnChat ? { needsHuman: false } : {}) },
    };
    let res;
    try {
      res = await Conversation.updateOne(filter, update, { upsert: createChat });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      // createChat: the chat already exists. Either it holds this id, or it was just made.
      res = await Conversation.updateOne(filter, update);
    }
    return res.matchedCount || res.upsertedCount ? 'new' : 'duplicate';
  },

  /**
   * WhatsApp did not deliver a message we sent (Waplify `message.failed`): the chat
   * shows it as not delivered, with why, and waits for a person. Only a message that
   * was sent or being sent moves; a retried event changes nothing more.
   * @returns {Promise<boolean>} true when a message on this chat changed.
   */
  async markOutboundFailed(phone, waId, reason) {
    const match = { dir: 'out', waId: String(waId).slice(0, 200), state: { $in: ['sent', 'sending'] } };
    const res = await Conversation.updateOne(
      // The element must be there, or needsHuman would be set on any chat.
      { _id: phone, messages: { $elemMatch: match } },
      {
        $set: {
          'messages.$[m].state': 'failed',
          'messages.$[m].note': `WhatsApp did not deliver it${reason ? `: ${reason}` : ''}`.slice(0, 300),
          needsHuman: true,
        },
      },
      { arrayFilters: [{ 'm.dir': match.dir, 'm.waId': match.waId, 'm.state': match.state }] },
    );
    return res.modifiedCount === 1;
  },

  /** One message of a chat by WhatsApp's message id (lean), or null. */
  async findMessageByWaId(phone, waId) {
    const c = await Conversation.findOne(
      { _id: phone },
      { messages: { $elemMatch: { waId: String(waId).slice(0, 200) } } },
    ).lean();
    return c?.messages?.[0] || null;
  },

  /** One message of a chat by its id (lean), or null. */
  async findMessage(phone, messageId) {
    if (!mongoose.isValidObjectId(messageId)) return null;
    const c = await Conversation.findOne(
      { _id: phone },
      { messages: { $elemMatch: { _id: new mongoose.Types.ObjectId(String(messageId)) } } },
    ).lean();
    return c?.messages?.[0] || null;
  },

  /** Keep a message's English translation. Only the first one is kept. */
  setTranslation: (phone, messageId, { text, lang }, at = new Date()) => Conversation.updateOne(
    { _id: phone },
    { $set: { 'messages.$[m].translation': { text: cutText(text, 4096), lang: String(lang).slice(0, 20), at } } },
    { arrayFilters: [{ 'm._id': new mongoose.Types.ObjectId(String(messageId)), 'm.translation': { $exists: false } }] },
  ),

  /** Keep the staff catch-up of a chat (services/rexa/catchUpService.js). */
  setCatchUp: (phone, catchUp) => Conversation.updateOne({ _id: phone }, { $set: { catchUp } }),

  /** Flag a chat for staff without pausing the assistant. */
  /**
   * Chats waiting for a person where a customer wrote after the last "customer is
   * waiting" alert, and that alert (if any) is older than `throttleMs`. Rides the
   * { needsHuman, lastMessageAt } index; the rest is checked on the few it returns.
   */
  findWaitingToAlert: (since, now, throttleMs, limit) => Conversation.find({
    needsHuman: true, lastMessageAt: { $gte: since }, hiddenAt: null,
    lastInboundAt: { $gte: since },
    ...waitingUnalerted(now, throttleMs),
  }).select({ _id: 1, owner: 1, ownerName: 1, lastInboundAt: 1, contactName: 1 }).sort({ lastMessageAt: -1, _id: -1 }).limit(limit).lean(),

  /** Claim the alert for this chat. true once per new customer message (and throttle window). */
  claimWaitingAlert: async (phone, now, throttleMs) => {
    const res = await Conversation.updateOne(
      { _id: phone, needsHuman: true, ...waitingUnalerted(now, throttleMs) },
      { $set: { needsHumanAlertedAt: now } },
    );
    return res.modifiedCount === 1;
  },

  flagNeedsHuman: (phone) => Conversation.updateOne({ _id: phone }, { $set: { needsHuman: true } }),

  /** Tell staff about a request (needs-human + hand-over details) WITHOUT pausing the assistant. */
  flagForTeam: (phone, { reason, summary = '', lead = null }, at = new Date()) => Conversation.updateOne(
    { _id: phone },
    {
      $set: {
        needsHuman: true,
        handoff: { reason, summary: String(summary).slice(0, 400), at, ...(lead ? { lead } : {}) },
      },
    },
  ),

  /** Hand the chat to a person: the assistant goes quiet until staff resume it. */
  pause: (phone, { reason, summary = '', lead = null, by = null }, at = new Date()) => Conversation.findOneAndUpdate(
    { _id: phone },
    {
      $set: {
        paused: true,
        // "I'll handle this": a person has it now, so it is not waiting for one. An AI
        // hand-over (complaint, refund…) still lands in "Needs a person".
        needsHuman: reason !== 'staff',
        ...(reason === 'discount' ? { discountAskedAt: at } : {}),
        handoff: {
          reason, summary: String(summary).slice(0, 400), at,
          ...(lead ? { lead } : {}),
          ...(by ? { by } : {}),
        },
      },
    },
    { new: true },
  ).lean(),

  /**
   * A person's pause ran out: back to the AI, but only if it is still that same pause
   * (nobody paused or resumed it again since). true when this call resumed it.
   * A discount request keeps its details, and "needs a person" if nobody answered it.
   */
  async autoResume(phone, pausedAt, reason = 'staff') {
    const res = await Conversation.updateOne(
      { _id: phone, paused: true, 'handoff.reason': reason, 'handoff.at': pausedAt },
      reason === 'staff'
        ? { $set: { paused: false, needsHuman: false, 'handoff.summary': 'Given back to the AI automatically: nobody from the team wrote for a while.' } }
        : { $set: { paused: false } },
    );
    return res.modifiedCount === 1;
  },

  /** Staff give the chat back to the assistant. */
  resume: (phone, by = null) => Conversation.findOneAndUpdate(
    { _id: phone },
    { $set: { paused: false, needsHuman: false, 'handoff.by': by } },
    { new: true },
  ).lean(),

  /**
   * The panel list, newest first. Keyset on (lastMessageAt, _id) — never skip.
   * @param {{ needsHuman?: boolean, owner?: ObjectId|null, cursor?: {at: Date, id: string}|null, limit: number }} args
   */
  list({ needsHuman = false, owner = null, hidden = false, resolved = false, cursor = null, limit, search = null }) {
    const found = searchFilter(search, searchFields);
    const filter = {
      // The search's own $or must not collide with the cursor's.
      ...(found.$or ? { $and: [{ $or: found.$or }] } : found),
      // Hidden chats only in the "Hidden" list; `null` also matches chats from before the field.
      // A resolved chat is hidden too, but has its own list.
      hiddenAt: hidden || resolved ? { $type: 'date' } : null,
      ...(resolved ? { 'resolution.at': { $type: 'date' } } : hidden ? { resolution: null } : {}),
      ...(needsHuman ? { needsHuman: true } : {}),
      ...(owner ? { owner } : {}),
      ...(cursor
        ? { $or: [{ lastMessageAt: { $lt: cursor.at } }, { lastMessageAt: cursor.at, _id: { $lt: cursor.id } }] }
        : {}),
    };
    return Conversation.find(filter)
      .sort({ lastMessageAt: -1, _id: -1 })
      .limit(limit + 1)
      .select(listFields)
      // A name search walks the recent-first index; never let it run long.
      .maxTimeMS(search ? 5000 : 0)
      .lean();
  },

  /** How many chats are waiting for a person (the menu badge). Bounded count. */
  countNeedsHuman: () => Conversation.countDocuments({ needsHuman: true, hiddenAt: null }).limit(100),

  /** Hide / unhide on the panel list (who and when). null when there is no such chat. */
  setHidden: (phone, hidden, byName = '', at = new Date()) => Conversation.findOneAndUpdate(
    { _id: phone },
    { $set: hidden ? { hiddenAt: at, hiddenByName: String(byName).slice(0, 100) } : { hiddenAt: null, hiddenByName: '', resolution: null } },
    { new: true },
  ).lean(),

  /**
   * Close a chat, only if it is still open, still with the owner the caller saw, and the
   * customer has not written since. Null = something changed. Never sends anything.
   */
  resolve: (id, { owner, lastInboundAt, resolution }) => Conversation.findOneAndUpdate(
    { _id: id, resolution: null, owner: owner ?? null, lastInboundAt: lastInboundAt ?? null },
    {
      $set: { resolution, hiddenAt: resolution.at, hiddenByName: resolution.byName, needsHuman: false },
      $push: pushResolution({ type: 'resolve', ...resolution }),
    },
    { new: true, projection: { _id: 1 } },
  ).lean(),

  /** Put a resolved chat back on the list. Null = it was not resolved any more. */
  reopen: (id, { by, byName, at }) => Conversation.findOneAndUpdate(
    { _id: id, 'resolution.at': { $type: 'date' } },
    { $set: { resolution: null, hiddenAt: null, hiddenByName: '' }, $push: pushResolution({ type: 'reopen', at, by, byName }) },
    { new: true, projection: { _id: 1 } },
  ).lean(),
});

/**
 * Writes a person looking at the panel can see. After each one succeeds, open
 * panel tabs are told the chat changed (services/rexa/liveChats.js), so new
 * messages show at once instead of at the next poll. Lease, lead-sync and
 * first-reply bookkeeping is internal and stays quiet.
 */
export const VISIBLE_WRITES = Object.freeze([
  'recordInbound', 'markInbound', 'commitAiReply', 'commitWaitingNote', 'appendOutbound',
  'claimStaffSend', 'settleStaffSend', 'settleFirstReply', 'setMessageMedia',
  'setOwnerIfNone', 'setOwner', 'applyWaplifyOwner', 'recordInboxSend', 'markOutboundFailed', 'confirmUnconfirmedStaffSend',
  'setTranslation', 'setCatchUp', 'flagNeedsHuman', 'flagForTeam', 'pause', 'resume', 'autoResume', 'setHidden', 'resolve', 'reopen',
]);

/**
 * The repository for one chat channel. WhatsApp and Instagram keep their chats in
 * separate collections with the same shape and the same atomic writes.
 * @param {import('mongoose').Model} Conversation
 * @param {{ onChange?: (id: string) => void, extraListFields?: object, searchFields?: string[] }} [opts]
 */
export function createConversationRepository(Conversation, { onChange = () => {}, extraListFields = {}, searchFields = ['contactName'] } = {}) {
  const repository = buildRepository(Conversation, { listFields: { ...LIST_FIELDS, ...extraListFields }, searchFields });
  for (const name of VISIBLE_WRITES) {
    const write = repository[name];
    if (typeof write !== 'function') throw new Error(`conversation repository: ${name} is missing`);
    repository[name] = async function notifyingWrite(id, ...rest) {
      const out = await write.call(this, id, ...rest);
      if (out !== 'duplicate') onChange(id); // a webhook retry changed nothing
      return out;
    };
  }
  return repository;
}

export default createConversationRepository(WhatsAppConversation, { onChange: chatChanged });
