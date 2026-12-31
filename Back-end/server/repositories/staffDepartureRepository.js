import StaffDeparture from '../models/StaffDeparture.js';
import User from '../models/User.js';

/** Data access for departures. Rules live in services/staffDepartureService.js. */
const staffDepartureRepository = {
  create: async (doc) => (await StaffDeparture.create(doc)).toObject(),
  findById: (id) => StaffDeparture.findById(id).lean(),
  /** The one open record for this person, if any (staff_departure_person). */
  findOpenByUser: (userId) => StaffDeparture.findOne({ active: true, user: userId }).lean(),
  page: (filter, { before, limit }) => StaffDeparture.find({ ...filter, ...(before ? { _id: { $lt: before } } : {}) })
    .select('-note -responsibilities').sort({ _id: -1 }).limit(limit).lean(),
  openFor: (userId, limit) => StaffDeparture.find({ active: true, $or: [{ user: userId }, { successor: userId }] })
    .select('-note -reason -responsibilities').sort({ _id: -1 }).limit(limit).lean(),
  updateIfRev: (id, rev, set) => StaffDeparture.findOneAndUpdate({ _id: id, rev, status: 'open' }, { $set: set, $inc: { rev: 1 } }, { new: true, runValidators: true }).lean(),
  cancel: (id, by) => StaffDeparture.findOneAndUpdate({ _id: id, status: 'open' }, { $set: { status: 'cancelled', cancelledBy: by._id, cancelledByName: by.name || '', cancelledAt: new Date() }, $unset: { active: 1 }, $inc: { rev: 1 } }, { new: true }).lean(),
  /** Who was named to take over from each of these people, oldest record first; closed records count too. */
  successorsOf: (ids) => StaffDeparture.find({ active: { $in: [true, null] }, user: { $in: ids }, status: { $ne: 'cancelled' }, successor: { $ne: null } })
    .select('user successor').sort({ _id: 1 }).limit(1000).lean(),
  dueBy: (filter, lastDay, limit) => StaffDeparture.find({ ...filter, active: true, lastDay: { $lte: lastDay } }).select('user').limit(limit).lean(),
  markLeft: (ids) => StaffDeparture.updateMany({ _id: { $in: ids }, status: 'open' }, { $set: { status: 'left' }, $unset: { active: 1 }, $inc: { rev: 1 } }),
  /** Of these people, the ones who still have staff access. */
  stillStaff: (ids) => User.find({ _id: { $in: ids }, role: 'staff', 'staff.active': true }).select('_id').lean(),
};

export default staffDepartureRepository;
