import mongoose from 'mongoose';
import SprocketConversation from '../models/SprocketConversation.js';
import { CONVERSATION_TTL_DAYS, MAX_MESSAGES_PER_CONVERSATION } from '../config/sprocket.js';

/**
 * Data access for Sprocket chats (models/SprocketConversation.js). Every read
 * and write is scoped to the owner: a person can never read, extend or rate
 * someone else's conversation, whatever id they send.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const expiryFrom = (at) => new Date(at.getTime() + CONVERSATION_TTL_DAYS * DAY_MS);
const validId = (id) => mongoose.Types.ObjectId.isValid(String(id ?? ''));

const sprocketConversationRepository = {
  model: SprocketConversation,

  /** The person's latest conversation (projected, newest messages last). */
  latestFor: (userId) => SprocketConversation.findOne({ user: userId })
    .sort({ lastMessageAt: -1 })
    .select({ messages: 1, lastMessageAt: 1 })
    .lean(),

  /** One conversation, only if it is this person's. */
  findOwned: (id, userId) => (validId(id)
    ? SprocketConversation.findOne({ _id: id, user: userId }).select({ messages: 1, lastMessageAt: 1 }).lean()
    : Promise.resolve(null)),

  /** A new, empty conversation. */
  create: (userId, at = new Date()) => SprocketConversation.create({
    user: userId, messages: [], lastMessageAt: at, expiresAt: expiryFrom(at),
  }).then((d) => d.toObject()),

  /**
   * Appends messages to the owner's conversation if it still has room; null
   * when it is full (the caller starts a new one). Atomic: the size check and
   * the push are one update.
   */
  append: (id, userId, messages, at = new Date()) => SprocketConversation.findOneAndUpdate(
    {
      _id: id,
      user: userId,
      [`messages.${MAX_MESSAGES_PER_CONVERSATION - messages.length}`]: { $exists: false },
    },
    {
      $push: { messages: { $each: messages } },
      $set: { lastMessageAt: at, expiresAt: expiryFrom(at) },
    },
    { new: true, lean: true, projection: { messages: { $slice: -messages.length } } },
  ),

  /** Thumbs up / down on one of the owner's assistant messages. */
  setFeedback: (id, userId, messageId, feedback) => (validId(id) && validId(messageId)
    ? SprocketConversation.updateOne(
      { _id: id, user: userId, messages: { $elemMatch: { _id: messageId, role: 'assistant' } } },
      { $set: { 'messages.$.feedback': feedback } },
    ).then((r) => r.matchedCount === 1)
    : Promise.resolve(false)),
};

export default sprocketConversationRepository;
