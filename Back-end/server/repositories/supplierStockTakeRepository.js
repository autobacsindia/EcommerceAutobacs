import mongoose from 'mongoose';
import SupplierStockTake from '../models/SupplierStockTake.js';
import SupplierStockMove from '../models/SupplierStockMove.js';

/** Stock takes (models/SupplierStockTake.js). Data access only; every filter starts with the owner. */
const oid = (v) => new mongoose.Types.ObjectId(String(v)); // aggregate() does not cast
// `$type` is what lets MongoDB use the partial index stock_move_take; without it, it reads every move.
export const ofTake = (ownerId, takeId) => ({ $match: { supplierAccount: oid(ownerId), take: { $eq: oid(takeId), $type: 'objectId' } } });
const byProduct = { listing: '$listing', variantId: '$variantId' };

const supplierStockTakeRepository = {
  find: (ownerId, id) => SupplierStockTake.findOne({ supplierAccount: ownerId, _id: id }).lean(),

  /** The godown's open take, made if there is none. Two starts at once end up with one (stock_take_one_open). */
  async openOrCreate(ownerId, godown) {
    const filter = { supplierAccount: ownerId, godown: godown || null, status: 'open' };
    const open = await SupplierStockTake.findOne(filter).lean();
    if (open) return { take: open, created: false };
    try {
      const take = await SupplierStockTake.create({ supplierAccount: ownerId, godown: godown || null });
      return { take: take.toObject(), created: true };
    } catch (err) {
      if (err?.code !== 11000) throw err;
      return { take: await SupplierStockTake.findOne(filter).lean(), created: false };
    }
  },

  page: (ownerId, afterId, limit) => SupplierStockTake.find({ supplierAccount: ownerId, ...(afterId ? { _id: { $lt: afterId } } : {}) })
    .select('-notCounted').sort({ _id: -1 }).limit(limit).lean(),

  /** Inside a count's transaction: +1 on the OPEN take for this godown, or null (finished / other godown / not theirs). */
  addCount: (ownerId, takeId, godown, session) => SupplierStockTake.findOneAndUpdate(
    { _id: takeId, supplierAccount: ownerId, godown: godown || null, status: 'open' }, { $inc: { counts: 1 } }, { new: true, session },
  ).select('_id').lean(),

  /** Close an open take with what `snapshot(take, session)` returns, in one transaction. Already finished: as it is. */
  async finish(ownerId, takeId, snapshot) {
    const session = await mongoose.startSession();
    let out = null;
    try {
      await session.withTransaction(async () => {
        const filter = { _id: takeId, supplierAccount: ownerId };
        // The write comes first: a count saved at this moment conflicts and one of the two runs again.
        const open = await SupplierStockTake.findOneAndUpdate({ ...filter, status: 'open' }, { $set: { status: 'finished', finishedAt: new Date() } }, { new: true, session }).lean();
        if (!open) {
          out = await SupplierStockTake.findOne(filter).session(session).lean();
          return;
        }
        out = await SupplierStockTake.findOneAndUpdate(filter, { $set: await snapshot(open, session) }, { new: true, session }).lean();
      });
    } finally {
      await session.endSession();
    }
    return out;
  },

  /**
   * The take's counts per product (index stock_move_take): the last count, the summed
   * difference and its value at the cost of the day. Totals cover every product, `rows`
   * the `limit` biggest differences.
   */
  async variance(ownerId, takeId, limit, session = null) {
    const [r] = await SupplierStockMove.aggregate([
      ofTake(ownerId, takeId),
      { $sort: { createdAt: 1, _id: 1 } },
      { $group: {
        _id: byProduct, title: { $last: '$title' }, variantName: { $last: '$variantName' }, counted: { $last: '$qty' }, at: { $last: '$createdAt' },
        diff: { $sum: '$delta' }, diffPaise: { $sum: { $multiply: ['$delta', { $ifNull: ['$unitCostPaise', 0] }] } },
      } },
      { $facet: {
        rows: [{ $addFields: { size: { $abs: '$diff' } } }, { $sort: { size: -1, title: 1, _id: 1 } }, { $limit: limit }],
        totals: [{ $group: {
          _id: null, products: { $sum: 1 }, counted: { $sum: '$counted' },
          found: { $sum: { $max: ['$diff', 0] } }, missing: { $sum: { $max: [{ $multiply: ['$diff', -1] }, 0] } },
          foundPaise: { $sum: { $max: ['$diffPaise', 0] } }, missingPaise: { $sum: { $max: [{ $multiply: ['$diffPaise', -1] }, 0] } },
        } }],
      } },
    ]).session(session);
    return { rows: r?.rows || [], totals: r?.totals?.[0] || null };
  },

  /** Which products / variants have a count in this take. */
  countedKeys: (ownerId, takeId, session = null) => SupplierStockMove.aggregate([
    ofTake(ownerId, takeId), { $group: { _id: byProduct } },
  ]).session(session),
};

export default supplierStockTakeRepository;
