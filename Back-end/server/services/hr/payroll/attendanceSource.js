/**
 * THE one import payroll uses for attendance. The policy itself lives in
 * services/hr/attendance (monthPolicy.js → monthRules.js); nothing is worked
 * out again here.
 *
 * What payroll relies on:
 *   - lopDays = unapproved absences + unpaid leave + the un-worked half of a half
 *     day, in whole or half days. Days before joinDate / after exitDate are NOT in
 *     it: calculate.js counts those itself, so no day is deducted twice;
 *   - marksLopDays is already worked out from late + early marks and HR's own
 *     "marks per half day" setting. A day that already costs pay carries no mark;
 *   - overtime is not in the summary (removed 2026-12-29).
 */
import {
  monthAttendanceSummary as attendanceSummary, markMonthLocked, markMonthUnlocked,
} from '../attendance/index.js';

/**
 * @param {string|import('mongoose').Types.ObjectId} employeeId EmployeeProfile id
 * @param {string} month 'YYYY-MM' (IST)
 * @param {{ now?: Date }} [opts]
 */
export async function monthAttendanceSummary(employeeId, month, opts) {
  const s = await attendanceSummary(employeeId, month, opts);
  const b = s.breakdown;
  return {
    ...s,
    // The two names the payslip snapshot stores (models/hr/Payslip.js `attendance`).
    presentDays: b.presentDays + b.halfDays * 0.5,
    leaveDays: b.paidLeaveDays + b.unpaidLeaveDays,
  };
}

/** Flag / unflag the month's AttendanceDays `payrollLocked` (attendance owns the rows). */
export { markMonthLocked, markMonthUnlocked };
