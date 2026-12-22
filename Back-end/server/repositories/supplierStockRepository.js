import mongoose from 'mongoose';
import SupplierListing, { LISTING_STATUS } from '../models/SupplierListing.js';
import SupplierStockMove from '../models/SupplierStockMove.js';
import SupplierSerial from '../models/SupplierSerial.js';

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

/** What one unit costs from this supplier: the variant's own price, else the product's. */
const unitCost = (l, variantId = null) => (variantId ? (l.variants || []).find((v) => String(v._id) === String(variantId))?.costPaise : null) ?? l.costPaise ?? 0;

const supplierStockRepository = {
  /**
   * plan(listing, session) → { variantId|null, variantName, delta, reason, note, alert,
   * godownStock?, godown, toGodown, qty, serials?, commit? } computed from the CURRENT
   * listing read inside the transaction (so "count = 7" is exact under concurrency).
   * `godownStock` (when given) replaces the per-godown rows; `commit(session)` writes the
   * serial changes — both in the same transaction as the count and the history row.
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
        const p = await plan(listing, session);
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
        if (p.godownStock) update.$set = { ...update.$set, godownStock: p.godownStock };
        const saved = await SupplierListing.findOneAndUpdate(
          { supplierAccount: ownerId, _id: listingId, stockRev: listing.stockRev ?? { $exists: false } },
          update,
          { new: true, session, runValidators: true, ...(p.variantId ? { arrayFilters: [{ 'v._id': p.variantId }] } : {}) },
        ).lean();
        // A concurrent move inside the window: abort; withTransaction retries transient errors only,
        // so surface it and let the caller retry.
        if (!saved) throw new StockMoveRefused('BUSY');
        if (p.commit) await p.commit(session);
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
          godown: p.godown || null,
          toGodown: p.toGodown || null,
          qty: p.qty ?? null,
          unitCostPaise: unitCost(listing, p.variantId),
          ...(p.alert ? { alert: p.alert } : {}),
          ...(p.take ? { take: p.take } : {}),
          ...(p.serials?.length ? { serials: p.serials } : {}),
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
          supplierAccount: doc.supplierAccount, listing: row._id, title: doc.title, reason: 'opening', delta: openingQty, qtyAfter: openingQty, unitCostPaise: unitCost(doc),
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

  /**
   * Sales insights, in ONE aggregation on `stock_move_owner` (or `stock_move_listing`
   * for one product): units per product/variant and per India day in [start, end), and
   * the units sold in the period just before ([before, start)). `unpriced` = units on
   * moves from before the unit price was kept.
   */
  async salesBetween(ownerId, { before, start, end, listingId = null }) {
    const units = { $cond: [{ $eq: ['$reason', 'sold'] }, { $multiply: ['$delta', -1] }, 0] };
    const inPeriod = { $match: { createdAt: { $gte: start } } };
    const [r] = await SupplierStockMove.aggregate([
      { $match: {
        supplierAccount: new mongoose.Types.ObjectId(String(ownerId)),
        ...(listingId ? { listing: new mongoose.Types.ObjectId(String(listingId)) } : {}),
        createdAt: { $gte: before, $lt: end },
        reason: { $in: ['sold', 'returned'] },
      } },
      { $facet: {
        products: [inPeriod, { $group: {
          _id: { listing: '$listing', variantId: '$variantId' },
          title: { $last: '$title' },
          units: { $sum: units },
          returned: { $sum: { $cond: [{ $eq: ['$reason', 'returned'] }, '$delta', 0] } },
          valuePaise: { $sum: { $multiply: [units, { $ifNull: ['$unitCostPaise', 0] }] } },
          unpriced: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$unitCostPaise', null] }, null] }, units, 0] } },
        } }],
        daily: [inPeriod, { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Asia/Kolkata' } }, units: { $sum: units } } }],
        previous: [{ $match: { createdAt: { $lt: start } } }, { $group: { _id: null, units: { $sum: units } } }],
      } },
    ]);
    return { products: r?.products || [], daily: r?.daily || [], previous: r?.previous?.[0]?.units || 0 };
  },

  // ── serial numbers (inside a move's transaction: pass its session) ─────────
  serialsByKeys: (ownerId, keys, session) => SupplierSerial.find({ supplierAccount: ownerId, serialKey: { $in: keys } }).session(session).lean(),
  /** In-stock serials of one product/variant at one godown (null = main). */
  serialsInStock: (ownerId, listingId, variantId, godown, session) => SupplierSerial.find({
    supplierAccount: ownerId, listing: listingId, status: 'in_stock', variantId: variantId || null, godown: godown || null,
  }).session(session).lean(),
  insertSerials: (docs, session) => (docs.length ? SupplierSerial.insertMany(docs, { session, ordered: true }) : null),
  /** ops: [{ id, set }] — one updateOne per serial (≤ 500 per move). */
  async updateSerials(ownerId, ops, session) {
    if (!ops.length) return;
    await SupplierSerial.bulkWrite(ops.map((o) => ({
      updateOne: { filter: { supplierAccount: ownerId, _id: o.id }, update: { $set: o.set } },
    })), { session, ordered: true });
  },

  /** One serial by its key (the lookup: index supplier_serial_key). */
  findSerial: (ownerId, key) => SupplierSerial.findOne({ supplierAccount: ownerId, serialKey: key }).lean(),
  // ── unit labels (always the owner's own; oldest first, bounded by the caller) ──
  findMove: (ownerId, moveId) => SupplierStockMove.findOne({ supplierAccount: ownerId, _id: moveId }).select('listing serials').lean(),
  unitsByKeys: (ownerId, keys) => SupplierSerial.find({ supplierAccount: ownerId, serialKey: { $in: keys } })
    .select('serial listing variantId').sort({ _id: 1 }).lean(),
  unitsByIds: (ownerId, ids) => SupplierSerial.find({ supplierAccount: ownerId, _id: { $in: ids } })
    .select('serial listing variantId').sort({ _id: 1 }).lean(),
  unitsInStock: (ownerId, listingId, limit) => SupplierSerial.find({ supplierAccount: ownerId, listing: listingId, status: 'in_stock' })
    .select('serial listing variantId').sort({ _id: 1 }).limit(limit).lean(),
  /** The moves a serial was part of, newest first (index stock_move_serial). */
  serialHistory: (ownerId, key, limit) => SupplierStockMove.find({ supplierAccount: ownerId, serials: key })
    .sort({ createdAt: -1 }).limit(limit).select('reason delta godown toGodown createdAt note').lean(),
  /** A product's serials in one status, keyset on _id (index supplier_serial_listing). */
  pageSerials: (ownerId, listingId, status, afterId, limit) => SupplierSerial.find({
    supplierAccount: ownerId, listing: listingId, status, ...(afterId ? { _id: { $gt: afterId } } : {}),
  }).sort({ _id: 1 }).limit(limit).lean(),

  /** Is this SKU used by another of this supplier's products? */
  findSkuOwner: (ownerId, skuKey, exceptId = null) => SupplierListing.findOne({
    supplierAccount: ownerId, skuKey, ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  }).select('_id title').lean(),
  /**
   * Another of the owner's products already using one of these barcodes (product
   * or variant). `patterns` are anchored, case-insensitive RegExps. Owner prefix
   * of the listing indexes; one supplier's own rows only.
   */
  findBarcodeOwner: (ownerId, patterns, exceptId = null) => SupplierListing.findOne({
    supplierAccount: ownerId,
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    status: { $ne: LISTING_STATUS.WITHDRAWN }, // re-adding a withdrawn product keeps its barcode
    $or: [{ barcode: { $in: patterns } }, { 'variants.barcode': { $in: patterns } }],
  }).select('_id title barcode variants.barcode').lean(),
};

export default supplierStockRepository;
