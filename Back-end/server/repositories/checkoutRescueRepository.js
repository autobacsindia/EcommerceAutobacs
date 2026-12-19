import CheckoutRescue, { rescueIdOf } from '../models/CheckoutRescue.js';

/**
 * The checkout-rescue send record, one per customer phone (models/CheckoutRescue.js).
 * The `_id` is the phone key, so the claim below is race-safe without any extra index.
 */
const isDuplicateKey = (err) => err?.code === 11000;

class CheckoutRescueRepository {
  /** The records for these 10-digit numbers. */
  findForPhones(phones) {
    if (!phones?.length) return [];
    return CheckoutRescue.find({ _id: { $in: phones.map(rescueIdOf) } }).lean();
  }

  /**
   * Take the send slot for `phone` when no record exists or the existing one matches
   * `takeoverWhen` (a list of conditions). Of two racing calls only one gets it: the
   * other's upsert collides on `_id`.
   * @returns {Promise<{ claimed: boolean, prior: object|null }>} prior = the record before.
   */
  async claim(phone, takeoverWhen, fields) {
    try {
      const prior = await CheckoutRescue.findOneAndUpdate(
        { _id: rescueIdOf(phone), $or: takeoverWhen },
        { $set: { phone, ...fields } },
        { upsert: true, returnDocument: 'before' },
      ).lean();
      return { claimed: true, prior };
    } catch (err) {
      if (isDuplicateKey(err)) return { claimed: false, prior: null };
      throw err;
    }
  }

  /** Move this send on, only if it is still the one that `match` describes. */
  update(phone, match, update) {
    return CheckoutRescue.updateOne({ _id: rescueIdOf(phone), ...match }, update);
  }
}

export default new CheckoutRescueRepository();
