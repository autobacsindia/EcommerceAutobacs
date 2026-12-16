import mongoose from 'mongoose';

/**
 * One GTM member's WhatsApp replies on one India day (owner 2026-12-16: average reply
 * time per GTM). Written when the reply is SENT (services/rexa/staffReplyService.js),
 * because a chat keeps only its last 120 messages for 90 days — the history cannot be
 * re-read later.
 *
 * _id `${userId}:${YYYY-MM-DD}` is the only index: a period is an _id range per
 * person, and the whole collection is (people × days), so it stays tiny.
 */
const GtmReplyDaySchema = new mongoose.Schema(
  {
    _id: { type: String },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    day: { type: String, required: true }, // YYYY-MM-DD, India
    // Replies to a customer who was waiting, and their office minutes in total.
    replies: { type: Number, default: 0 },
    officeMinutes: { type: Number, default: 0 },
    // Every chat this person sent anything on that day (the "responded to" count).
    chats: { type: [String], default: [] },
  },
  { versionKey: false },
);

export default mongoose.model('GtmReplyDay', GtmReplyDaySchema);
