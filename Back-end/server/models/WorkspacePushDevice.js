import mongoose from 'mongoose';

/**
 * A staff phone running the RV Workspace app (Mobile/rv-workspace) that agreed
 * to notifications (Expo push). Separate from the RV Chats phones
 * (ChatPushDevice), the HR app's (HrTeamPushToken), the customer app's and the
 * panel's browser pop-ups: different app, different owner, different clean-up.
 *
 * One row per Expo token. The token is unique, so a phone that signs in as
 * someone else moves to them — a shared phone never shows the previous person's
 * work. Sign-out removes the row (DELETE /staff/workspace/push-token); Expo
 * answering `DeviceNotRegistered` removes it at once; the daily clean-up removes
 * rows the app has not re-registered for STALE_DAYS (it re-registers on launch).
 */
const WorkspacePushDeviceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    token: { type: String, required: true, maxlength: 250 },
    platform: { type: String, enum: ['ios', 'android'], required: true },
  },
  { timestamps: true, collection: 'workspacepushdevices' },
);

// Also built at startup by config/db.js ensureCriticalIndexes, same names.
WorkspacePushDeviceSchema.index({ token: 1 }, { unique: true, name: 'ws_push_token' });
WorkspacePushDeviceSchema.index({ user: 1, updatedAt: -1 }, { name: 'ws_push_user' });

export default mongoose.models.WorkspacePushDevice || mongoose.model('WorkspacePushDevice', WorkspacePushDeviceSchema);
