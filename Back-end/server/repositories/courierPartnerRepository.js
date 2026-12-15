import CourierPartner from '../models/CourierPartner.js';

/**
 * Courier partners (models/CourierPartner.js). Data access only — who may do what
 * lives in services/courierPartnerService.js. The account number is never selected
 * unless a caller asks for it.
 */
const withAccount = (q, yes) => (yes ? q.select('+payment.accountNumber') : q);

const courierPartnerRepository = {
  create: async (doc) => (await CourierPartner.create(doc)).toObject(),
  findById: (id, { account = false } = {}) => withAccount(CourierPartner.findById(id), account).lean(),
  /** Names of several partners (the to-pay groups). */
  findNames: (ids) => CourierPartner.find({ _id: { $in: ids } }).select('name active').lean(),

  /** Save through the document so the account-number setter encrypts. */
  update: async (id, set) => {
    const doc = await CourierPartner.findById(id).select('+payment.accountNumber');
    if (!doc) return null;
    doc.set(set);
    await doc.save();
    return doc.toObject();
  },

  /** Keyset page: `query` already carries the "after the cursor" clause. */
  page: (query, { sort, limit }) => CourierPartner.find(query).sort(sort).limit(limit).lean(),
};

export default courierPartnerRepository;
