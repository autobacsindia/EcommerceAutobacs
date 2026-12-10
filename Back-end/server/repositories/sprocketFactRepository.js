import mongoose from 'mongoose';
import SprocketFact from '../models/SprocketFact.js';

/** Data access for Sprocket's business-facts sheet (models/SprocketFact.js). */
const validId = (id) => mongoose.Types.ObjectId.isValid(String(id ?? '')) && String(id).length === 24;
const FIELDS = { topic: 1, question: 1, answer: 1, ownerTeam: 1, lastCheckedAt: 1, active: 1, updatedAt: 1 };

const sprocketFactRepository = {
  model: SprocketFact,

  /** Every row, active first, in topic order. Bounded by MAX_FACTS at write time; `limit` is the read guard. */
  listAll: (limit) => SprocketFact.find({}).sort({ active: -1, topic: 1, _id: 1 }).select(FIELDS).limit(limit).lean(),

  /** The rows Sprocket may use, in a fixed order (they sit in the cached prompt). */
  listActive: (limit) => SprocketFact.find({ active: true }).sort({ topic: 1, _id: 1 }).select(FIELDS).limit(limit).lean(),

  count: () => SprocketFact.countDocuments({}),

  create: (data) => SprocketFact.create(data).then((d) => d.toObject()),

  update: (id, data) => (validId(id)
    ? SprocketFact.findByIdAndUpdate(id, { $set: data }, { new: true, runValidators: true, lean: true, projection: FIELDS })
    : Promise.resolve(null)),

  remove: (id) => (validId(id)
    ? SprocketFact.deleteOne({ _id: id }).then((r) => r.deletedCount === 1)
    : Promise.resolve(false)),
};

export default sprocketFactRepository;
