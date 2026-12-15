import NotificationLog from '../models/NotificationLog.js';

/** Forward order of WhatsApp delivery statuses. `failed` is handled separately. */
const DELIVERY_RANK = ['accepted', 'sent', 'delivered', 'read'];

/**
 * NotificationLog data access. Passthrough to the model so existing query
 * chaining and the model's static helpers are preserved exactly; this keeps the
 * model import isolated to the repository layer per the architecture guard.
 */
class NotificationLogRepository {
  create(...args) { return NotificationLog.create(...args); }
  find(...args) { return NotificationLog.find(...args); }
  findOne(...args) { return NotificationLog.findOne(...args); }
  aggregate(...args) { return NotificationLog.aggregate(...args); }
  getOrderStats(...args) { return NotificationLog.getOrderStats(...args); }

  /**
   * The WhatsApp rows for one order, newest first, for the staff order page.
   * Bounded; served by the { orderId, type } index.
   */
  listWhatsAppForOrder(orderId, limit = 50) {
    return NotificationLog.find({ orderId, type: 'whatsapp' })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('event status errorMessage deliveryStatus deliveryStatusAt recipient provider metadata.template metadata.mode createdAt updatedAt')
      .lean();
  }

  /** Write a log row once per notificationId (a retried job updates, never duplicates). */
  upsertByNotificationId(notificationId, fields) {
    // notificationId must not also be in $set: Mongo refuses the same path in both.
    const { notificationId: _ignored, ...rest } = fields;
    return NotificationLog.updateOne(
      { notificationId },
      { $set: rest, $setOnInsert: { notificationId } },
      { upsert: true, runValidators: true },
    );
  }

  /**
   * Record one attempt at a message, keeping ONE row per notificationId however many
   * times the job behind it runs: the first attempt inserts, a later one updates the
   * same row (failed → sent) and counts the attempt.
   *
   * A row that already says `success` is never touched again, so a late retry or a
   * second run can neither add a second "sent" row nor turn a sent one into a failure.
   * (The filter then matches nothing, the upsert tries to insert, and the unique
   * notificationId refuses it — that E11000 is the "already recorded" answer.)
   *
   * @returns {Promise<boolean>} false when the row was already a success
   */
  async recordAttempt(notificationId, fields) {
    const { notificationId: _ignored, attemptCount: _count, ...rest } = fields;
    try {
      await NotificationLog.updateOne(
        { notificationId, status: { $ne: 'success' } },
        { $set: rest, $setOnInsert: { notificationId }, $inc: { attemptCount: 1 } },
        { upsert: true, runValidators: true, setDefaultsOnInsert: false },
      );
      return true;
    } catch (err) {
      if (err?.code === 11000) return false;
      throw err;
    }
  }

  /** One keyset page for the history list. `q` and `sort` come from utils/listQuery. */
  listPage(q, { sort, limit }) {
    return NotificationLog.find(q)
      .sort(sort)
      .limit(limit)
      .select('orderId userId type event recipient status attemptCount provider deliveryStatus deliveryStatusAt errorMessage metadata.template metadata.subject orderRef customerName customerEmail customerPhone createdAt updatedAt')
      .lean();
  }

  /** How many rows match, by status. Bounded by the caller's date range. */
  countByStatus(query) {
    return NotificationLog.aggregate([{ $match: query }, { $group: { _id: '$status', count: { $sum: 1 } } }]);
  }

  /** When the oldest row of a channel was written (null: none yet). */
  async oldestAt(type) {
    const row = await NotificationLog.findOne({ type }).sort({ createdAt: 1 }).select('createdAt').lean();
    return row?.createdAt || null;
  }

  /**
   * Apply a WhatsApp delivery status — only if it moves the message FORWARD.
   *
   * Meta delivers statuses out of order and more than once (a `read` can land before
   * its `delivered`). The filter matches only rows whose current status is earlier, so
   * a late `delivered` after `read` matches nothing and changes nothing. `failed`
   * replaces only accepted/sent: a message already delivered or read stays so.
   *
   * @param {string} providerId - Meta's wamid
   * @param {'sent'|'delivered'|'read'|'failed'} status
   * @param {Date} at
   * @param {string} [errorMessage] - for `failed`
   * @returns {Promise<boolean>} true when a row moved
   */
  /** Did WE send this WhatsApp message (an order update etc.)? Uses the providerId index. */
  async hasWhatsAppProviderId(providerId) {
    return !!(await NotificationLog.exists({ providerId: String(providerId), type: 'whatsapp' }));
  }

  async advanceDeliveryStatus(providerId, status, at, errorMessage) {
    let earlier;
    if (status === 'failed') earlier = ['accepted', 'sent'];
    else {
      const rank = DELIVERY_RANK.indexOf(status);
      if (rank < 0) return false;
      earlier = DELIVERY_RANK.slice(0, rank);
    }
    const set = { deliveryStatus: status, deliveryStatusAt: at };
    if (status === 'failed') {
      set.status = 'failed';
      if (errorMessage) set.errorMessage = String(errorMessage).slice(0, 500);
    }
    const res = await NotificationLog.updateOne(
      {
        providerId,
        type: 'whatsapp',
        $or: [{ deliveryStatus: { $in: earlier } }, { deliveryStatus: { $exists: false } }],
      },
      { $set: set },
    );
    return res.modifiedCount === 1;
  }
}

export default new NotificationLogRepository();
