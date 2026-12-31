import JourneyVisit from '../models/JourneyVisit.js';
import Order from '../models/Order.js';

/** Data access for finished visits (services/journey/*). */
class JourneyVisitRepository {
  /** Saving a visit twice (a job that died half-way) replaces it: still one visit. */
  saveMany(visits) {
    if (!visits.length) return Promise.resolve();
    return JourneyVisit.bulkWrite(
      visits.map((visit) => ({ replaceOne: { filter: { _id: visit._id }, replacement: visit, upsert: true } })),
      { ordered: false },
    );
  }

  /** Keep the anonymous visits, forget who made them. */
  forgetVisitor(visitor) {
    return JourneyVisit.updateMany({ visitor }, { $set: { visitor: null, user: null, returning: false } });
  }

  aggregate(pipeline, { maxTimeMS = 15_000 } = {}) {
    return JourneyVisit.aggregate(pipeline).option({ maxTimeMS, allowDiskUse: true });
  }

  find(filter, projection) { return JourneyVisit.find(filter, projection); }

  /** What became of website orders: Map of id → paymentStatus. */
  async paymentStatusOf(orderIds) {
    if (!orderIds.length) return new Map();
    const rows = await Order.find({ _id: { $in: orderIds }, source: 'web' }, { paymentStatus: 1 }).lean();
    return new Map(rows.map((row) => [String(row._id), row.paymentStatus]));
  }
}

export default new JourneyVisitRepository();
