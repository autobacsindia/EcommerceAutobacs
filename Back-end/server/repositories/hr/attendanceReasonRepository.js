/** Attendance-alarm answers (models/hr/AttendanceReason.js) — data access only. */
import AttendanceReason from '../../models/hr/AttendanceReason.js';

const SHAPE = 'employee team clientId date kind choice reason eventAt answeredAt pending expectedAt overtimeMinutes headNotifiedAt createdAt';

const attendanceReasonRepository = {
  findByClientId: (employeeId, clientId) => AttendanceReason.findOne({ employee: employeeId, clientId }).lean(),
  create: (doc) => AttendanceReason.create(doc),
  /** Fill in an unanswered row (the left-area alarm). Null when already answered. */
  answerPending: (employeeId, clientId, set) => AttendanceReason.findOneAndUpdate(
    { employee: employeeId, clientId, pending: true },
    { $set: { ...set, pending: false } },
    { new: true, runValidators: true },
  ).lean(),
  /** One employee's day (a handful of rows). hr_reason_employee_date. */
  listForDay: (employeeId, date) => AttendanceReason.find({ employee: employeeId, date })
    .select(SHAPE).sort({ createdAt: 1 }).limit(50).lean(),
  /** Several employees' days, for the escalation cron. Same index, $in on employee. */
  listForEmployeesDates: (employeeIds, dates) => AttendanceReason.find({ employee: { $in: employeeIds }, date: { $in: dates } })
    .select('employee date kind choice expectedAt overtimeMinutes answeredAt createdAt').limit(employeeIds.length * dates.length * 20).lean(),
  /** HR / head list: one day, newest first, keyset on (createdAt, _id). */
  listPage: (filter, limit) => AttendanceReason.find(filter).select(SHAPE).sort({ createdAt: -1, _id: -1 }).limit(limit).lean(),
  /** Left-area alarms still unanswered since before `before` and not yet escalated. hr_reason_pending. */
  listUnanswered: (before, limit) => AttendanceReason.find({ pending: true, eventAt: { $lte: before }, headNotifiedAt: null })
    .select('employee team date kind eventAt clientId').sort({ eventAt: 1 }).limit(limit).lean(),
  markHeadNotified: (id, at) => AttendanceReason.updateOne({ _id: id, headNotifiedAt: null }, { $set: { headNotifiedAt: at } }),
};

export default attendanceReasonRepository;
