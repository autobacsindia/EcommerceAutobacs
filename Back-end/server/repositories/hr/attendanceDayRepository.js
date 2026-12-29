/**
 * AttendanceDay (the derived read model) and AttendanceMonthLock.
 * Data access only — services/hr/attendance/dayService.js computes the rows.
 */
import AttendanceDay from '../../models/hr/AttendanceDay.js';
import AttendanceMonthLock from '../../models/hr/AttendanceMonthLock.js';

const DAY_FIELDS = '-__v';

const attendanceDayRepository = {
  find: (employeeId, date, session = null) => AttendanceDay
    .findOne({ employee: employeeId, date }).session(session).lean(),
  /**
   * Write the day row first thing in a punch transaction: a second concurrent
   * punch of the same employee/day then hits a write conflict and retries, so
   * punches of one person are serialised. A new row gets a placeholder status
   * the recompute in the same transaction overwrites. Returns the row as it was
   * BEFORE (null when this call created it), which the recompute reuses.
   */
  touch: (employeeId, date, month, session = null) => AttendanceDay.findOneAndUpdate(
    { employee: employeeId, date },
    { $set: { computedAt: new Date() }, $setOnInsert: { month, status: 'absent' } },
    { upsert: true, new: false, session }, // returns the row as it was (null = just created)
  ).select('payrollLocked changedAfterLock status workedMinutes isLate lateMark earlyMark').lean(),
  /** Insert or replace the computed fields of one day (unique {employee, date}). */
  upsert: (employeeId, date, set, session = null) => AttendanceDay.findOneAndUpdate(
    { employee: employeeId, date },
    { $set: set },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true, session },
  ).select(DAY_FIELDS).lean(),
  listMonth: (employeeId, month) => AttendanceDay.find({ employee: employeeId, month })
    .select(DAY_FIELDS).sort({ date: 1 }).lean(),
  /** Weekly offs / holidays with work in [from, to] for a batch of employees (comp-off). Rides hr_day_employee_date. */
  listOffDayWork: (employeeIds, from, to) => AttendanceDay.find({ employee: { $in: employeeIds }, date: { $gte: from, $lte: to }, status: 'holiday_worked' })
    .select('employee date status workedMinutes shift needsReview').lean(),
  listForEmployeesOn: (employeeIds, date) => AttendanceDay.find({ employee: { $in: employeeIds }, date })
    .select(DAY_FIELDS).lean(),
  /**
   * Late arrivals per employee in one month (index hr_day_month_employee):
   * [{ _id: employeeId, lateDays, lateMinutes, lateMarks }], most late first.
   * Bounded by the employee list the caller passes (one team, or the company).
   */
  monthLateCounts: (employeeIds, month, limit = 50) => AttendanceDay.aggregate([
    { $match: { month, employee: { $in: employeeIds }, isLate: true } },
    {
      $group: {
        _id: '$employee',
        lateDays: { $sum: 1 },
        lateMinutes: { $sum: '$lateMinutes' },
        lateMarks: { $sum: { $cond: ['$lateMark', 1, 0] } },
      },
    },
    { $sort: { lateDays: -1, lateMinutes: -1, _id: 1 } },
    { $limit: limit },
  ]),
  findById: (id, session = null) => AttendanceDay.findById(id).session(session).select(DAY_FIELDS).lean(),
  // ── Month locks (payroll) ────────────────────────────────────────────────
  isMonthLocked: async (month, session = null) => !!(await AttendanceMonthLock
    .exists({ month, locked: true }).session(session)),
  setMonthLock: (month, locked, at, session = null) => AttendanceMonthLock.findOneAndUpdate(
    { month },
    { $set: locked ? { locked: true, lockedAt: at } : { locked: false, unlockedAt: at } },
    { upsert: true, new: true, session },
  ).lean(),
  flagMonth: (month, set, session = null) => AttendanceDay.updateMany({ month }, { $set: set }, { session }),
  listChangedAfterLock: (month, limit) => AttendanceDay.find({ month, changedAfterLock: true })
    .select('employee date status workedMinutes')
    .sort({ changedAfterLock: 1, month: 1 }).limit(limit).lean(),
};

export default attendanceDayRepository;
