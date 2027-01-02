import OrderLifeCycle from '../models/OrderLifeCycle.js';

/** Life-cycle records, keyed by order id. Data access only; rules in services/lifeCycle/. */
const MAX_HISTORY = 100;

const orderLifeCycleRepository = {
  findByOrder: (orderId) => OrderLifeCycle.findById(orderId).lean(),
  /** One page of orders' records, without the history: a single read by _id. */
  forOrders: (orderIds) => (orderIds.length
    ? OrderLifeCycle.find({ _id: { $in: orderIds } }).select('-history').limit(orderIds.length).lean()
    : Promise.resolve([])),
  /**
   * Called, the agreed day reached, and nobody has asked how it went. One page on _id,
   * which every record has; the rows left after the filter are the few still open.
   */
  awaitingFeedback: (today, afterId, limit) => OrderLifeCycle.find({
    feedback: null, 'call.handoverDate': { $gt: '', $lte: today }, ...(afterId ? { _id: { $gt: afterId } } : {}),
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
