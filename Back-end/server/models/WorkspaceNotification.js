import mongoose from 'mongoose';

/**
 * One line in a staff member's RV Workspace notification centre — and the one
 * phone push that went with it. Written from the same events as the panel's
 * task Inbox (models/StaffTaskInbox.js) and order follow-ups, with the SAME
 * event key, so:
 *   - { user, key } is unique: a retried write, a replayed webhook or a second
 *     cron pass finds the row and sends nothing (no duplicate pushes);
 *   - reading a line here also marks the matching Inbox line read on the panel.
 *
 * `path` is the screen the line opens in the app (expo-router path, e.g.
 * "/tasks/<id>"); the app still checks it against what the person may open.
 * Rows expire TTL_DAYS after they were written: a feed, not a record (the
 * task's own history is the record).
 */
export const WS_NOTIFICATION_TTL_DAYS = 60;

const WorkspaceNotificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    key: { type: String, required: true, maxlength: 120 },
    kind: { type: String, required: true, maxlength: 40 },
    /** Mute group the kind belongs to (services/workspacePush/kinds.js). */
    group: { type: String, required: true, maxlength: 20 },
    title: { type: String, default: '', maxlength: 120 },
    body: { type: String, default: '', maxlength: 300 },
    path: { type: String, default: '/', maxlength: 200 },
    by: { type: String, default: '', maxlength: 80 },
    read: { type: Boolean, default: false },
    /** Expo accepted it for at least one phone (false: muted, no phone, or remind-only). */
    pushed: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'workspacenotifications' },
);

// Also built at startup by config/db.js ensureCriticalIndexes, same names.
WorkspaceNotificationSchema.index({ user: 1, key: 1 }, { unique: true, name: 'ws_notif_key' });
// The list (newest first; all or unread only) and the unread count.
WorkspaceNotificationSchema.index({ user: 1, read: 1, _id: -1 }, { name: 'ws_notif_list' });
WorkspaceNotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: WS_NOTIFICATION_TTL_DAYS * 86400, name: 'ws_notif_ttl' });

export default mongoose.models.WorkspaceNotification || mongoose.model('WorkspaceNotification', WorkspaceNotificationSchema);
