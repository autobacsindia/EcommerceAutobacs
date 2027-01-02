import Category from '../models/Category.js';
import JourneyDay from '../models/JourneyDay.js';
import JourneyVisit from '../models/JourneyVisit.js';
import Lead from '../models/Lead.js';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import User from '../models/User.js';
import { VISIT_TYPE, VISIT_TYPES } from '../config/journey.js';

/** Refunded later was still a sale on the day. */
const PAID_STATUSES = ['paid', 'refunded'];
/** A payment this close to their last visit settles it. */
const PAID_NEAR_MS = 24 * 60 * 60 * 1000;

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

  /**
   * Newest first, after the visit `after` (keyset). Sorted in memory on purpose: the date
   * range keeps it small, and only `limit` rows are ever held.
   */
  async listVisits({ match, after, limit }) {
    const all = [match, { steps: { $exists: true } }];
    if (after) {
      const last = await JourneyVisit.findById(after, { start: 1, day: 1 }).lean();
      if (!last) return [];
      all.push({ day: { $lte: last.day } }, { $or: [{ start: { $lt: last.start } }, { start: last.start, _id: { $lt: after } }] });
    }
    return JourneyVisit.find({ $and: all }, {
      start: 1, seconds: 1, device: 1, source: 1, type: 1, exitArea: 1, reason: 1, steps: 1,
    }).sort({ start: -1, _id: -1 }).limit(limit).lean().maxTimeMS(10_000);
  }

  /** What became of website orders: Map of id → paymentStatus. */
  async paymentStatusOf(orderIds) {
    if (!orderIds.length) return new Map();
    const rows = await Order.find({ _id: { $in: orderIds }, source: 'web' }, { paymentStatus: 1 }).lean();
    return new Map(rows.map((row) => [String(row._id), row.paymentStatus]));
  }

  /** Website orders in our own books, whatever was recorded about the visit. */
  async webOrders({ from, to }) {
    const [row] = await Order.aggregate([
      { $match: { source: 'web', createdAt: { $gte: from, $lt: to } } },
      { $group: { _id: null, placed: { $sum: 1 }, paid: { $sum: { $cond: [{ $in: ['$paymentStatus', PAID_STATUSES] }, 1, 0] } } } },
    ]).option({ maxTimeMS: 10_000 });
    return { placed: row?.placed ?? 0, paid: row?.paid ?? 0 };
  }

  async productNames(ids) {
    const rows = await Product.find({ _id: { $in: ids } }, { name: 1, slug: 1 }).lean();
    return new Map(rows.map((p) => [String(p._id), { name: p.name, slug: p.slug }]));
  }

  /** Every category, for names and for what sits under what. A few hundred. */
  allCategories() {
    return Category.find({}, { name: 1, parent: 1, isActive: 1 }).lean();
  }

  async productIdsIn(categoryIds) {
    return (await Product.find({ categories: { $in: categoryIds } }, { _id: 1 }).lean()).map((p) => p._id);
  }

  productCards(ids) {
    return Product.find({ _id: { $in: ids } }, { name: 1, slug: 1, price: 1, stock: 1, isActive: 1, categories: 1, images: { $slice: 1 } }).lean();
  }

  /** Paid orders per product from the order book: on the website, and entered by our team. */
  async paidOrdersByProduct({ from, to }) {
    const rows = await Order.aggregate([
      { $match: { paymentStatus: { $in: PAID_STATUSES }, createdAt: { $gte: from, $lt: to } } },
      { $project: { web: { $eq: ['$source', 'web'] }, product: { $setUnion: ['$items.product', []] } } },
      { $unwind: '$product' },
      { $group: { _id: '$product', web: { $sum: { $cond: ['$web', 1, 0] } }, team: { $sum: { $cond: ['$web', 0, 1] } } } },
    ]).option({ maxTimeMS: 10_000 });
    return new Map(rows.map((r) => [String(r._id), { web: r.web, team: r.team }]));
  }

  saveDay(day, report) {
    return JourneyDay.replaceOne({ _id: day }, { _id: day, report, savedAt: new Date() }, { upsert: true });
  }

  savedDays(from, to) {
    return JourneyDay.find(
      { _id: { $gte: from, $lte: to } },
      { 'report.totals': 1, 'report.orders': 1 },
    ).sort({ _id: 1 }).lean();
  }

  /**
   * People who agreed to be remembered, logged in, got to a cart or further, and have not
   * paid for a website order since. One row each, newest visit first.
   */
  async unfinishedCustomers({ since, type, limit }) {
    const rows = await JourneyVisit.aggregate([
      { $match: { day: { $gte: since }, user: { $ne: null } } },
      { $sort: { end: -1 } },
      { $group: {
        _id: '$user', visits: { $sum: 1 }, type: { $max: '$type' }, last: { $first: '$end' },
        carted: { $push: '$leftInCart' }, contacted: { $max: '$contacted' }, problems: { $push: '$problems' },
      } },
      { $match: { type: type ?? { $gte: VISIT_TYPE.cart_left, $lt: VISIT_TYPE.converted } } },
      { $sort: { last: -1, _id: 1 } },
      { $limit: limit },
    ]).option({ maxTimeMS: 10_000 });
    const ids = rows.map((r) => r._id);
    const [users, leads, orders] = await Promise.all([
      User.find({ _id: { $in: ids }, role: 'customer' }, { name: 1 }).lean(),
      Lead.find({ linkedUser: { $in: ids } }, { linkedUser: 1, status: 1, assignedRep: 1 }).lean().maxTimeMS(10_000),
      Order.aggregate([
        { $match: { user: { $in: ids }, paymentStatus: { $in: PAID_STATUSES } } },
        { $group: { _id: '$user', last: { $max: '$createdAt' } } },
      ]).option({ maxTimeMS: 10_000 }),
    ]);
    const by = (list, key) => new Map(list.map((x) => [String(x[key]), x]));
    const [user, lead, paid] = [by(users, '_id'), by(leads, 'linkedUser'), by(orders, '_id')];
    const open = rows.filter((r) => user.has(String(r._id)) && !(paid.get(String(r._id))?.last >= new Date(r.last.getTime() - PAID_NEAR_MS)));
    const products = open.map((r) => [...new Set(r.carted.flat().map(String))].slice(0, 3));
    const names = await this.productNames(products.flat());
    return open.map((r, i) => ({
      id: String(r._id),
      name: user.get(String(r._id)).name,
      type: VISIT_TYPES[r.type],
      visits: r.visits,
      last: r.last,
      products: products[i].map((id) => names.get(id)?.name).filter(Boolean),
      problems: r.problems.flat().map(({ kind, code, technical }) => ({ kind, code, technical })).slice(0, 3),
      contacted: r.contacted,
      lead: lead.has(String(r._id)) ? { status: lead.get(String(r._id)).status, taken: !!lead.get(String(r._id)).assignedRep } : null,
    }));
  }
}

export default new JourneyVisitRepository();
