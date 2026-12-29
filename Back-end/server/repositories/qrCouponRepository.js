import QrCampaign from '../models/QrCampaign.js';
import QrRegistration from '../models/QrRegistration.js';
import QrScanDay from '../models/QrScanDay.js';
import Coupon from '../models/Coupon.js';

/** Data access for QR coupon campaigns. Decisions live in services/qrCouponService.js. */
class QrCouponRepository {
  // ── Campaigns ──
  createCampaign(doc) { return QrCampaign.create(doc); }

  findCampaigns() { return QrCampaign.find().sort({ _id: -1 }).limit(200).lean(); }

  findCampaign(id) { return QrCampaign.findById(id).lean(); }

  findCampaignBySlug(slug) { return QrCampaign.findOne({ slug }).lean(); }

  /**
   * Live campaigns allowed on the home page, newest first. One whose QR was pointed at
   * another page is left out: its coupon page is not where staff want people.
   */
  findHomeCampaigns() {
    return QrCampaign.find({ status: 'live', showOnHome: { $ne: false }, destination: null })
      .select('slug status startsAt endsAt maxCoupons').sort({ _id: -1 }).limit(10).lean();
  }

  updateCampaign(id, set) {
    return QrCampaign.findByIdAndUpdate(id, { $set: set }, { new: true, runValidators: true }).lean();
  }

  /** Just the kill switch, for the pricing path. */
  campaignStatus(id, session = null) {
    return QrCampaign.findById(id).select('status').session(session).lean();
  }

  // ── Registrations ──
  async createRegistration(doc, session) {
    const [row] = await QrRegistration.create([doc], { session });
    return row;
  }

  findRegistration(query) { return QrRegistration.findOne(query).lean(); }

  findRegistrationsByIds(ids) {
    return ids.length ? QrRegistration.find({ _id: { $in: ids } }).limit(ids.length).lean() : Promise.resolve([]);
  }

  countRegistrations(query) { return QrRegistration.countDocuments(query); }

  /** One page, newest first. Returns one extra row when there is another page. */
  pageRegistrations(query, size) {
    return QrRegistration.find(query).sort({ _id: -1 }).limit(size + 1).lean();
  }

  /** Remember which order used the coupon — inside the order's own transaction. */
  linkOrder(couponId, orderId, discount, session) {
    return QrRegistration.updateOne({ coupon: couponId }, { $set: { order: orderId, discount } }, { session });
  }

  /** Coupon codes already taken with this prefix, for the last-resort pick. */
  async takenCodes(prefix) {
    const rows = await Coupon.find({ code: { $gte: `${prefix}000`, $lte: `${prefix}999` } }).select('code').lean();
    return new Set(rows.map((r) => r.code));
  }

  // ── Numbers ──
  addScan(campaign, day, source) {
    return QrScanDay.updateOne({ campaign, day, source }, { $inc: { scans: 1 } }, { upsert: true });
  }

  scansBySource(campaign) {
    return QrScanDay.aggregate([
      { $match: { campaign } },
      { $group: { _id: '$source', scans: { $sum: '$scans' } } },
    ]);
  }

  /**
   * Coupons, paid orders, revenue and discount per source. Two reads on purpose: most
   * coupons never reach an order, and joining `orders` for every one of them took 330 ms
   * at 10,000 registrations; joining only the ones that did takes a fraction of that.
   */
  async registrationsBySource(campaign) {
    const [made, bought] = await Promise.all([
      QrRegistration.aggregate([
        { $match: { campaign } },
        { $group: { _id: '$source', coupons: { $sum: 1 } } },
      ]),
      QrRegistration.aggregate([
        { $match: { campaign, order: { $type: 'objectId' } } },
        { $project: { source: 1, order: 1, discount: 1 } },
        {
          $lookup: {
            from: 'orders', localField: 'order', foreignField: '_id', as: 'o',
            pipeline: [
              { $match: { paymentStatus: 'paid', status: { $ne: 'cancelled' } } },
              { $project: { totalAmount: 1 } },
            ],
          },
        },
        { $unwind: '$o' },
        {
          $group: {
            _id: '$source',
            purchases: { $sum: 1 },
            revenue: { $sum: '$o.totalAmount' },
            discount: { $sum: { $ifNull: ['$discount', 0] } },
          },
        },
      ]),
    ]);
    const paid = new Map(bought.map((b) => [b._id, b]));
    return made.map((m) => ({ purchases: 0, revenue: 0, discount: 0, ...paid.get(m._id), ...m }));
  }

  /** Names of the unique indexes the feature depends on that the database does NOT have. */
  async missingIndexes() {
    const need = [
      [Coupon, { code: 1 }],
      [QrCampaign, { slug: 1 }],
      [QrRegistration, { emailKey: 1 }],
      [QrRegistration, { phoneKey: 1 }],
      [QrScanDay, { campaign: 1, day: 1, source: 1 }],
    ];
    const missing = [];
    for (const [model, key] of need) {
      const have = await model.collection.indexes().catch(() => []);
      const want = JSON.stringify(key);
      if (!have.some((i) => i.unique && JSON.stringify(i.key) === want)) missing.push(`${model.collection.collectionName} ${want}`);
    }
    return missing;
  }
}

export default new QrCouponRepository();
