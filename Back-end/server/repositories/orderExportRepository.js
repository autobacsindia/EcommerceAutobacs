/**
 * Reads for the order export (services/orderExportService.js). Every read is
 * lean and projected; the related-record reads take one batch of order ids at a
 * time, so each export batch costs one query per collection.
 */

import Order from '../models/Order.js';
import User from '../models/User.js';
import Payment from '../models/Payment.js';
import OrderExtraCharge from '../models/OrderExtraCharge.js';
import ReturnRequest from '../models/ReturnRequest.js';
import userRepository from './userRepository.js';

/** Extras that still stand: asked, approved or paid (never rejected / cancelled / voided). */
const LIVE_EXTRA_STATUSES = ['awaiting_accounts', 'approved', 'paid'];

const orderExportRepository = {
  /** Every value of Order.status — lets a date-range query use { status, createdAt }. */
  orderStatuses: () => Order.schema.path('status').enumValues,

  exists: async (query) => Boolean(await Order.exists(query)),

  /** Account ids for a search word (the word is regex-escaped there). */
  customerIds: (word, opts) => userRepository.findIdsByNameOrEmail(word, opts),

  /**
   * One cursor in date order (creation by default), on the named index when given. allowDiskUse only
   * matters for the unhinted fallback; a hinted read never sorts in memory.
   */
  cursor: (query, fields, batchSize, hint = null, sortBy = 'createdAt') => {
    const q = Order.find(query).select(fields).sort({ [sortBy]: 1 }).lean().batchSize(batchSize).allowDiskUse(true);
    return (hint ? q.hint(hint) : q).cursor();
  },

  usersByIds: (ids) => (ids.length ? User.find({ _id: { $in: ids } }).select('name email phone').lean() : Promise.resolve([])),

  paymentsByIds: (ids) => (ids.length ? Payment.find({ _id: { $in: ids } }).select('paymentMethod gatewayPaymentId').lean() : Promise.resolve([])),

  // Index extra_charge_order_sequence serves { order, sequence }.
  liveExtrasForOrders: (orderIds) => (orderIds.length
    ? OrderExtraCharge.find({ order: { $in: orderIds }, status: { $in: LIVE_EXTRA_STATUSES } })
      .select('order sequence amount reason status paidVia paidAt refund.status')
      .sort({ order: 1, sequence: 1 })
      .lean()
    : Promise.resolve([])),

  returnsForOrders: (orderIds) => (orderIds.length
    ? ReturnRequest.find({ order: { $in: orderIds } })
      .select('order status createdAt refund.finalAmount refund.status refund.completedAt refund.paidAt')
      .sort({ createdAt: 1 })
      .lean()
    : Promise.resolve([])),
};

export default orderExportRepository;
