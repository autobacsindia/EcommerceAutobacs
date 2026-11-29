import mongoose from 'mongoose';

/**
 * A customer's phone that agreed to receive app notifications (Expo push).
 * Separate from PushSubscription, which is the STAFF panel's browser pop-ups:
 * different transport (Expo vs Web Push), different owners, different clean-up.
 *
 * One row per Expo push token. The token is unique, so a phone that signs in as
 * someone else moves to them — a shared phone never gets the previous person's
 * order updates. Signing out removes the row (DELETE /app-push/devices).
 *
 * `updatedAt` is "last seen": the app re-registers every launch while signed in,
 * so a row untouched for STALE_DAYS belongs to an uninstalled app and the daily
 * clean-up removes it. Expo telling us `DeviceNotRegistered` removes it at once.
 */
const AppPushDeviceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    token: { type: String, required: true, maxlength: 250 },
    platform: { type: String, enum: ['ios', 'android', 'unknown'], default: 'unknown' },
    /** The last time Expo accepted a notification for this phone. */
    lastSentAt: { type: Date, default: null },
  },
  { timestamps: true },
);

AppPushDeviceSchema.index({ token: 1 }, { unique: true, name: 'app_push_token' });
AppPushDeviceSchema.index({ user: 1, updatedAt: -1 }, { name: 'app_push_user' });

export default mongoose.models.AppPushDevice || mongoose.model('AppPushDevice', AppPushDeviceSchema);
