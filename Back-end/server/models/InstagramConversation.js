import mongoose from 'mongoose';
import { WhatsAppConversationSchema } from './WhatsAppConversation.js';

/**
 * One customer's Instagram chat with our account. The same shape as a WhatsApp chat
 * (models/WhatsAppConversation.js explains every field), in its own collection, so no
 * WhatsApp list, count or alert ever sees an Instagram chat.
 *
 *   _id   `ig:<Instagram user id>`, the same key as the person's sales lead. Being the
 *         primary key, it keeps "store each message once" true before any index is built.
 *   waId  holds Instagram's message id (services/instagram/dmEvents.js messageKey).
 *
 * Instagram gives no phone or email: this person's identity is NOT verified, so nothing
 * here may be used to look up an order.
 */
const InstagramConversationSchema = WhatsAppConversationSchema.clone();
InstagramConversationSchema.add({
  username: { type: String, default: '', maxlength: 60 },
  profileCheckedAt: { type: Date, default: null },
  // Text we handed to Instagram and may not have a message id for yet. Instagram echoes
  // our own sends back; this is how such an echo is told apart from a person's reply.
  inflight: {
    type: [new mongoose.Schema({ text: { type: String, maxlength: 4096 }, at: Date }, { _id: false })],
    default: [],
  },
});

export default mongoose.models.InstagramConversation
  || mongoose.model('InstagramConversation', InstagramConversationSchema);
