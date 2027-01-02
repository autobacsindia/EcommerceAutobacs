/**
 * AttendanceDay — the recomputable read model (docs/ADR-hr-system.md §2).
 *
 * `recomputeDay` is called after EVERY accepted punch, decided review, approved
 * correction, auto-close and (through `recomputeDays`) every leave decision or
 * holiday change. It rebuilds the row from the source facts, so running it twice
 * is harmless and a missed call is repaired by the next one.
 *
 * Locked months: once payroll locks a month the row keeps being recomputed (the
 * truth still matters) but any change to what payroll reads sets
 * `changedAfterLock`, which payroll turns into arrears next month.
 */
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import attendanceDayRepository from '../../../repositories/hr/attendanceDayRepository.js';
import attendancePunchRepository from '../../../repositories/hr/attendancePunchRepository.js';
import attendanceSetupRepository from '../../../repositories/hr/attendanceSetupRepository.js';
import AppError from '../../../utils/AppError.js';
import { DATE_RE } from '../../../config/hr.js';
import { computeDay, FALLBACK_SHIFT } from './dayRules.js';
import { DAY_NO_OVERTIME } from './noOvertime.js';
import { calendarFacts } from './calendar.js';
import { istDate, monthOf, addDays } from './time.js';
import { noClockOn, shiftAsOf, shiftIdOn, shiftIdsOf } from './workPlan.js';

const MAX_RECOMPUTE_DAYS = 62;
// What payroll reads: a change to any of these after the lock is an arrears line.
const PAYROLL_FIELDS = ['status', 'workedMinutes', 'isLate', 'lateMark', 'earlyMark'];

/**
 * (date) → the shift the employee works that day, by the rules of that day: their own,
 * else the company default, else the built-in one. Read once, asked for as many days as needed.
 */
export async function shiftsFor(employee) {
  const ids = shiftIdsOf(employee);
  const set = ids.filter(Boolean);
  const rows = set.length ? await attendanceSetupRepository.findActiveShiftsByIds(set) : [];
  const own = new Map(rows.map((s) => [String(s._id), s]));
  const fallback = ids.every((id) => own.has(id)) ? null : await attendanceSetupRepository.findDefaultShift();
  return (date) => shiftAsOf(own.get(shiftIdOn(employee, date)) || fallback || FALLBACK_SHIFT, date);
}

/** The employee's shift on `date` (today when not given). */
export const shiftFor = async (employee, date = istDate(new Date())) => (await shiftsFor(employee))(date);

const payrollChanged = (before, after) => !before
  || PAYROLL_FIELDS.some((f) => String(before[f] ?? '') !== String(after[f] ?? ''));

/**
 * Rebuild one day. `employee` is a lean EmployeeProfile (needs _id, shift, workSites).
 * Runs inside `session` when given (the punch/correction transaction).
 */
export async function recomputeDay(employee, date, {
  session = null, now = new Date(), shift = null, punches = null, existing, facts = null,
} = {}) {
  if (!DATE_RE.test(date)) throw new AppError('Invalid date', 400, { expose: true });
  // Callers that already hold an input pass it in (the punch path does); the
  // rest is read here. Sequential on purpose: operations on one transaction
  // session must not run concurrently.
  const theShift = shift || await shiftFor(employee, date);
  const dayPunches = punches || await attendancePunchRepository.listForDay(employee._id, date, session);
  const before = existing !== undefined ? existing : await attendanceDayRepository.find(employee._id, date, session);
  // An existing row carries the lock itself (markMonthLocked flags every row,
  // markMonthUnlocked clears them); only a brand-new row has to ask the month.
  const locked = before ? !!before.payrollLocked : await attendanceDayRepository.isMonthLocked(monthOf(date), session);
  const {
    leaveByDate, holidays, onDutyByDate, homeByDate, earlyOutByDate,
  } = facts || await calendarFacts(employee._id, date, date, employee.workSites || []);

  const fields = computeDay({
    date,
    shift: theShift,
    punches: dayPunches,
    leave: leaveByDate.get(date) || null,
    holiday: holidays.has(date),
    onDuty: onDutyByDate?.get(date) || null,
    earlyOut: earlyOutByDate?.get(date) || null,
    noClock: noClockOn(employee, date),
    today: istDate(now),
  });
  const set = {
    ...fields,
    workFromHome: homeByDate?.get(date) || null,
    month: monthOf(date),
    computedAt: now,
  };
  if (locked) {
    set.payrollLocked = true;
    if (before?.changedAfterLock || payrollChanged(before, set)) set.changedAfterLock = true;
  }
  return attendanceDayRepository.upsert(employee._id, date, set, session);
}

/**
 * Recompute every day in [from, to] for one employee (leave decisions, holiday
 * edits). Exported for the leave module (services/hr/leave notifyAttendance).
 * `storedOnly`: leave days nobody clocked on without a row; they are worked out when read.
 */
export async function recomputeDays(employeeId, from, to, { now = new Date(), storedOnly = false } = {}) {
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from) throw new AppError('from/to must be dates with from ≤ to', 400, { expose: true });
  const employee = await employeeRepository.findById(employeeId);
  if (!employee) return { recomputed: 0 };
  const shiftAt = await shiftsFor(employee);
  let n = 0;
  for (let d = from; d <= to && n < MAX_RECOMPUTE_DAYS; d = addDays(d, 1)) {
    // Only past days and today: a future day has no attendance to show yet.
    if (d > istDate(now)) break;
    const existing = storedOnly ? await attendanceDayRepository.find(employee._id, d) : undefined;
    if (storedOnly && !existing) continue;
    await recomputeDay(employee, d, { now, shift: shiftAt(d), existing });
    n += 1;
  }
  return { recomputed: n };
}

export const shapeDay = (d) => (d ? {
  date: d.date,
  status: d.status,
  onDuty: d.onDuty || null,
  noClock: !!d.noClock,
  workFromHome: d.workFromHome || null,
  firstIn: d.firstIn || null,
  lastOut: d.lastOut || null,
  workedMinutes: d.workedMinutes || 0,
  breakMinutes: d.breakMinutes || 0,
  lateMinutes: d.lateMinutes || 0,
  isLate: !!d.isLate,
  earlyMinutes: d.earlyMinutes || 0,
  isEarly: !!d.isEarly,
  lateMark: d.lateMark ?? (!!d.isLate && d.status === 'present'),
  earlyMark: !!d.earlyMark,
  earlyAllowed: !!d.earlyAllowed,
  ...DAY_NO_OVERTIME,
  autoClosed: !!d.autoClosed,
  needsReview: !!d.needsReview,
  payrollLocked: !!d.payrollLocked,
  changedAfterLock: !!d.changedAfterLock,
} : null);
