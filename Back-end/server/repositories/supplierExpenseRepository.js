import mongoose from 'mongoose';
import SupplierExpense from '../models/SupplierExpense.js';

/**
 * A supplier's private expenses (models/SupplierExpense.js). Data access only.
 * Every method takes the owner id and filters on it first — that IS the
 * ownership check (another supplier's line does not match → 404).
 */
const supplierExpenseRepository = {
  create: async (doc) => (await SupplierExpense.create(doc)).toObject(),
  findByKey: (ownerId, key) => SupplierExpense.findOne({ supplierAccount: ownerId, key }).lean(),
  findOwned: (ownerId, id) => SupplierExpense.findOne({ _id: id, supplierAccount: ownerId }).lean(),
  updateOwned: (ownerId, id, set, unset = {}) => SupplierExpense.findOneAndUpdate(
    { _id: id, supplierAccount: ownerId },
    { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { new: true, runValidators: true },
  ).lean(),
  deleteOwned: (ownerId, id) => SupplierExpense.deleteOne({ _id: id, supplierAccount: ownerId }),

  /** Newest day first, keyset on (day, _id); optional [fromDay, toDay) and category. */
  page: (ownerId, { fromDay = null, toDay = null, category = null, after = null, limit }) => {
    const and = [{ supplierAccount: ownerId }];
    if (fromDay || toDay) and.push({ day: { ...(fromDay ? { $gte: fromDay } : {}), ...(toDay ? { $lt: toDay } : {}) } });
    if (category) and.push({ category });
    if (after) and.push({ $or: [{ day: { $lt: after.day } }, { day: after.day, _id: { $lt: after.id } }] });
    return SupplierExpense.find({ $and: and }).sort({ day: -1, _id: -1 }).limit(limit).lean();
  },

  /** Totals per month and category for [fromDay, toDay) — one bounded index range. */
  totals: (ownerId, fromDay, toDay) => SupplierExpense.aggregate([
    // aggregate() does not cast: the owner id must be a real ObjectId.
    { $match: { supplierAccount: new mongoose.Types.ObjectId(String(ownerId)), day: { $gte: fromDay, $lt: toDay } } },
    { $group: { _id: { month: { $substrBytes: ['$day', 0, 7] }, category: '$category' }, totalPaise: { $sum: '$amountPaise' }, count: { $sum: 1 } } },
  ]),
};

export default supplierExpenseRepository;
