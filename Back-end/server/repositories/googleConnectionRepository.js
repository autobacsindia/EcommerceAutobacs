import GoogleConnection from '../models/GoogleConnection.js';
import { CONNECTIONS_MAX } from '../config/googleConnections.js';

/** Data access for the department Google accounts. Rules: services/googleConnections/. */
const googleConnectionRepository = {
  list: (filter = {}) => GoogleConnection.find(filter).sort({ _id: 1 }).limit(CONNECTIONS_MAX).lean(),
  count: () => GoogleConnection.countDocuments(),
  findById: (id) => GoogleConnection.findById(id).lean(),
  findWithToken: (id) => GoogleConnection.findById(id).select('+token').lean(),
  create: async (doc) => (await GoogleConnection.create(doc)).toObject(),
  isAccountConnected: (account) => GoogleConnection.exists({ account, status: 'connected' }),

  /** null = someone else changed who may use it first. */
  updateAccess: (id, rev, set) => GoogleConnection.findOneAndUpdate({ _id: id, rev }, { $set: set, $inc: { rev: 1 } }, { new: true, runValidators: true }).lean(),

  startConnect: (id, pending) => GoogleConnection.updateOne({ _id: id }, { $set: { pending } }),
  /** Takes the started connect out, so the same link works once. Only for the admin who started it. */
  async takePending(id, stateHash, by, now) {
    const before = await GoogleConnection.findOneAndUpdate(
      { _id: id, 'pending.stateHash': stateHash, 'pending.by': by, 'pending.until': { $gt: now } }, { $set: { pending: null } }, { new: false },
    ).select('+pending').lean();
    return before;
  },
  /** `gen` = the one the connect started from: a disconnect in between wins. */
  connected: (id, gen, { token, byName, now }) => GoogleConnection.findOneAndUpdate(
    { _id: id, gen }, { $set: { status: 'connected', token, connectedAt: now, connectedByName: byName, lastOkAt: now, brokenAt: null }, $inc: { gen: 1 } }, { new: true },
  ).lean(),
  disconnect: (id) => GoogleConnection.findOneAndUpdate({ _id: id }, { $set: { status: 'off', token: null, pending: null, brokenAt: null }, $inc: { gen: 1 } }, { new: false }).select('+token').lean(),

  markOk: (id, gen, now) => GoogleConnection.updateOne({ _id: id, gen, status: 'connected' }, { $set: { lastOkAt: now } }),
  markBroken: (id, gen, now) => GoogleConnection.updateOne({ _id: id, gen, status: 'connected' }, { $set: { status: 'broken', brokenAt: now } }),
  /** Only one that is not connected. */
  remove: (id) => GoogleConnection.deleteOne({ _id: id, status: 'off' }),
};

export default googleConnectionRepository;
