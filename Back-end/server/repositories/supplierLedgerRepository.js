import mongoose from 'mongoose';
import SupplierLedgerEntry, { LEDGER_SIGN, OWES_MORE_KINDS, REFUND_METHODS } from '../models/SupplierLedgerEntry.js';

export { LEDGER_SIGN, REFUND_METHODS };
import Supplier from '../models/Supplier.js';
import Order from '../models/Order.js';
import Product from '../models/Product.js';

/**
 * Supplier credit rows (models/SupplierLedgerEntry.js). Data access only — the
 * money rules and who may do what live in services/supplierLedgerService.js.
 */
const toId = (v) => (v instanceof mongoose.Types.ObjectId ? v : new mongoose.Types.ObjectId(String(v)));

/** Σ signed amounts of APPROVED rows, per currency. */
const BALANCE_STAGES = [
  {
    $group: {
      _id: '$currency',
      owedPaise: {
        $sum: {
          $cond: [
            { $eq: ['$status', 'approved'] },
            { $cond: [{ $in: ['$kind', OWES_MORE_KINDS] }, '$amountPaise', { $multiply: ['$amountPaise', -1] }] },
            0,
          ],
        },
      },
      // Waiting for accounts: claims and repayments not yet approved (signed the same way).
      pendingPaise: {
        $sum: {
          $cond: [
            { $eq: ['$status', 'pending'] },
            { $cond: [{ $in: ['$kind', OWES_MORE_KINDS] }, '$amountPaise', { $multiply: ['$amountPaise', -1] }] },
            0,
          ],
        },
      },
    },
  },
];

