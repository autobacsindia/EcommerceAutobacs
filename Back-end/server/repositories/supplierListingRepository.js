import mongoose from 'mongoose';
import SupplierListing, { LISTING_STATUS, LISTING_STATUS_VALUES } from '../models/SupplierListing.js';

/**
 * Supplier listings (models/SupplierListing.js). Data access only.
 *
 * EVERY supplier-facing method takes the owner id and puts `supplierAccount`
 * first in the filter — that filter IS the ownership check (another supplier's
 * listing simply does not match → 404, never 403, so ids cannot be probed).
 */
export { LISTING_STATUS, LISTING_STATUS_VALUES };

// The product's stock total as an aggregation expression: the variants' sum when it has
// variants, else its own qty (older rows may miss either field).
const TOTAL_QTY = { $cond: [{ $gt: [{ $size: { $ifNull: ['$variants', []] } }, 0] }, { $sum: '$variants.qty' }, { $ifNull: ['$qty', 0] }] };
const LOW_AT = { $ifNull: ['$lowStockAt', 0] };
// Stock value at the supplier's own cost: each variant at its cost (or the product's).
const VALUE_PAISE = {
  $cond: [
    { $gt: [{ $size: { $ifNull: ['$variants', []] } }, 0] },
    { $sum: { $map: { input: '$variants', as: 'v', in: { $multiply: [{ $ifNull: ['$$v.qty', 0] }, { $ifNull: ['$$v.costPaise', '$costPaise'] }] } } } },
    { $multiply: [{ $ifNull: ['$qty', 0] }, '$costPaise'] },
  ],
};

const STOCK_LIST_STATUSES = LISTING_STATUS_VALUES.filter((s) => s !== LISTING_STATUS.WITHDRAWN);

/** The stock-state filter shared by the supplier's list and procurement's stock list. */
function stockClause(stock) {
  if (stock === 'untracked') return { trackStock: { $ne: true } };
  if (stock === 'low') return { trackStock: true, $expr: { $and: [{ $gt: [TOTAL_QTY, 0] }, { $gt: [LOW_AT, 0] }, { $lte: [TOTAL_QTY, LOW_AT] }] } };
  if (stock === 'out') return { trackStock: true, $expr: { $lte: [TOTAL_QTY, 0] } };
  if (stock === 'ok') return { trackStock: true, $expr: { $and: [{ $gt: [TOTAL_QTY, 0] }, { $or: [{ $lte: [LOW_AT, 0] }, { $gt: [TOTAL_QTY, LOW_AT] }] }] } };
  return null;
}

