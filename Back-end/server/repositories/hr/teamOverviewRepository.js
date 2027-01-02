/**
 * Read-only batch reads for the team views (services/hr/team) and the clock
 * reminders (services/hr/notify/reminders.js). Every read is bounded and takes
 * a list of employees, so a whole team is a handful of queries — never one
 * query per person.
 */
import EmployeeProfile from '../../models/hr/EmployeeProfile.js';
import HrShift from '../../models/hr/HrShift.js';
import AttendancePunch from '../../models/hr/AttendancePunch.js';
import AttendanceDay from '../../models/hr/AttendanceDay.js';
import LeaveRequest from '../../models/hr/LeaveRequest.js';
import LeaveType from '../../models/hr/LeaveType.js';
import OnDutyRequest from '../../models/hr/OnDutyRequest.js';
import HrHoliday from '../../models/hr/HrHoliday.js';

const EMPLOYEE_FIELDS = 'user name employeeCode team designation manager shift shiftChanges noClock alerts workSites status manualAttendance';

const teamOverviewRepository = {
  /** Employees matching `query`, A→Z (uses hr_employee_status_name / team_status_name). `cap` + 1 to detect truncation. */
  employees: (query, cap) => EmployeeProfile.find(query).select(EMPLOYEE_FIELDS)
    .sort({ name: 1, _id: 1 }).limit(cap + 1).lean(),

  /** One keyset page of employees by _id (the reminder sweep). */
  employeesPage: (query, afterId, limit) => EmployeeProfile.find(afterId ? { ...query, _id: { $gt: afterId } } : query)
    .select(EMPLOYEE_FIELDS).sort({ _id: 1 }).limit(limit).lean(),

  activeShifts: () => HrShift.find({ active: true })
    .select('name start end graceMinutes weeklyOff isDefault earlier').limit(200).lean(),

  /** Non-optional holidays in [from, to] (bounded: a few per month). */
  holidays: (from, to) => HrHoliday.find({ date: { $gte: from, $lte: to }, optional: false, kind: { $ne: 'work_from_home' } })
    .select('date name sites').sort({ date: 1 }).limit(400).lean(),

  /**
   * Approved leave overlapping [from, to] for these employees. Projects only
   * what the views show: never the reason, document or decision notes.
   */
  approvedLeave: (employeeIds, from, to, limit = 2000) => LeaveRequest.find({
    employee: { $in: employeeIds }, status: 'approved', from: { $lte: to }, to: { $gte: from },
  }).select('employee leaveType days').limit(limit).lean(),

  /** Approved home days and on-duty overlapping [from, to]. Never the reason or the place. */
  approvedAway: (employeeIds, from, to, limit = 2000) => OnDutyRequest.find({
    employee: { $in: employeeIds }, status: 'approved', from: { $lte: to }, to: { $gte: from },
  }).select('employee kind days').limit(limit).lean(),

  /** Everyone's approved leave touching one day (the "a holiday lands on leave" warning). */
  leaveOnDay: (date, limit = 200) => LeaveRequest.find({ status: 'approved', from: { $lte: date }, to: { $gte: date }, 'days.date': date })
    .select('employee number').limit(limit).lean(),

  leaveTypeNames: (ids) => LeaveType.find({ _id: { $in: ids } }).select('name code').limit(200).lean(),

  /**
   * Per employee on each date: first 'in' time, last punch type, punch count.
   * Counts accepted AND pending-review punches: someone whose punch is waiting
   * for HR did clock in, and must not be told they didn't.
   */
  punchState: (employeeIds, dates) => AttendancePunch.aggregate([
    { $match: { employee: { $in: employeeIds }, date: { $in: dates }, status: { $in: ['accepted', 'pending_review'] } } },
    { $sort: { employee: 1, date: 1, at: 1, _id: 1 } },
    {
      $group: {
        _id: { employee: '$employee', date: '$date' },
        firstIn: { $min: { $cond: [{ $eq: ['$type', 'in'] }, '$at', null] } },
        last: { $last: '$type' },
        count: { $sum: 1 },
      },
    },
  ]),

  daysOn: (employeeIds, date) => AttendanceDay.find({ employee: { $in: employeeIds }, date })
    .select('employee date status isLate lateMinutes firstIn lastOut workFromHome').lean(),
};

export default teamOverviewRepository;
