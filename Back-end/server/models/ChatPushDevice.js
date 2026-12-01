import mongoose from 'mongoose';

/**
 * A staff phone running the RV Chats app (Mobile/rv-chats) that agreed to chat
 * notifications (Expo push). Separate from PushSubscription (the panel's browser
 * pop-ups, Web Push) and from the HR / customer app devices: different app,
 * different owner, different clean-up.
 *
 * One row per Expo token. The token is unique, so a phone that signs in as
 * someone else moves to them — a shared phone never shows the previous person's
 * chats. Sign-out removes the row (DELETE /chat/push-token); Expo answering
 * `DeviceNotRegistered` removes it at once; the daily clean-up removes rows the
 * app has not re-registered for STALE_DAYS (it re-registers on every launch).
 */
const ChatPushDeviceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    token: { type: String, required: true, maxlength: 250 },
    platform: { type: String, enum: ['ios', 'android'], required: true },
  },
  { timestamps: true },
);

ChatPushDeviceSchema.index({ token: 1 }, { unique: true, name: 'chat_push_token' });
ChatPushDeviceSchema.index({ user: 1, updatedAt: -1 }, { name: 'chat_push_user' });

export default mongoose.models.ChatPushDevice || mongoose.model('ChatPushDevice', ChatPushDeviceSchema);
