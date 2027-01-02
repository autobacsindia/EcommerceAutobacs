import mongoose from 'mongoose';
import OrderLifeCycle from '../models/OrderLifeCycle.js';
import { FEEDBACK_MAX_AGE_DAYS } from '../config/lifeCycle.js';

/** Life-cycle records, keyed by order id. Data access only; rules in services/lifeCycle/. */
const MAX_HISTORY = 100;
/** The smallest id an order placed within the feedback window can have: an id starts with its own time. */
const oldestToAsk = () => mongoose.Types.ObjectId.createFromTime(Math.floor(Date.now() / 1000) - FEEDBACK_MAX_AGE_DAYS * 24 * 3600);

const orderLifeCycleRepository = {
  findByOrder: (orderId) => OrderLifeCycle.findById(orderId).lean(),
  /** One page of orders' records, without the history: a single read by _id. */
  forOrders: (orderIds) => (orderIds.length
    ? OrderLifeCycle.find({ _id: { $in: orderIds } }).select('-history').limit(orderIds.length).lean()
    : Promise.resolve([])),
  /**
   * Called, the agreed day reached, and nobody has asked how it went. One page on _id, read
   * from the start of the window only: without it every record ever made is read each time.
   */
  awaitingFeedback: (today, afterId, limit) => OrderLifeCycle.find({
    feedback: null, 'call.handoverDate': { $gt: '', $lte: today }, _id: { $gt: afterId || oldestToAsk() },
  }).sort({ _id: 1 }).limit(limit).select('-history').lean(),
  /**
   * Compare-and-set on `rev` (0 = there was no record). The new record, or null when
   * someone else wrote first.
   */
  save: async (orderId, rev, set, entry) => {
    if (rev === 0) {
      try {
        return (await OrderLifeCycle.create({ _id: orderId, ...set, history: [entry] })).toObject();
      } catch (err) {
        if (err?.code === 11000) return null;
        throw err;
      }
    }
    return OrderLifeCycle.findOneAndUpdate(
      { _id: orderId, rev },
      { $set: set, $inc: { rev: 1 }, $push: { history: { $each: [entry], $slice: -MAX_HISTORY } } },
      { returnDocument: 'after', runValidators: true },
    ).lean();
  },
};

export default orderLifeCycleRepository;
