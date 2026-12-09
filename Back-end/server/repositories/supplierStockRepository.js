import mongoose from 'mongoose';
import SupplierListing from '../models/SupplierListing.js';
import SupplierStockMove from '../models/SupplierStockMove.js';

/**
 * Supplier-side stock (models/SupplierStockMove.js + the counts on
 * SupplierListing). Data access only; every filter starts with the owner.
 *
 * `applyMove` changes the count and writes its history row in ONE transaction,
 * so the history always adds up to the count and a crash leaves neither half.
 */

/** Thrown inside the transaction to abort it with a reason the service maps to an HTTP error. */
export class StockMoveRefused extends Error {
  constructor(code, extra = {}) {
    super(code);
    this.code = code;
    this.extra = extra;
  }
}

const keysetAfter = (after) => (after
  ? { $or: [{ createdAt: { $lt: after.createdAt } }, { createdAt: after.createdAt, _id: { $lt: after.id } }] }
  : {});

const supplierStockRepository = {
  /**
   * plan(listing) → { variantId|null, delta, reason, note } computed from the CURRENT
   * listing read inside the transaction (so "count = 7" is exact under concurrency).
   * Returns { move, listing, replayed }.
   */
  async applyMove(ownerId, listingId, { key, statuses }, plan) {
    const session = await mongoose.startSession();
    let result = null;
    try {
      await session.withTransaction(async () => {
        result = null;
        if (key) {
          const earlier = await SupplierStockMove.findOne({ supplierAccount: ownerId, key }).session(session).lean();
          if (earlier) {
            if (String(earlier.listing) !== String(listingId)) throw new StockMoveRefused('KEY_REUSED');
            const listing = await SupplierListing.findOne({ supplierAccount: ownerId, _id: listingId }).session(session).lean();
            result = { move: earlier, listing, replayed: true };
            return;
          }
        }
        const listing = await SupplierListing.findOne({ supplierAccount: ownerId, _id: listingId }).session(session).lean();
        if (!listing) throw new StockMoveRefused('NOT_FOUND');
        if (!statuses.includes(listing.status)) throw new StockMoveRefused('LOCKED', { status: listing.status });
        const p = plan(listing);
        let qtyAfter;
        let update;
        if (p.variantId) {
          const v = (listing.variants || []).find((x) => String(x._id) === String(p.variantId));
          qtyAfter = v.qty + p.delta;
          update = { $set: { 'variants.$[v].qty': qtyAfter, trackStock: true }, $inc: { stockRev: 1 } };
        } else {
          qtyAfter = (listing.qty || 0) + p.delta;
          update = { $set: { qty: qtyAfter, trackStock: true }, $inc: { stockRev: 1 } };
        }
        if (qtyAfter < 0) throw new StockMoveRefused('NOT_ENOUGH', { have: qtyAfter - p.delta });
        if (p.alert) update.$set = { ...update.$set, stockAlertAt: new Date(), stockAlertState: p.alert };
        const saved = await SupplierListing.findOneAndUpdate(
          { supplierAccount: ownerId, _id: listingId, stockRev: listing.stockRev ?? { $exists: false } },
          update,
          { new: true, session, runValidators: true, ...(p.variantId ? { arrayFilters: [{ 'v._id': p.variantId }] } : {}) },
        ).lean();
        // A concurrent move inside the window: abort; withTransaction retries transient errors only,
        // so surface it and let the caller retry.
        if (!saved) throw new StockMoveRefused('BUSY');
        const [move] = await SupplierStockMove.create([{
          supplierAccount: ownerId,
          listing: listingId,
          variantId: p.variantId || null,
          title: listing.title,
          variantName: p.variantName || '',
          reason: p.reason,
          delta: p.delta,
          qtyAfter,
          note: p.note || '',
          ...(key ? { key } : {}),
        }], { session });
        result = { move: move.toObject(), listing: saved, replayed: false };
      });
    } finally {
      await session.endSession();
    }
    return result;
  },

  /** A new listing with its opening stock and that first history row, together. */
  async createWithOpening(doc, openingQty) {
    const session = await mongoose.startSession();
    let created = null;
    try {
      await session.withTransaction(async () => {
        const [row] = await SupplierListing.create([{ ...doc, qty: openingQty, trackStock: true, stockRev: 1 }], { session });
        await SupplierStockMove.create([{
          supplierAccount: doc.supplierAccount, listing: row._id, title: doc.title, reason: 'opening', delta: openingQty, qtyAfter: openingQty,
        }], { session });
        created = row.toObject();
      });
    } finally {
      await session.endSession();
    }
    return created;
  },

  /** Keyset page of moves, newest first. `listingId` null = all of this supplier's moves. */
  pageMoves: (ownerId, { listingId = null, after = null, limit }) => SupplierStockMove.find({
    supplierAccount: ownerId,
    ...(listingId ? { listing: listingId } : {}),
    ...keysetAfter(after),
  }).sort({ createdAt: -1, _id: -1 }).limit(limit).lean(),

  /**
   * Stock report: what moved in [from, to) for one supplier, in ONE aggregation on
   * `stock_move_owner` (owner + createdAt range). Returns the sum of increases and
   * decreases per reason, and the `top` products that went out as "sold".
   */
  async moveTotals(ownerId, { from, to, top = 10 }) {
    const [r] = await SupplierStockMove.aggregate([
      // aggregate() does not cast: make sure the owner is an ObjectId.
      { $match: { supplierAccount: new mongoose.Types.ObjectId(String(ownerId)), createdAt: { $gte: from, $lt: to } } },
      { $facet: {
        byReason: [{ $group: {
          _id: '$reason',
          up: { $sum: { $cond: [{ $gt: ['$delta', 0] }, '$delta', 0] } },
          down: { $sum: { $cond: [{ $lt: ['$delta', 0] }, { $multiply: ['$delta', -1] }, 0] } },
        } }],
        topSold: [
          { $match: { reason: 'sold' } },
          { $group: { _id: '$listing', title: { $last: '$title' }, qty: { $sum: { $multiply: ['$delta', -1] } } } },
          { $sort: { qty: -1, _id: 1 } },
          { $limit: top },
        ],
      } },
    ]);
    return r || { byReason: [], topSold: [] };
  },

  /** Is this SKU used by another of this supplier's products? */
  findSkuOwner: (ownerId, skuKey, exceptId = null) => SupplierListing.findOne({
    supplierAccount: ownerId, skuKey, ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  }).select('_id title').lean(),
};

export default supplierStockRepository;
