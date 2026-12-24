import OrderExtraCharge from '../models/OrderExtraCharge.js';
import { RECEIVED_DETAILS } from './extraChargeFilters.js';

/** Extra charges on orders. Data access only — the rules live in services/orderExtraChargeService.js. */
const MAX_ROWS_PER_ORDER = 50;

const orderExtraChargeRepository = {
  model: OrderExtraCharge,
  create: async (doc) => (await OrderExtraCharge.create(doc)).toObject(),
  findById: (id, session = null) => OrderExtraCharge.findById(id).session(session).lean(),
  findByOrder: (orderId) => OrderExtraCharge.find({ order: orderId }).sort({ sequence: 1 }).limit(MAX_ROWS_PER_ORDER).lean(),
  /**
   * The extras of a LIST PAGE of orders in one read (index extra_charge_order_sequence).
   * Only the fields the money sum needs; bounded by the page size.
   */
  findMoneyForOrders: (orderIds) => (orderIds.length
    ? OrderExtraCharge.find({ order: { $in: orderIds }, status: { $in: ['awaiting_accounts', 'approved', 'paid'] } })
      // paidVia + received.*: which ones are price changes (in the order total and its GST).
      .select('order amount status refund.status paidVia received.purpose received.gst received.item.lineId')
      .limit(orderIds.length * MAX_ROWS_PER_ORDER).lean()
    : Promise.resolve([])),
  /** An order's "money already received" entries, money fields only (index extra_charge_order_sequence). */
  receivedForOrder: (orderId) => OrderExtraCharge.find({ order: orderId, ...RECEIVED_DETAILS })
    .select('amount status paidVia refund.status received.purpose received.gst received.item').limit(MAX_ROWS_PER_ORDER).lean(),
  /** Is an extra charge on this order still unpaid (waiting for Accounts, or for the customer)? */
  hasUnpaid: async (orderId) => !!(await OrderExtraCharge.exists({ order: orderId, status: { $in: ['awaiting_accounts', 'approved'] } })),
  findByOrderAndKey: (orderId, clientKey) => OrderExtraCharge.findOne({ order: orderId, clientKey }).lean(),
  lastSequence: async (orderId) => (await OrderExtraCharge.findOne({ order: orderId }).sort({ sequence: -1 }).select('sequence').lean())?.sequence || 0,
  countLive: (orderId) => OrderExtraCharge.countDocuments({ order: orderId, status: { $in: ['awaiting_accounts', 'approved', 'paid'] } }),
  // $type: the shape the partial index can serve (measured: a full scan without it).
  findByLinkId: (linkId) => OrderExtraCharge.findOne({ 'links.id': { $eq: linkId, $type: 'string' } }).lean(),
  /** Compare-and-set: returns the new row, or null when someone got there first. */
  transition: (filter, update, options = {}) => OrderExtraCharge.findOneAndUpdate(filter, update, { new: true, ...options }).lean(),
  countAwaitingAccounts: () => OrderExtraCharge.countDocuments({ status: 'awaiting_accounts' }),
  countRefundsDue: () => OrderExtraCharge.countDocuments({ 'refund.status': { $in: ['due', 'failed'], $type: 'string' } }),
  page: (query, { sort, limit }) => OrderExtraCharge.find(query).sort(sort).limit(limit).select('-history').lean(),

  /** Money received and still kept, per date range. Refund due / in progress / done no longer counts. */
  keptMatch: (from, to) => ({
    status: 'paid',
    paidAt: { $gte: from, ...(to ? { $lt: to } : {}) },
    $or: [{ 'refund.status': { $exists: false } }, { 'refund.status': 'failed' }],
  }),
  async sumKept(from, to, maxTimeMS = 5000) {
    const [row] = await OrderExtraCharge.aggregate([
      { $match: this.keptMatch(from, to) },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]).option({ maxTimeMS });
    return row?.total || 0;
  },
  keptByBucket(from, to, unit, maxTimeMS = 5000) {
    return OrderExtraCharge.aggregate([
      { $match: this.keptMatch(from, to) },
      { $group: { _id: { $dateTrunc: { date: '$paidAt', unit } }, total: { $sum: '$amount' } } },
    ]).option({ maxTimeMS });
  },
};

export default orderExtraChargeRepository;
