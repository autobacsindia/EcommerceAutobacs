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
