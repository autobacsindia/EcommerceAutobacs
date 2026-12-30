import OrderInstallerRequest, { INSTALLER_STATUS } from '../models/OrderInstallerRequest.js';

/** "Installer needed" records, keyed by order id. Data access only; rules in services/orderInstallerService.js. */
const MAX_HISTORY = 100;

const orderInstallerRepository = {
  model: OrderInstallerRequest,
  findByOrder: (orderId) => OrderInstallerRequest.findById(orderId).lean(),
  /** Throws E11000 when the order already has a record. */
  create: async (doc) => (await OrderInstallerRequest.create(doc)).toObject(),
  /** Compare-and-set on `rev`: the new record, or null when someone changed it first. */
  update: (orderId, rev, set, entry) => OrderInstallerRequest.findOneAndUpdate(
    { _id: orderId, rev },
    { $set: set, $inc: { rev: 1 }, $push: { history: { $each: [entry], $slice: -MAX_HISTORY } } },
    { returnDocument: 'after', runValidators: true },
  ).lean(),
  /** One bounded page, without the history. */
  page: (query, { sort, limit }) => OrderInstallerRequest.find(query).sort(sort).limit(limit).select('-history -journey.rounds').lean(),
  /** The markers for one page of an order list: a single read by _id. */
  statusForOrders: (orderIds) => (orderIds.length
    ? OrderInstallerRequest.find({ _id: { $in: orderIds }, status: { $ne: INSTALLER_STATUS.REMOVED } })
      .select('status').limit(orderIds.length).lean()
    : Promise.resolve([])),
};

export default orderInstallerRepository;
