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
  /** The customer's date email: one worker may send these details at a time. `rev` is left alone. */
  claimMessage: async (orderId, hash, now, staleBefore) => !!await OrderInstallerRequest.findOneAndUpdate({
    _id: orderId, 'customerMessage.hash': { $ne: hash },
    $or: [{ 'customerMessage.claimedAt': null }, { 'customerMessage.claimedAt': { $lt: staleBefore } }],
  }, [{ $set: { customerMessage: { $mergeObjects: [{ $ifNull: ['$customerMessage', {}] }, { claimHash: hash, claimedAt: now }] } } }], { updatePipeline: true }).select('_id').lean(),
  releaseMessage: (orderId, hash) => OrderInstallerRequest.updateOne(
    { _id: orderId, 'customerMessage.claimHash': hash }, { $set: { 'customerMessage.claimHash': '', 'customerMessage.claimedAt': null } }),
  messageSent: (orderId, hash, at) => OrderInstallerRequest.updateOne(
    { _id: orderId, 'customerMessage.claimHash': hash },
    { $set: { 'customerMessage.hash': hash, 'customerMessage.at': at, 'customerMessage.claimHash': '', 'customerMessage.claimedAt': null } }),
  /** One bounded page, without the history. */
  page: (query, { sort, limit }) => OrderInstallerRequest.find(query).sort(sort).limit(limit).select('-history -journey.rounds').lean(),
  /** Active records of these orders, only as far as "is the vehicle back": a single read by _id. */
  handovers: (orderIds) => (orderIds.length
    ? OrderInstallerRequest.find({ _id: { $in: orderIds }, status: { $ne: INSTALLER_STATUS.REMOVED } })
      .select('status journey.handover').limit(orderIds.length).lean()
    : Promise.resolve([])),
  /** The markers for one page of an order list: a single read by _id. */
  statusForOrders: (orderIds) => (orderIds.length
    ? OrderInstallerRequest.find({ _id: { $in: orderIds }, status: { $ne: INSTALLER_STATUS.REMOVED } })
      .select('status').limit(orderIds.length).lean()
    : Promise.resolve([])),
};

export default orderInstallerRepository;
