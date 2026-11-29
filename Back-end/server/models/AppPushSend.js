import mongoose from 'mongoose';

/**
 * "This app notification has been sent" — the idempotency claim for customer
 * pushes. One row per message key, e.g.
 *   order:<orderId>:shipped:<shipmentId>     one parcel shipped
 *   restock:<stockNotificationRequestId>     one back-in-stock alert
 *
 * The row is inserted BEFORE the send; the unique index makes the insert the
 * claim, so two racing jobs (a repeated webhook, a BullMQ retry, a double-fired
 * hook) send once. A transient Expo failure deletes the row so the retry can send.
 *
 * Kept in its own collection rather than as a field on Order, so the push
 * channel never writes to the order document the money path owns.
 *
 * A blanket TTL is correct here: every row is a claim marker, never a business
 * record, and an order event does not repeat a year later.
 */
export const SEND_CLAIM_TTL_SECONDS = 400 * 24 * 60 * 60;

const AppPushSendSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, maxlength: 200 },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

AppPushSendSchema.index({ key: 1 }, { unique: true, name: 'app_push_send_key' });
AppPushSendSchema.index({ createdAt: 1 }, { expireAfterSeconds: SEND_CLAIM_TTL_SECONDS, name: 'app_push_send_ttl' });

export default mongoose.models.AppPushSend || mongoose.model('AppPushSend', AppPushSendSchema);
