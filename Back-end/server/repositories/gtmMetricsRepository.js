/**
 * Reads and writes for the GTM metrics (services/gtmMetricsService.js): the reply-time
 * days, and the counts it needs from leads, Meta leads and orders.
 */
import GtmReplyDay from '../models/GtmReplyDay.js';
import Lead from '../models/Lead.js';
import Order from '../models/Order.js';

/** A day holds at most this many chats (a guard, far above a real day). */
export const MAX_CHATS_PER_DAY = 2000;

const gtmMetricsRepository = {
  /** One sent reply: the chat always; the wait only when a customer was waiting. */
  recordReply({ userId, day, phone, officeMinutes = null }) {
    const inc = officeMinutes === null ? {} : { $inc: { replies: 1, officeMinutes } };
    return GtmReplyDay.updateOne(
      { _id: `${userId}:${day}`, [`chats.${MAX_CHATS_PER_DAY - 1}`]: { $exists: false } },
      { $setOnInsert: { user: userId, day }, $addToSet: { chats: phone }, ...inc },
      { upsert: true },
    ).catch((err) => {
      // A full day (the guard) makes the upsert collide on _id: nothing more to add.
      if (err?.code === 11000) return null;
      throw err;
    });
  },

  /** Every reply-day in [fromDay, toDay] (India days, both included). */
  replyDays: (fromDay, toDay) => GtmReplyDay.find({ day: { $gte: fromDay, $lte: toDay } }).lean(),

  /** Website / WhatsApp leads each person recorded a follow-up on in [from, to). */
  leadFollowUps: (from, to) => Lead.aggregate([
    // updatedAt moves with every follow-up, so this walks the updatedAt index.
    { $match: { updatedAt: { $gte: from }, activities: { $elemMatch: { type: 'follow_up', at: { $gte: from, $lt: to } } } } },
    { $project: { activities: 1 } },
    { $unwind: '$activities' },
    { $match: { 'activities.type': 'follow_up', 'activities.at': { $gte: from, $lt: to }, 'activities.by': { $type: 'objectId' } } },
    { $group: { _id: '$activities.by', leads: { $addToSet: '$_id' } } },
  ]),

  /** Paid orders credited to each GTM (salesUser), created in [from, to). */
  paidSales: (from, to) => Order.aggregate([
    // The staff_sales_by_payment index (partial on salesUser).
    { $match: { salesUser: { $type: 'objectId' }, paymentStatus: 'paid', createdAt: { $gte: from, $lt: to } } },
    { $group: { _id: '$salesUser', orders: { $sum: 1 } } },
  ]),

};

export default gtmMetricsRepository;
