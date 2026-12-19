/**
 * Reads and writes for the sales inbox's Reviews tab (services/reviewAskService.js):
 * delivered orders, live Google review submissions, and who asked last (ReviewAsk).
 */
import Order from '../models/Order.js';
import GoogleReviewSubmission from '../models/GoogleReviewSubmission.js';
import ReviewAsk from '../models/ReviewAsk.js';

const reviewAskRepository = {
  /** Delivered orders older than `after` (createdAt, _id), newest first, only what the list shows. */
  deliveredOrders(after, limit) {
    const filter = { status: 'delivered' };
    if (after) filter.$or = [{ createdAt: { $lt: after.createdAt } }, { createdAt: after.createdAt, _id: { $lt: after._id } }];
    return Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .select({ createdAt: 1, deliveredAt: 1, 'shippingAddress.fullName': 1, 'shippingAddress.phone': 1 })
      .lean();
  },
  /**
   * Delivery phones of every delivered order at or before `upTo` in list order
   * (createdAt, _id descending), i.e. on the pages already shown. Same
   * { status, createdAt } index as deliveredOrders; one field per order.
   */
  deliveredPhonesUpTo: async (upTo) => (await Order.find({
    status: 'delivered',
    $or: [{ createdAt: { $gt: upTo.createdAt } }, { createdAt: upTo.createdAt, _id: { $gte: upTo._id } }],
  }).select({ _id: 0, 'shippingAddress.phone': 1 }).lean()).map((o) => o.shippingAddress?.phone || ''),
  orderForAsk: (id) => Order.findById(id).select({ status: 1, 'shippingAddress.phone': 1 }).lean(),
  /** dupKeys of the LIVE review submissions sharing any of `keys` (index google_review_dup_active). */
  liveReviewKeys: async (keys) => (await GoogleReviewSubmission.find({ active: true, dupKeys: { $in: keys } }).select({ dupKeys: 1 }).lean())
    .flatMap((r) => r.dupKeys || []),
  asksFor: (phones) => ReviewAsk.find({ _id: { $in: phones } }).lean(),
  askOf: (phone) => ReviewAsk.findById(phone).lean(),
  /**
   * One more ask on `phone`, unless `userId` asked it since `repeatSince`. Throws
   * E11000 when that is the case (the filter missed the existing document, so the
   * upsert collides on _id): the caller reads it as a repeat.
   */
  addAsk: (phone, userId, repeatSince, set) => ReviewAsk.findOneAndUpdate(
    { _id: phone, $or: [{ lastBy: { $ne: userId } }, { lastAt: { $lt: repeatSince } }] },
    { $set: set, $inc: { count: 1 } },
    { upsert: true, returnDocument: 'after' },
  ).lean(),
};

export default reviewAskRepository;
