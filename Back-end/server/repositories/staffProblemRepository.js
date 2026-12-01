import StaffProblem from '../models/StaffProblem.js';

/** Fields a list row needs: no attempt text, no description, no files. */
const LIST_FIELDS = {
  title: 1, by: 1, byName: 1, team: 1, status: 1, attemptCount: 1, resolution: 1,
  resolvedAt: 1, createdAt: 1, updatedAt: 1,
};
const ONE_FIELDS = { clientId: 0, __v: 0 };

/**
 * Staff problems (models/StaffProblem.js). Data access only — who may read and
 * change what lives in services/staffProblemService.js.
 */
const staffProblemRepository = {
  model: StaffProblem,

  page: (filter, sort, limit) => StaffProblem.find(filter, LIST_FIELDS).sort(sort).limit(limit).lean(),
  findById: (id) => StaffProblem.findById(id, ONE_FIELDS).lean(),
  findByClientId: (by, clientId) => StaffProblem.findOne({ by, clientId }, ONE_FIELDS).lean(),
  create: async (doc) => (await StaffProblem.create(doc)).toObject(),

  /** A conditional update: null when `filter` no longer matches (someone else changed it first). */
  updateWhere: (filter, update) => StaffProblem.findOneAndUpdate(filter, update, {
    new: true, lean: true, projection: ONE_FIELDS, runValidators: true,
  }),
};

export default staffProblemRepository;
