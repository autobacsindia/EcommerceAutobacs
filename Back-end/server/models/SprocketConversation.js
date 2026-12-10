import mongoose from 'mongoose';
import { MAX_MESSAGES_PER_CONVERSATION } from '../config/sprocket.js';

/**
 * One staff member's chat with Sprocket. Bounded on purpose:
 *   - one document per conversation, holding at most MAX_MESSAGES_PER_CONVERSATION
 *     short messages (a new conversation starts after that) — never one insert
 *     per request, never an unbounded array;
 *   - deleted CONVERSATION_TTL_DAYS after its last message by a TTL index on a
 *     top-level date (never on the messages array: a TTL over an array deletes
 *     the whole document on its minimum date), scoped with a $type partial
 *     filter so only rows that carry an expiry can ever be removed.
 *
 * Only the text staff typed and Sprocket's answer are kept — never tool
 * results (customer details stay in the systems that own them).
 */
const MessageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    text: { type: String, required: true, maxlength: 12000 },
    // Links Sprocket's tools returned with this answer (what the panel may make clickable).
    refs: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    // Thumbs up / down on an assistant message.
    feedback: { type: String, enum: ['up', 'down', null], default: null },
    // 'call' when the answer was given in Call mode (absent for a normal chat answer).
    mode: { type: String, enum: ['call'], default: undefined },
    at: { type: Date, default: Date.now },
  },
  { _id: true },
);

const SprocketConversationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    messages: {
      type: [MessageSchema],
      validate: [(v) => v.length <= MAX_MESSAGES_PER_CONVERSATION, 'conversation is full'],
    },
    lastMessageAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// "My latest conversation" — the only list read.
SprocketConversationSchema.index({ user: 1, lastMessageAt: -1 }, { name: 'user_lastMessageAt' });
SprocketConversationSchema.index(
  { expiresAt: 1 },
  { name: 'sprocket_conversation_ttl', expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } } },
);

export default mongoose.models.SprocketConversation
  || mongoose.model('SprocketConversation', SprocketConversationSchema);
