/**
 * What the GTM team has sold: paid orders credited to a salesperson, counted on the day
 * the payment was confirmed (`listDate` = paidAt once paid), the same day Roav Points use.
 * Every read rides staff_sales_by_payment_list_date (partial on salesUser, so `$type`
 * restates its filter; without it the planner scans the collection).
 */
import Order from '../models/Order.js';
import SalesNudge from '../models/SalesNudge.js';
import User from '../models/User.js';
import { STAFF_TEAMS } from '../config/staff.js';

const PAID = Object.freeze({ salesUser: { $type: 'objectId' }, paymentStatus: 'paid' });

const gtmSalesRepository = {
  /** Per salesperson in [from, to): [{ _id: user, orders, value }] — value in rupees. */
  soldBetween: (from, to) => Order.aggregate([
    { $match: { ...PAID, listDate: { $gte: from, $lt: to } } },
    { $group: { _id: '$salesUser', orders: { $sum: 1 }, value: { $sum: { $ifNull: ['$totalAmount', 0] } } } },
  ]),
  /** When this person's newest sale was paid, or null. Rides staff_sales_by_list_date. */
  async lastSaleAt(userId) {
    const row = await Order.findOne({ ...PAID, salesUser: { $eq: userId, $type: 'objectId' } })
      .sort({ listDate: -1, _id: -1 }).select('listDate').lean();
    return row?.listDate ?? null;
  },

  /** Of these logins, the ones in GTM, including people who have left it: their sales still count for the team. */
  gtmAmong: async (ids) => (await User.find({ _id: { $in: ids }, 'staff.team': STAFF_TEAMS.SALES }).select('_id').lean()).map((u) => String(u._id)),

  /** Claim one reminder. true for the single caller that may send it. */
  async claimNudge(id, user, at) {
    try {
      await SalesNudge.create({ _id: id, user, at });
      return true;
    } catch (err) {
      if (err?.code === 11000) return false;
      throw err;
    }
  },

  /** The day the reminders began (set by the first sweep), or null. */
  startedAt: async () => (await SalesNudge.findById('start').lean())?.at ?? null,
};

export default gtmSalesRepository;
