import mongoose from 'mongoose';
import StaffProjectUpdate, { HISTORY_MAX } from '../models/StaffProjectUpdate.js';

const LIST_FIELDS = {
  text: 1, attachments: 1, by: 1, byName: 1, createdAt: 1, deletedAt: 1, rev: 1, editedAt: 1, editedByName: 1,
};
const oid = (v) => new mongoose.Types.ObjectId(String(v));

/**
 * Updates on staff projects (models/StaffProjectUpdate.js). Data access only —
 * who may read, post, edit and delete lives in services/staffProjectUpdateService.js.
 */
const staffProjectUpdateRepository = {
  model: StaffProjectUpdate,

  /**
   * One keyset page of a project's updates. `filter` is extra conditions
   * (built by the service); `cursor` is the last id of the previous page;
   * `oldestFirst` flips the order. Always rides the { project, _id } index.
   */
  page: (projectId, { before = null, cursor = null, oldestFirst = false, filter = {}, limit }) => {
    const after = cursor || before;
    return StaffProjectUpdate.find({
      ...filter,
      project: projectId,
      ...(after ? { _id: oldestFirst ? { $gt: oid(after) } : { $lt: oid(after) } } : {}),
    }, LIST_FIELDS).sort({ _id: oldestFirst ? 1 : -1 }).limit(limit).lean();
  },

  /** Who has posted on this project (live updates), most recent poster first. Bounded by the project's people. */
  authors: (projectId) => StaffProjectUpdate.aggregate([
    { $match: { project: oid(projectId), deletedAt: null } },
    { $sort: { _id: -1 } },
    { $group: { _id: '$by', name: { $first: '$byName' }, last: { $first: '$_id' }, count: { $sum: 1 } } },
    { $sort: { last: -1 } },
    { $limit: 200 },
  ]),

  /** The stored ref of a file on a LIVE update of this project, or null. */
  liveFile: async (projectId, publicId) => {
    const u = await StaffProjectUpdate.findOne(
      { project: projectId, deletedAt: null, 'attachments.publicId': publicId },
      { 'attachments.$': 1 },
    ).lean();
    return u?.attachments?.[0] || null;
  },

  /** True when any of these stored files is already on an update of this project. */
  anyFileIn: async (projectId, publicIds) => !!(await StaffProjectUpdate.exists({
    project: projectId, 'attachments.publicId': { $in: publicIds },
  })),

  findByClientId: (by, clientId) => StaffProjectUpdate.findOne({ by, clientId }).lean(),
  findInProject: (projectId, id) => StaffProjectUpdate.findOne({ _id: id, project: projectId }).lean(),
  create: async (doc) => (await StaffProjectUpdate.create(doc)).toObject(),

  /**
   * Save an edit — only if the update is still live and still at `rev`, so two
   * edits at once cannot overwrite each other. `before` goes onto the history.
   * Resolves to the new update, or null when it moved on (or was deleted).
   */
  edit: (id, rev, { set, unset = null, before }) => StaffProjectUpdate.findOneAndUpdate(
    { _id: id, deletedAt: null, rev: rev > 0 ? rev : { $in: [0, null] } },
    {
      $set: set,
      ...(unset ? { $unset: unset } : {}),
      $inc: { rev: 1 },
      $push: { history: { $each: [before], $slice: -HISTORY_MAX } },
    },
    { new: true, lean: true },
  ),

  history: (id) => StaffProjectUpdate.findById(id, { history: 1 }).lean(),

  /** Mark deleted and drop its file refs — only if still live, so two deletes act once. */
  softDelete: (id, by) => StaffProjectUpdate.findOneAndUpdate(
    { _id: id, deletedAt: null },
    { $set: { deletedAt: new Date(), deletedBy: by }, $unset: { attachments: 1 } },
    { new: true, lean: true },
  ),
};

export default staffProjectUpdateRepository;
