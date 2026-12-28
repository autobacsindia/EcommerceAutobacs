/**
 * Reads and writes for GTM activity (models/SalesActivity.js, SalesTargetConfig.js).
 * Every read is an _id range on the primary index — see the model for the key.
 */
import SalesActivity, { ACTIVITY_KINDS } from '../models/SalesActivity.js';
import SalesTargetConfig, { MONTHLY_SALES_TARGET_MAX, SALES_TARGET_DEFAULTS, SALES_TARGET_MAX } from '../models/SalesTargetConfig.js';

export { MONTHLY_SALES_TARGET_MAX, SALES_TARGET_MAX };

export const activityId = (day, userId, kind, customer, extra = '') => (
  `${day}|${userId}|${ACTIVITY_KINDS[kind]}|${customer}${extra ? `|${extra}` : ''}`
);
// '~' sorts after every character a key uses (digits, letters, ':', '|', '-').
const END = '~';

const salesActivityRepository = {
  /**
   * Store one activity ONCE. true when it is new; false when the same key is already
   * there (a repeat: double click, retry, a second outcome on the same customer).
   */
  async add(doc) {
    try {
      await SalesActivity.create(doc);
      return true;
    } catch (err) {
      if (err?.code === 11000) return false;
      throw err;
    }
  },

  /** Did this person call or message this customer on this day? */
  async contactedToday(day, userId, customer) {
    const [call, message] = await Promise.all(['call', 'message'].map((kind) => {
      const prefix = activityId(day, userId, kind, customer);
      return SalesActivity.exists({ _id: { $gte: `${prefix}|`, $lt: `${prefix}|${END}` } });
    }));
    return !!(call || message);
  },

  /**
   * Did this person tap Call or send a WhatsApp message to this customer at or after
   * `since`, on any of `days`? (The automatic hand-out's "touched" test: a call made
   * from the panel counts even before its outcome is written down.)
   */
  async contactedSince(days, userId, customer, since) {
    const ranges = days.flatMap((day) => ['call', 'message'].map((kind) => {
      const prefix = activityId(day, userId, kind, customer);
      return { _id: { $gte: `${prefix}|`, $lt: `${prefix}|${END}` }, at: { $gte: since } };
    }));
    return !!(await SalesActivity.exists({ $or: ranges }));
  },

  /**
   * Counts per person per day per kind for India days [fromDay, toDay], optionally for
   * one person. → [{ day, user, kind, count }]
   */
  countsByDay(fromDay, toDay, userId = null) {
    const match = { _id: { $gte: `${fromDay}|`, $lt: `${toDay}|${END}` } };
    if (userId) match.user = userId;
    return SalesActivity.aggregate([
      { $match: match },
      { $group: { _id: { day: '$day', user: '$user', kind: '$kind' }, count: { $sum: 1 } } },
      { $project: { _id: 0, day: '$_id.day', user: '$_id.user', kind: '$_id.kind', count: 1 } },
    ]);
  },

  async target() {
    const doc = await SalesTargetConfig.findById('default').lean();
    return {
      dailyFollowUps: doc?.dailyFollowUps ?? SALES_TARGET_DEFAULTS.dailyFollowUps,
      dailyNewLeads: doc?.dailyNewLeads ?? SALES_TARGET_DEFAULTS.dailyNewLeads,
      monthlyTeamSales: doc?.monthlyTeamSales ?? SALES_TARGET_DEFAULTS.monthlyTeamSales,
      updatedAt: doc?.updatedAt ?? null, updatedByName: doc?.updatedByName ?? '' };
  },

  /** `values`: { dailyFollowUps?, dailyNewLeads?, monthlyTeamSales? } — only the ones given change. */
  setTarget(values, user) {
    return SalesTargetConfig.findByIdAndUpdate(
      'default',
      { $set: { ...values, updatedBy: user?._id ?? null, updatedByName: String(user?.name || '').slice(0, 100) } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    ).lean();
  },
};

export default salesActivityRepository;
