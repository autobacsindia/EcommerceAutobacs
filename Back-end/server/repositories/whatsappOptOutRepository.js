import WhatsAppOptOut from '../models/WhatsAppOptOut.js';

/** Data access for WhatsApp opt-outs (models/WhatsAppOptOut.js). */
class WhatsAppOptOutRepository {
  /** @param {string} phone - E.164 */
  async isOptedOut(phone) {
    if (!phone) return false;
    return !!(await WhatsAppOptOut.exists({ _id: phone }));
  }

  /** Which of these E.164 numbers replied STOP — one read for a whole list page. */
  async optedOutAmong(phones) {
    const list = [...new Set((phones || []).filter(Boolean))];
    if (!list.length) return new Set();
    const rows = await WhatsAppOptOut.find({ _id: { $in: list } }).select('_id').lean();
    return new Set(rows.map((r) => r._id));
  }

  /** Idempotent: a second STOP keeps the first date. */
  optOut(phone, { source, provider, keyword = '' }, at = new Date()) {
    return WhatsAppOptOut.updateOne(
      { _id: phone },
      { $setOnInsert: { optedOutAt: at, source, ...(provider ? { provider } : {}), keyword: String(keyword).slice(0, 40) } },
      { upsert: true },
    );
  }

  /** @returns {Promise<boolean>} true when a row was removed */
  async optIn(phone) {
    const res = await WhatsAppOptOut.deleteOne({ _id: phone });
    return res.deletedCount === 1;
  }
}

export default new WhatsAppOptOutRepository();
