import mongoose from 'mongoose';
import SupplierFeedback from '../models/SupplierFeedback.js';
import Supplier from '../models/Supplier.js';
import Order from '../models/Order.js';
import PaymentRequest from '../models/PaymentRequest.js';
import ReturnRequest from '../models/ReturnRequest.js';
import { CRITERIA_KEYS, LOW_SCORE } from '../utils/supplierFeedback.js';

/**
 * Supplier feedback (models/SupplierFeedback.js). Data access only: who may do what, and
 * what the numbers mean, live in services/supplierFeedbackService.js and utils/supplierFeedback.js.
 */
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const MAX_MS = 5000;
// What purchasesOf needs of an order. No customer details and no selling price.
const ORDER_FIELDS = 'wpId createdAt paidAt listDate status paymentStatus items._id items.name items.variantLabel items.quantity '
  + 'shipments._id shipments.status shipments.lines cancellations.lines cancellations.refund.status refundDetails.status refundDetails.requestedAt '
  + 'preOrder productChanges workflow.enteredAt workflow.lines';
const PAYMENT_STATES = Order.schema.path('paymentStatus').enumValues;

const supplierFeedbackRepository = {
  create: async (doc) => (await SupplierFeedback.create(doc)).toObject(),
  findById: (id) => SupplierFeedback.findById(id).lean(),

  /** Replace the current version, keeping the old one. Null when someone else got there first. */
  correct: (id, rev, set, previous) => SupplierFeedback.findOneAndUpdate(
    { _id: id, rev }, { $set: set, $inc: { rev: 1 }, $push: { history: previous } }, { returnDocument: 'after', runValidators: true }
  ).lean(),

  /** One supplier's feedback, newest first (keysetPage). */
  page: (query, { sort, limit }) => SupplierFeedback.find(query).sort(sort).limit(limit).lean(),

  /** The entries on these orders. */
  forOrders: (orderIds) => (orderIds.length
    ? SupplierFeedback.find({ order: { $in: orderIds } }).select('supplier order score byName at').lean() : []),

  /** Totals per supplier, for ratingView: Map supplier id → totals. `supplierIds` null: every supplier. */
  async totals(supplierIds = null) {
    if (supplierIds && !supplierIds.length) return new Map();
    const rows = await SupplierFeedback.aggregate([
      ...(supplierIds ? [{ $match: { supplier: { $in: supplierIds.map(oid) } } }] : []),
      { $group: {
        _id: '$supplier',
        count: { $sum: 1 },
        scoreSum: { $sum: '$score' },
        lowCount: { $sum: { $cond: [{ $lt: ['$score', LOW_SCORE] }, 1, 0] } },
        problemOrders: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ['$problems', []] } }, 0] }, 1, 0] } },
        lastAt: { $max: '$createdAt' },
        ...Object.fromEntries(CRITERIA_KEYS.flatMap((k) => [
          [`${k}_sum`, { $sum: `$scores.${k}` }],
          [`${k}_count`, { $sum: { $cond: [{ $isNumber: `$scores.${k}` }, 1, 0] } }],
        ])),
      } },
    ]).option({ maxTimeMS: MAX_MS });
    return new Map(rows.map((r) => [String(r._id), {
      count: r.count, scoreSum: r.scoreSum, lowCount: r.lowCount, problemOrders: r.problemOrders, lastAt: r.lastAt,
      criteria: Object.fromEntries(CRITERIA_KEYS.map((k) => [k, { sum: r[`${k}_sum`], count: r[`${k}_count`] }])),
    }]));
  },

  // ── What it is judged against (read only) ─────────────────────────────────────

  suppliers: (query, limit) => Supplier.find(query).select('name nameKey active').sort({ nameKey: 1 }).limit(limit).lean(),

  /** Saved suppliers by id or by name key. */
  findSaved: ({ ids, nameKeys }) => {
    const or = [...(ids.length ? [{ _id: { $in: ids.map(oid) } }] : []), ...(nameKeys.length ? [{ nameKey: { $in: nameKeys } }] : [])];
    return or.length ? Supplier.find({ $or: or }).select('name nameKey active').lean() : [];
  },

  /**
   * Orders procurement worked on, by list date (keysetPage). Every payment state is named
   * so the query rides team_workflow_paid_list_date, whose first key it is.
   */
  ordersPage: (query, { sort, limit }) => Order.find({
    $and: [{ paymentStatus: { $in: PAYMENT_STATES }, 'workflow.enteredAt': { $type: 'date' } }, query],
  }).select(ORDER_FIELDS).sort(sort).limit(limit).maxTimeMS(MAX_MS).lean(),

  findOrder: (id) => Order.findOne({ _id: id, 'workflow.enteredAt': { $type: 'date' } }).select(ORDER_FIELDS).lean(),

  /** What we paid suppliers for these orders. */
  paymentsFor: (orderIds) => (orderIds.length
    ? PaymentRequest.find({ order: { $in: orderIds, $type: 'objectId' }, status: 'paid', kind: 'supplier' })
      .select('order kind status itemIds partId supplier payee.name').lean() : []),

  /** Returns the customer raised on this order: a fact worth seeing before rating. */
  returnsFor: (orderId) => ReturnRequest.find({ order: orderId, status: { $ne: 'cancelled' } })
    .select('items.orderItemId items.reason').limit(20).lean(),
};

export default supplierFeedbackRepository;
