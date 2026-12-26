/** On-duty requests (models/hr/OnDutyRequest.js). Data access only; rules in services/hr/leave/onDuty.js. */
import OnDutyRequest from '../../models/hr/OnDutyRequest.js';
import { LIVE_STATUSES, PENDING_STATUSES } from './leaveRequestRepository.js';

export { LIVE_STATUSES, PENDING_STATUSES };

const onDutyRequestRepository = {
  findById: (id, session = null) => OnDutyRequest.findById(id).session(session).lean(),
  /** Only the days, for a page of rows. */
  daysByIds: (ids) => OnDutyRequest.find({ _id: { $in: ids } }, { from: 1, to: 1 }).lean(),
  findByClientId: (employeeId, clientRequestId, session = null) => OnDutyRequest
    .findOne({ employee: employeeId, clientRequestId }).session(session).lean(),
  create: async (doc, session = null) => {
    const [row] = await OnDutyRequest.create([doc], session ? { session } : {});
    return row.toObject();
  },
  /** Live requests of one employee whose range touches [from, to]. Rides hr_od_employee_to_from. */
  findOverlapping: (employeeId, from, to, { statuses = LIVE_STATUSES, excludeId = null } = {}, session = null) => OnDutyRequest
    .find({
      employee: employeeId, from: { $lte: to }, to: { $gte: from }, status: { $in: statuses },
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    })
    .select('kind number from to status days').limit(5).session(session).lean(),
  /** Approved requests of employees touching [from, to] (with the day snapshot). */
  findApprovedInRange: (employeeIds, from, to) => OnDutyRequest.find({
    employee: { $in: employeeIds }, status: 'approved', from: { $lte: to }, to: { $gte: from },
  }).select('kind employee days number').limit(1000).lean(),
  /** One keyset page (caller builds the query + sort). */
  page: (query, { sort, limit, select }) => OnDutyRequest.find(query).select(select).sort(sort).limit(limit).lean(),
  /** CAS transition on (rev, status): a double click or a racing second approver changes the row at most once. */
  transition: (id, { rev, fromStatus }, set, push = null, session = null) => OnDutyRequest.findOneAndUpdate(
    { _id: id, rev, status: fromStatus },
    { $set: set, $inc: { rev: 1 }, ...(push ? { $push: push } : {}) },
    { new: true, runValidators: true, session },
  ).lean(),
};

export default onDutyRequestRepository;