const supplierLedgerRepository = {
  /** A waiting or approved entry with any of these reference spellings (the slip reader's duplicate check). */
  findLiveByReference: (spellings, excludeId = null) => SupplierLedgerEntry.findOne({
    reference: { $in: spellings }, status: { $in: ['pending', 'approved'] }, ...(excludeId && { _id: { $ne: excludeId } }),
  }).select('paymentRequestNumber supplierName').lean(),
  create: async (doc, session = null) => (await SupplierLedgerEntry.create([doc], { session }))[0].toObject(),
  findById: (id, session = null) => SupplierLedgerEntry.findById(id).session(session).lean(),
  findByKey: (key, session = null) => SupplierLedgerEntry.findOne({ key }).session(session).lean(),

  /** A supplier's balance per currency → [{ _id: currency, owedPaise, pendingPaise }]. Served by supplier_ledger_supplier. */
  balances: (supplierId, session = null) => SupplierLedgerEntry.aggregate([
    { $match: { supplier: toId(supplierId), status: { $in: ['approved', 'pending'] } } },
    ...BALANCE_STAGES,
  ]).session(session),

  /** Balances for several suppliers at once (a directory page) → [{ _id: { supplier, currency }, … }]. */
  balancesFor: (supplierIds) => SupplierLedgerEntry.aggregate([
    { $match: { supplier: { $in: supplierIds.map(toId) }, status: { $in: ['approved', 'pending'] } } },
    { $group: { ...BALANCE_STAGES[0].$group, _id: { supplier: '$supplier', currency: '$currency' } } },
  ]),

  /** Every supplier with anything owed or waiting, biggest first. Bounded by `limit`. */
  owing: (limit) => SupplierLedgerEntry.aggregate([
    { $match: { status: { $in: ['approved', 'pending'] } } },
    { $group: { ...BALANCE_STAGES[0].$group, _id: { supplier: '$supplier', currency: '$currency' }, supplierName: { $last: '$supplierName' } } },
    { $match: { $or: [{ owedPaise: { $ne: 0 } }, { pendingPaise: { $ne: 0 } }] } },
    { $sort: { owedPaise: -1 } },
    { $limit: limit },
  ]).option({ maxTimeMS: 5000 }),

  /** Keyset page: `query` already carries the "after the cursor" clause. */
  page: (query, { sort, limit }) => SupplierLedgerEntry.find(query).sort(sort).limit(limit).lean(),

  /** The live (pending / approved) claim on each of these payments. */
  claimsFor: (requestIds) => SupplierLedgerEntry.find({
    paymentRequest: { $in: requestIds, $type: 'objectId' }, kind: 'refund_due', status: { $in: ['pending', 'approved'] },
  }).select('paymentRequest status amountPaise currency').lean(),

  /**
   * The refunds recorded against these payments ("Supplier refunded" on the order),
   * every status — a declined one shows why, so procurement can raise it again.
   * Rides supplier_ledger_request ({ paymentRequest, kind }).
   */
  refundsFor: (requestIds, session = null) => SupplierLedgerEntry.find({
    paymentRequest: { $in: requestIds, $type: 'objectId' }, kind: 'repaid',
  }).select('-history -edits').sort({ createdAt: 1, _id: 1 }).limit(200).session(session).lean(),

  /** The live claim on one payment (pending or approved). */
  claimFor: (requestId, session = null) => SupplierLedgerEntry.findOne({
    paymentRequest: toId(requestId), kind: 'refund_due', status: { $in: ['pending', 'approved'] },
  }).session(session).lean(),

  /**
   * The live (pending / approved) corrections of these rows, one supplier's or a page's.
   * `supplier` first, so it rides supplier_ledger_supplier (no new index).
   */
  correctionsFor: (supplierIds, entryIds, session = null) => SupplierLedgerEntry.find({
    supplier: { $in: supplierIds.map(toId) }, correctionOf: { $in: entryIds.map(toId) }, status: { $in: ['pending', 'approved'] },
  }).select('correctionOf kind status amountPaise').session(session).lean(),

  /** Compare-and-set on a filter (status, rev, …): the update, or null when it had already moved. */
  updateWhere: (filter, update, session = null) => SupplierLedgerEntry.findOneAndUpdate(filter, update, { new: true, session }).lean(),

  /** Compare-and-set on status: `from` → the update. Null when it had already moved. */
  decide: (id, from, update, session = null) => SupplierLedgerEntry.findOneAndUpdate(
    { _id: id, status: { $in: from } }, update, { new: true, session },
  ).lean(),

  /**
   * Take the supplier's lock inside a transaction: a write to the supplier, so a
   * second transaction changing the same supplier's credit conflicts and is retried
   * (withTransaction) — and then sees this one's rows. Null when there is no such supplier.
   */
  lockSupplier: (supplierId, session) => Supplier.findOneAndUpdate(
    { _id: supplierId }, { $inc: { ledgerSeq: 1 } }, { new: true, session, projection: { name: 1, ledgerSeq: 1 } },
  ).lean(),

  /**
   * An order's supplier credit — rows tied to one of its payments (`order`) or naming it
   * (`link.order`). The `$type` lets each branch ride its partial index
   * (supplier_ledger_order / supplier_ledger_link_order).
   */
  orderQuery: (orderId) => ({
    $or: [
      { order: { $eq: toId(orderId), $type: 'objectId' } },
      { 'link.order': { $eq: toId(orderId), $type: 'objectId' } },
    ],
  }),
  /** A product's supplier credit (supplier_ledger_link_product). */
  productQuery: (productId) => ({ 'link.products.product': { $eq: toId(productId), $type: 'objectId' } }),

  /** The order a credit names: only what its number needs. Null when there is none. */
  findOrderRef: (orderId) => Order.findById(orderId).select('_id wpId').lean(),
  /** The products a credit names — deleted ones too (an old credit may be about one). */
  findProductRefs: (productIds) => Product.find({ _id: { $in: productIds.map(toId) } })
    .setOptions({ includeDeleted: true }).select('_id name sku').limit(productIds.length).lean(),
  /** One product's name (the product page's heading for its credit). */
  findProductName: (productId) => Product.findById(productId).setOptions({ includeDeleted: true }).select('_id name').lean(),

  inTransaction: async (fn) => {
    const session = await mongoose.startSession();
    try {
      let out;
      await session.withTransaction(async () => { out = await fn(session); });
      return out;
    } finally {
      await session.endSession();
    }
  },
};

export default supplierLedgerRepository;
