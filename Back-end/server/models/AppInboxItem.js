import mongoose from 'mongoose';

/**
 * The customer app's in-app notification list ("Updates" inbox).
 *
 * One row per customer notification — an order update or a back-in-stock alert —
 * saved whether or not a push was actually delivered (no phone, notifications
 * switched off, push not set up yet). The push is a nudge; this row is the record
 * the customer can scroll back through.
 *
 * Idempotent by `key`, the SAME key as the push claim (AppPushSend), e.g.
 *   order:<orderId>:shipped:<shipmentId>
 *   restock:<stockNotificationRequestId>
 * The unique index turns a replayed webhook / BullMQ retry into a no-op upsert.
 *
 * Retention: every row carries `expiresAt` (a year out). The TTL index is scoped
 * with a partialFilterExpression on `expiresAt` existing as a date, so only rows
 * that opted in can ever expire (CLAUDE.md index-drift rules: never a blanket TTL).
 *
 * Indexes are built by scripts/create-app-inbox-indexes.js (prod runs autoIndex off).
 */
export const INBOX_RETENTION_DAYS = 365;
export const INBOX_TYPES = ['order', 'product'];

const AppInboxItemSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    key: { type: String, required: true, maxlength: 200 },
    type: { type: String, enum: INBOX_TYPES, required: true },
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, default: '', maxlength: 240 },
    // Where tapping the row goes — same shape as the push `data` (validated by the app too).
    url: { type: String, required: true, maxlength: 240 },
    orderId: { type: mongoose.Schema.Types.ObjectId, default: null },
    slug: { type: String, default: null, maxlength: 200 },
    read: { type: Boolean, default: false },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

AppInboxItemSchema.index({ key: 1 }, { unique: true, name: 'app_inbox_key' });
// Newest-first list per customer; `_id` is the cursor (monotonic, unique).
AppInboxItemSchema.index({ user: 1, _id: -1 }, { name: 'app_inbox_user' });
// Unread badge count reads only the unread rows.
AppInboxItemSchema.index(
  { user: 1 },
  { name: 'app_inbox_unread', partialFilterExpression: { read: false } },
);
AppInboxItemSchema.index(
  { expiresAt: 1 },
  { name: 'app_inbox_ttl', expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } } },
);

export default mongoose.models.AppInboxItem || mongoose.model('AppInboxItem', AppInboxItemSchema);
