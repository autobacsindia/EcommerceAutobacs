import SupplierPushDevice from '../models/SupplierPushDevice.js';
import SupplierPushState from '../models/SupplierPushState.js';

/**
 * Autobacs Partner phone notifications: the phones (SupplierPushDevice) and the
 * "already told" record per supplier (SupplierPushState). Data access only —
 * the rules live in services/supplierPortal/push.js.
 */
export default {
  // ── phones ──
  /** Upsert by token: a phone that signs in as another supplier moves to them. */
  saveDevice: (account, token, platform, muted = []) => SupplierPushDevice.updateOne(
    { token },
    { $set: { account, platform, muted }, $currentDate: { updatedAt: true } },
    { upsert: true },
  ),
  /** Drop all but the newest `keep` phones of one supplier. */
  trimDevices: async (account, keep) => {
    const extra = await SupplierPushDevice.find({ account }, { _id: 1 }).sort({ updatedAt: -1 }).skip(keep).limit(50).lean();
    if (extra.length) await SupplierPushDevice.deleteMany({ _id: { $in: extra.map((d) => d._id) } });
  },
  removeDevice: (account, token) => SupplierPushDevice.deleteOne({ account, token }),
  removeDevicesOf: (account) => SupplierPushDevice.deleteMany({ account }),
  removeTokens: (tokens) => SupplierPushDevice.deleteMany({ token: { $in: tokens } }),
  removeStale: (before) => SupplierPushDevice.deleteMany({ updatedAt: { $lt: before } }),
  /** Every phone, grouped by supplier order, bounded. */
  listDevices: (limit) => SupplierPushDevice.find({}, { account: 1, token: 1, muted: 1 }).sort({ account: 1 }).limit(limit).lean(),

  // ── sent state ──
  findState: (account) => SupplierPushState.findOne({ account }).lean(),
  /** First look: create the row if missing (a racing insert is fine). */
  seedState: (account, sentIds) => SupplierPushState.updateOne(
    { account },
    { $setOnInsert: { sentIds, rev: 0 } },
    { upsert: true },
  ).catch((err) => { if (err?.code !== 11000) throw err; }),
  /** Compare-and-set on `rev`: true only for the one caller that wins. */
  claimSent: async (state, ids, max) => {
    const r = await SupplierPushState.updateOne(
      { _id: state._id, rev: state.rev },
      { $push: { sentIds: { $each: ids, $slice: -max } }, $inc: { rev: 1 } },
    );
    return r.modifiedCount === 1;
  },
};
