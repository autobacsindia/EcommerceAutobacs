/** "Leave early" requests (models/hr/EarlyLeaveRequest.js). Data access only; rules in services/hr/leave/earlyLeave.js. */
import EarlyLeaveRequest from '../../models/hr/EarlyLeaveRequest.js';
import { LIVE_STATUSES, PENDING_STATUSES } from './leaveRequestRepository.js';

export { LIVE_STATUSES, PENDING_STATUSES };

const earlyLeaveRequestRepository = {
  findById: (id, session = null) => EarlyLeaveRequest.findById(id).session(session).lean(),
  findByClientId: (employeeId, clientRequestId, session = null) => EarlyLeaveRequest
    .findOne({ employee: employeeId, clientRequestId }).session(session).lean(),
  create: async (doc, session = null) => {
    const [row] = await EarlyLeaveRequest.create([doc], session ? { session } : {});
    return row.toObject();
  },
  /** Waiting or approved requests of one employee in [from, to]. */
  findLiveInRange: (employeeId, from, to, session = null) => EarlyLeaveRequest
    .find({ employee: employeeId, date: { $gte: from, $lte: to }, status: { $in: LIVE_STATUSES } })
    .select('number date leaveAt status').limit(100).session(session).lean(),
  findApprovedInRange: (employeeId, from, to) => EarlyLeaveRequest
    .find({ employee: employeeId, date: { $gte: from, $lte: to }, status: 'approved' })
    .select('date leaveAt').limit(100).lean(),
  findOnDate: (employeeId, date) => EarlyLeaveRequest
    .find({ employee: employeeId, date, status: { $ne: 'cancelled' } }).sort({ createdAt: -1, _id: -1 }).limit(10).lean(),
  page: (query, { sort, limit }) => EarlyLeaveRequest.find(query).select('-clientRequestId').sort(sort).limit(limit).lean(),
  /** CAS transition on (rev, status): a double click or a racing second approver changes the row at most once. */
  transition: (id, { rev, fromStatus }, set, push = null, session = null) => EarlyLeaveRequest.findOneAndUpdate(
    { _id: id, rev, status: fromStatus },
    { $set: set, $inc: { rev: 1 }, ...(push ? { $push: push } : {}) },
    { new: true, runValidators: true, session },
  ).lean(),
};

export default earlyLeaveRequestRepository;
