/**
 * Exit cases (models/hr/ExitCase.js) and the employee status they drive.
 * Data access only — rules live in services/hr/exit/exitService.js. Nothing
 * here deletes: an exit is withdrawn or settled, never removed.
 */
import ExitCase from '../../models/hr/ExitCase.js';
import EmployeeProfile from '../../models/hr/EmployeeProfile.js';

const exitRepository = {
  create: async (doc, session) => (await ExitCase.create([doc], { session }))[0].toObject(),
  findById: (id, session = null) => ExitCase.findById(id).session(session).lean(),
  findOpenForEmployee: (employeeId, session = null) => ExitCase.findOne({ employee: employeeId, open: true }).session(session).lean(),
  latestForEmployee: (employeeId) => ExitCase.findOne({ employee: employeeId }).sort({ createdAt: -1, _id: -1 }).lean(),
  /** CAS on rev (and on `fromStatus` when given). Returns the new doc or null. */
  updateIfRev: (id, rev, set, { fromStatus, session = null } = {}) => ExitCase.findOneAndUpdate(
    { _id: id, rev, ...(fromStatus ? { status: fromStatus } : {}) },
    { $set: set, $inc: { rev: 1 } },
    { new: true, runValidators: true, session },
  ).lean(),
  /** Open (or all) cases, newest first, keyset on _id. Rides hr_exit_status_lastday / _id. */
  list: (filter, { limit }) => ExitCase.find(filter).sort({ _id: -1 }).limit(limit).lean(),
  /** Names for one page of cases (one query, not one per row). */
  namesByIds: (ids) => EmployeeProfile.find({ _id: { $in: ids } }).select('name employeeCode team').lean(),
  /**
   * Employee status/exitDate change guarded on the statuses it may come from,
   * in the caller's transaction. Returns the new doc or null (someone moved it).
   */
  setEmployeeExitState: (employeeId, fromStatuses, set, actorId, session) => EmployeeProfile.findOneAndUpdate(
    { _id: employeeId, status: { $in: fromStatuses } },
    { $set: { ...set, updatedBy: actorId }, $inc: { rev: 1 } },
    { new: true, runValidators: true, session },
  ).lean(),
};

export default exitRepository;
