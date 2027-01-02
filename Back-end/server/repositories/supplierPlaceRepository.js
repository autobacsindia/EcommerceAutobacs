import SupplierPlace from '../models/SupplierPlace.js';

/** Places staff added (models/SupplierPlace.js). Data access only. */
const supplierPlaceRepository = {
  /** Up to `limit` of a district's added places. `;` is the character after `:`. */
  ofDistrict: (code, limit) => SupplierPlace.find({ _id: { $gte: `${code}:`, $lt: `${code};` } })
    .sort({ _id: 1 }).limit(limit).select('name').lean(),

  find: (id) => SupplierPlace.findById(id).lean(),

  /** Saves it, or answers the one already saved: { place, created }. Safe when two people add it at once. */
  async add(doc) {
    try {
      return { place: (await SupplierPlace.create(doc)).toObject(), created: true };
    } catch (err) {
      if (err?.code !== 11000) throw err;
      return { place: await SupplierPlace.findById(doc._id).lean(), created: false };
    }
  },
};

export default supplierPlaceRepository;
