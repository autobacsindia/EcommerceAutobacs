import WhatsAppOptOut from '../models/WhatsAppOptOut.js';

/** Data access for WhatsApp opt-outs (models/WhatsAppOptOut.js). */
class WhatsAppOptOutRepository {
  /** @param {string} phone - E.164 */
  async isOptedOut(phone) {
    if (!phone) return false;
    return !!(await WhatsAppOptOut.exists({ _id: phone }));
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