const supplierListingRepository = {
  /**
   * The dashboard in ONE owner-scoped aggregation: counts by status, stock totals
   * (tracked, not withdrawn) and the 10 lowest-stock products.
   */
  async dashboard(ownerId, { lowList = 10 } = {}) {
    const [r] = await SupplierListing.aggregate([
      // aggregate() does not cast: make sure the owner is an ObjectId.
      { $match: { supplierAccount: new mongoose.Types.ObjectId(String(ownerId)) } },
      { $facet: {
        byStatus: [{ $group: { _id: '$status', n: { $sum: 1 } } }],
        stock: [
          { $match: { trackStock: true, status: { $ne: LISTING_STATUS.WITHDRAWN } } },
          { $project: { total: TOTAL_QTY, lowAt: LOW_AT, value: VALUE_PAISE } },
          { $group: {
            _id: null,
            tracked: { $sum: 1 },
            units: { $sum: '$total' },
            valuePaise: { $sum: '$value' },
            out: { $sum: { $cond: [{ $lte: ['$total', 0] }, 1, 0] } },
            low: { $sum: { $cond: [{ $and: [{ $gt: ['$total', 0] }, { $gt: ['$lowAt', 0] }, { $lte: ['$total', '$lowAt'] }] }, 1, 0] } },
          } },
        ],
        lowest: [
          { $match: { trackStock: true, status: { $ne: LISTING_STATUS.WITHDRAWN } } },
          { $project: { title: 1, sku: 1, total: TOTAL_QTY, lowAt: LOW_AT } },
          { $match: { $expr: { $or: [{ $lte: ['$total', 0] }, { $and: [{ $gt: ['$lowAt', 0] }, { $lte: ['$total', '$lowAt'] }] }] } } },
          { $sort: { total: 1, _id: 1 } },
          { $limit: lowList },
        ],
      } },
    ]);
    return r;
  },

  /**
   * Stock report: the owner's counted (tracked, not withdrawn) products with what
   * each holds, oldest-created first. Owner-prefix scan of one supplier's own rows,
   * capped by `limit` (the caller asks for one more than it shows, to say "more").
   */
  stockRows: (ownerId, limit, session = null) => SupplierListing.find({ supplierAccount: ownerId, trackStock: true, status: { $in: STOCK_LIST_STATUSES } })
    .select('title sku costPaise qty lowStockAt godownStock createdAt variants._id variants.name variants.sku variants.qty variants.costPaise')
    .sort({ _id: 1 })
    .limit(limit)
    .session(session)
    .lean(),

  /** Updates feed: products whose stock crossed into low / out since `since`. */
  stockAlertsSince: (ownerId, since, limit) => SupplierListing.find({ supplierAccount: ownerId, stockAlertAt: { $gte: since } })
    .select('title qty variants.qty lowStockAt trackStock stockAlertAt stockAlertState status')
    .sort({ stockAlertAt: -1 })
    .limit(limit)
    .lean(),

  create: (data) => SupplierListing.create(data),

  findOwned: (ownerId, id) => SupplierListing.findOne({ supplierAccount: ownerId, _id: id }).lean(),
  /** Does any of the owner's products still hold stock at this godown? (rows of 0 are dropped) */
  godownHasStock: (ownerId, godownId) => SupplierListing.exists({ supplierAccount: ownerId, 'godownStock.godown': godownId }),
  /**
   * Units per godown in ONE owner-scoped aggregation: counted, not-withdrawn products'
   * total, and the units at each OTHER godown (main = total − the others).
   */
  async godownUnits(ownerId) {
    const [r] = await SupplierListing.aggregate([
      { $match: { supplierAccount: new mongoose.Types.ObjectId(String(ownerId)), trackStock: true, status: { $ne: LISTING_STATUS.WITHDRAWN } } },
      { $facet: {
        total: [{ $group: { _id: null, units: { $sum: TOTAL_QTY } } }],
        others: [
          { $unwind: '$godownStock' },
          { $group: { _id: '$godownStock.godown', units: { $sum: '$godownStock.qty' } } },
        ],
      } },
    ]);
    return { total: r?.total?.[0]?.units || 0, others: r?.others || [] };
  },
  /** Turn serial numbers on/off — only while the product holds no stock (atomic). */
  setSerialTracked: (ownerId, id, on) => SupplierListing.findOneAndUpdate(
    { supplierAccount: ownerId, _id: id, $expr: { $lte: [TOTAL_QTY, 0] } },
    { $set: { serialTracked: on }, $inc: { stockRev: 1 } },
    { new: true },
  ).lean(),
  /**
   * Scan lookup: the owner's products whose barcode or SKU (product or variant)
   * is exactly `pattern` (an anchored, case-insensitive RegExp). Withdrawn ones
   * are left out. Bounded: a code belongs to one product, so 10 is plenty.
   */
  findByCode: (ownerId, pattern) => SupplierListing.find({
    supplierAccount: ownerId,
    status: { $ne: LISTING_STATUS.WITHDRAWN },
    $or: [{ barcode: pattern }, { sku: pattern }, { 'variants.barcode': pattern }, { 'variants.sku': pattern }],
  }).sort({ updatedAt: -1, _id: -1 }).limit(10).lean(),
  /** Printed labels: just the fields a label shows, of the owner's own listings (≤ 50 ids). */
  labelRows: (ownerId, ids) => SupplierListing.find({ supplierAccount: ownerId, _id: { $in: ids } })
    .select('title sku barcode mrpPaise variants._id variants.name variants.sku variants.barcode')
    .lean(),

  /** Keyset page, newest-updated first. `after` = { updatedAt, id } of the last row seen. */
  /**
   * `search` (an escaped pattern) and `stock` ('low'|'out'|'untracked') narrow the
   * owner's own rows. They cannot use an index past the owner prefix, which is fine
   * for one supplier's own list (hundreds of rows) and is never run across suppliers.
   */
  listOwned: (ownerId, { status = null, after = null, limit, search = null, stock = null }) => {
    const and = [{ supplierAccount: ownerId }];
    if (status) and.push({ status });
    if (search) {
      const re = new RegExp(search, 'i');
      and.push({ $or: [{ title: re }, { sku: re }, { brand: re }, { partNumber: re }, { barcode: re }, { 'variants.sku': re }, { 'variants.barcode': re }] });
    }
    const stockWhere = stockClause(stock);
    if (stockWhere) and.push(stockWhere);
    if (after) {
      and.push({ $or: [
        { updatedAt: { $lt: after.updatedAt } },
        { updatedAt: after.updatedAt, _id: { $lt: after.id } },
      ] });
    }
    return SupplierListing.find(and.length === 1 ? and[0] : { $and: and })
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit)
      .lean();
  },

  /**
   * PROCUREMENT: every supplier's tracked stock (or one supplier's), newest change
   * first, keyset on (updatedAt, _id). Withdrawn products are left out. Rides
   * `listing_tracked_updated` (partial on trackStock true) or, for one supplier,
   * `listing_owner_updated`; the low/out/ok state is a post-filter on that bounded scan.
   */
  trackedStockPage: ({ accountId = null, stock = null, after = null, limit }) => {
    const and = [{ trackStock: true, status: { $in: STOCK_LIST_STATUSES } }];
    if (accountId) and.push({ supplierAccount: accountId });
    const stockWhere = stockClause(stock);
    if (stockWhere) and.push(stockWhere);
    if (after) {
      and.push({ $or: [
        { updatedAt: { $lt: after.updatedAt } },
        { updatedAt: after.updatedAt, _id: { $lt: after.id } },
      ] });
    }
    return SupplierListing.find({ $and: and })
      .select('supplierAccount status title brand sku partNumber costPaise trackStock qty lowStockAt variants.name variants.qty variants.sku updatedAt productId')
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit)
      .lean();
  },

  /** CSV import: this supplier's listings with any of these SKU keys (bounded by the file size). */
  findOwnedBySkuKeys: (ownerId, skuKeys) => SupplierListing.find({ supplierAccount: ownerId, skuKey: { $in: skuKeys } })
    .select('_id title status skuKey variants trackStock qty costPaise gstPct rev').lean(),

  /** Compare-and-set update of an owned listing. null when the filter no longer matches. */
  /**
   * The Updates feed: an owner's listings REVIEWED since `since`. Keyed on reviewedAt,
   * not updatedAt: stock moves touch updatedAt all day and would crowd reviews out.
   * Owner-prefix scan of one supplier's own rows.
   */
  reviewedSince: (ownerId, since, limit) => SupplierListing.find({ supplierAccount: ownerId, reviewedAt: { $gte: since } })
    .select('title status reviewedAt reviewNote')
    .sort({ reviewedAt: -1, _id: -1 })
    .limit(limit)
    .lean(),
  updateOwned: (ownerId, id, where, update) => SupplierListing.findOneAndUpdate(
    { supplierAccount: ownerId, _id: id, ...where },
    update,
    { new: true, runValidators: true },
  ).lean(),

  // Exposed for the optimization pass / tests (explain on the list query).
  model: SupplierListing,
};

export default supplierListingRepository;
