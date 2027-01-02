/**
 * Read side: an employee's month, HR's "today" board, the app's status screen,
 * and the payroll exports (monthSummary / markMonthLocked / changedAfterLock).
 *
 * Days nobody punched on have no AttendanceDay row. They are computed on the
 * fly from the same pure rules (dayRules.computeDay) — absent, weekly off,
 * holiday or leave — without writing, so a month read never fans out into writes.
 */
import { MONTH_NO_OVERTIME } from './noOvertime.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import attendanceDayRepository from '../../../repositories/hr/attendanceDayRepository.js';
import attendancePunchRepository from '../../../repositories/hr/attendancePunchRepository.js';
import { sitesFor } from './sitesFor.js';
import { MONTH_RE } from '../../../config/hr.js';
import { isHrOrAdmin, isActiveStaffUser } from '../../../middleware/hrAuth.js';
import { getsReminders, isOffice, officeUserIds } from './adminExempt.js';
import { listEmployees } from '../employeeService.js';
import { faceStatus } from '../face/faceService.js';
import { fail } from './errors.js';
import { computeDay, stateAfter, NEXT_TYPES } from './dayRules.js';
import { shapeDay, shiftsFor } from './dayService.js';
import { calendarFacts } from './calendar.js';
import { noClockOn } from './workPlan.js';
import { isEmployedOn } from './employment.js';
import { shapePunch, workdayFor } from './punchService.js';
import { listDevices } from './devices.js';
import { istDate, monthDates, addDays, weekday, shiftOn } from './time.js';
import { myReasons } from './reasonService.js';
import { summariseAttendanceMonth, shiftLengthMinutes } from './monthRules.js';
import { getHrSettings } from '../settings.js';

const CHANGED_AFTER_LOCK_MAX = 5000;

/**
 * Every day of `month` up to today: stored rows, plus computed rows for days
 * without one. Also returns the inputs it read (shift, leave/holiday facts), so
 * the payroll summary does not read them twice.
 */
export async function loadMonth(employee, month, now = new Date()) {
  if (!MONTH_RE.test(String(month))) throw fail('month must look like 2026-12', 400);
  const today = istDate(now);
  const dates = monthDates(month).filter((d) => d <= today);
  const shiftAt = await shiftsFor(employee);
  const shift = shiftAt(dates[dates.length - 1] || `${month}-01`); // the latest, for the shift length
  if (!dates.length) return { days: [], shift, facts: { leaveByDate: new Map(), holidays: new Set(), onDutyByDate: new Map(), homeByDate: new Map() } };
  const [rows, facts] = await Promise.all([
    attendanceDayRepository.listMonth(employee._id, month),
    calendarFacts(employee._id, dates[0], dates[dates.length - 1], employee.workSites || []),
  ]);
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const days = dates.map((date) => {
    const stored = byDate.get(date);
    if (stored) return { ...shapeDay(stored), stored: true };
    const c = computeDay({
      date, shift: shiftAt(date), noClock: noClockOn(employee, date), punches: [], leave: facts.leaveByDate.get(date) || null, holiday: facts.holidays.has(date), onDuty: facts.onDutyByDate?.get(date) || null, today,
    });
    return {
      ...shapeDay({
        ...c, date, workFromHome: facts.homeByDate?.get(date) || null,
      }),
      stored: false,
    };
  });
  return { days, shift, facts };
}

async function monthDays(employee, month, now = new Date()) {
  return (await loadMonth(employee, month, now)).days;
}

export const inEmployment = isEmployedOn;

function summarise(employee, month, days) {
  const s = {
    daysInMonth: monthDates(month).length,
    presentDays: 0,
    halfDays: 0,
    absentDays: 0,
    leaveDays: 0,
    holidayDays: 0,
    weeklyOffDays: 0,
    workFromHomeDays: 0, // worked at home; already inside presentDays/halfDays
    onDutyDays: 0, // already inside presentDays/halfDays; shown so the employee sees why
    lateMarks: 0,
    earlyMarks: 0,
    unresolvedDays: 0,
  };
  for (const d of days) {
    if (!inEmployment(employee, d.date)) continue;
    switch (d.status) {
      case 'present': s.presentDays += 1; break;
      case 'half_day': s.halfDays += 1; break;
      case 'absent': s.absentDays += 1; break;
      case 'leave': s.leaveDays += 1; break;
      case 'half_leave': s.leaveDays += 0.5; s.presentDays += 0.5; break;
      case 'holiday': case 'holiday_worked': s.holidayDays += 1; break;
      case 'weekly_off': s.weeklyOffDays += 1; break;
      default: break;
    }
    if (d.workFromHome && (d.status === 'present' || d.status === 'half_day')) s.workFromHomeDays += d.workFromHome === 'full' ? 1 : 0.5;
    if (d.onDuty) s.onDutyDays += d.onDuty === 'full' ? 1 : 0.5;
    if (d.lateMark) s.lateMarks += 1;
    if (d.earlyMark) s.earlyMarks += 1;
    if (d.needsReview) s.unresolvedDays += 1;
  }
  return s;
}

/**
 * The month screen (app "My attendance", HR employee page). `summary` also
 * carries the policy counts the employee is paid on: lateCount, earlyCount,
 * marks, marksLopDays (monthRules.js), and overtime zeros for older app versions.
 */
export async function monthView(employee, month, now = new Date()) {
  const [{ days, shift, facts }, settings] = await Promise.all([loadMonth(employee, month, now), getHrSettings()]);
  const policy = summariseAttendanceMonth({
    month,
    days,
    leaveByDate: facts.leaveByDate,
    employment: employee,
    shiftMinutes: shiftLengthMinutes(shift, month),
    marksPerHalfDayLop: settings.marksPerHalfDayLop ?? 3,
  });
  return {
    month,
    // `outsideEmployment`: before the joining date / after the last day. Not counted; the app must not call it Absent.
    days: days.map((d) => (inEmployment(employee, d.date) ? d : { ...d, outsideEmployment: true })),
    summary: {
      ...summarise(employee, month, days),
      lateCount: policy.lateCount,
      earlyCount: policy.earlyCount,
      marks: policy.marks,
      marksPerHalfDayLop: policy.marksPerHalfDayLop,
      marksLopDays: policy.marksLopDays,
      ...MONTH_NO_OVERTIME,
    },
  };
}

// ── Payroll exports (docs/ADR-hr-system.md §4) ───────────────────────────────
/**
 * { daysInMonth, presentDays, halfDays, absentDays, leaveDays, holidayDays,
 *   weeklyOffDays, lateMarks, earlyMarks, unresolvedDays }
 * (The app's month screen. Payroll uses monthAttendanceSummary — monthPolicy.js.)
 * Days before joinDate / after exitDate are not counted in any bucket (payroll
 * pro-rates on those dates). 'half_leave' counts ½ leave + ½ present;
 * 'holiday_worked' (a holiday or weekly off with punches) counts as a holiday;
 * what is given for it is a comp-off (services/hr/leave).
 */
export async function monthSummary(employeeId, month, { now = new Date() } = {}) {
  const employee = await employeeRepository.findById(employeeId);
  if (!employee) throw fail('Employee not found', 404);
  const days = await monthDays(employee, month, now);
  return summarise(employee, month, days);
}

/** Payroll locked `month`: flag every day row (and remember the lock for days that get a row later). */
export async function markMonthLocked(month, session = null) {
  if (!MONTH_RE.test(String(month))) throw fail('month must look like 2026-12', 400);
  await attendanceDayRepository.setMonthLock(month, true, new Date(), session);
  const r = await attendanceDayRepository.flagMonth(month, { payrollLocked: true, changedAfterLock: false }, session);
  return { flagged: r.modifiedCount ?? 0 };
}

/** Payroll unlocked `month` (to recompute): rows stop being flagged as changed-after-lock. */
export async function markMonthUnlocked(month, session = null) {
  if (!MONTH_RE.test(String(month))) throw fail('month must look like 2026-12', 400);
  await attendanceDayRepository.setMonthLock(month, false, new Date(), session);
  const r = await attendanceDayRepository.flagMonth(month, { payrollLocked: false, changedAfterLock: false }, session);
  return { unflagged: r.modifiedCount ?? 0 };
}

/** Days of a locked month that changed after the lock: [{ employee, date, status, workedMinutes }]. */
export async function changedAfterLock(month) {
  if (!MONTH_RE.test(String(month))) throw fail('month must look like 2026-12', 400);
  const rows = await attendanceDayRepository.listChangedAfterLock(month, CHANGED_AFTER_LOCK_MAX);
  return rows.map((r) => ({
    employee: String(r.employee), date: r.date, status: r.status, workedMinutes: r.workedMinutes,
  }));
}

// ── Today board ──────────────────────────────────────────────────────────────
/**
 * HR/admin: everyone (optionally one team); an active team head: their own
 * team only, whatever `team` they ask for. Anyone else: 403.
 */
export async function todayBoard(actor, { team, cursor, limit } = {}, now = new Date()) {
  let teamFilter = team || undefined;
  if (!isHrOrAdmin(actor)) {
    if (!(isActiveStaffUser(actor) && actor.staff.isHead === true && actor.staff.team)) {
      throw fail('Only HR, an administrator or a team head can see this', 403);
    }
    teamFilter = actor.staff.team;
  }
  const date = istDate(now);
  const pageOf = await listEmployees({
    status: 'current', team: teamFilter, cursor, limit,
  });
  const ids = pageOf.items.map((e) => e.id);
  const days = ids.length ? await attendanceDayRepository.listForEmployeesOn(ids, date) : [];
  const byEmployee = new Map(days.map((d) => [String(d.employee), d]));
  return {
    date,
    items: pageOf.items.map((e) => {
      const d = byEmployee.get(e.id);
      return {
        employee: { id: e.id, name: e.name, employeeCode: e.employeeCode, team: e.team, designation: e.designation },
        day: d ? shapeDay(d) : null,
        state: d ? (d.lastOut && !d.needsReview ? 'out' : 'in') : 'not_in',
      };
    }),
    nextCursor: pageOf.nextCursor,
  };
}

// ── The app's status screen ──────────────────────────────────────────────────
/** How many days ahead the phone may schedule clock-in alarms (it has no internet promise). */
export const ALARM_PLAN_DAYS = 8;

/**
 * Days in [from, from + days) the clock-in alarm must stay quiet, and why.
 * Pure (unit-tested): weekly off, holiday, full leave, half-day leave (the
 * second half may be when they come in, so no "not clocked in" alarm either).
 * `shift`: the shift, or (date) → the shift of that day.
 */
export function quietDays(from, days, shift, { holidays = new Set(), leaveByDate = new Map(), onDutyByDate = new Map() } = {}) {
  const out = {};
  for (let i = 0; i < days; i += 1) {
    const d = addDays(from, i);
    if (holidays.has(d)) out[d] = 'holiday';
    else if (((typeof shift === 'function' ? shift(d) : shift).weeklyOff || []).includes(weekday(d))) out[d] = 'weekly_off';
    else if ((leaveByDate.get(d)?.halves || 0) >= 2) out[d] = 'leave';
    else if ((leaveByDate.get(d)?.halves || 0) > 0) out[d] = 'half_leave';
    // Approved on-duty: they are working elsewhere, so no "not clocked in" alarm (a
    // half day may come in for the other half, like half_leave).
    else if (onDutyByDate.get(d)) out[d] = onDutyByDate.get(d) === 'full' ? 'on_duty' : 'half_on_duty';
  }
  return out;
}

/** The alarm block of the status: what the phone needs to ring at the right times, offline. */
export function alarmPlan({
  settings, shift, punches, reasons, quiet, exempt = false, startByDate = {},
}) {
  const breaks = punches.filter((p) => p.type === 'break_start');
  const last = punches[punches.length - 1];
  // `exempt` (an admin or HR login that did not ask for alarms): every alarm off, so the phone schedules and rings nothing.
  return {
    enabled: {
      clockIn: !exempt && settings.alarmClockIn !== false,
      clockOut: !exempt && settings.alarmClockOut !== false,
      leftArea: !exempt && settings.alarmLeftArea !== false,
      breakOver: !exempt && settings.alarmBreakOver !== false,
    },
    graceMinutes: shift.graceMinutes || 0,
    repeatMinutes: settings.alarmRepeatMinutes || 5,
    repeatTimes: settings.alarmRepeatTimes || 3,
    breaks: {
      perDay: settings.breaksPerDay ?? 2,
      minutes: settings.breakMinutes || 30,
      used: breaks.length,
      // The open break, if the last punch started one.
      startedAt: last?.type === 'break_start' ? last.at : null,
    },
    quietDays: quiet,
    // Shift start on each planned day: hours can change between today and then.
    startByDate,
    answers: reasons,
  };
}

/** Everything the app needs to draw the punch screen, in one call. */
export async function myStatus(employee, now = new Date()) {
  // The workday on screen is the one the NEXT punch would land on: yesterday's
  // while it is still open (clocked in at 23:30, now 00:30), else today. Reading
  // only today showed "clocked out" after midnight, with no Clock out button.
  const today = istDate(now);
  const yesterday = addDays(today, -1);
  const [todayPunches, yesterdayPunches] = await Promise.all([
    attendancePunchRepository.listForDay(employee._id, today),
    attendancePunchRepository.listForDay(employee._id, yesterday),
  ]);
  const date = workdayFor('out', now, { [today]: todayPunches, [yesterday]: yesterdayPunches });
  const punches = date === today ? todayPunches : yesterdayPunches;
  const [face, shiftAt, sites, day, devices, settings, calendar, reasons] = await Promise.all([
    faceStatus(employee._id),
    shiftsFor(employee),
    sitesFor(employee),
    attendanceDayRepository.find(employee._id, date),
    listDevices(employee._id),
    getHrSettings(),
    calendarFacts(employee._id, date, addDays(date, ALARM_PLAN_DAYS - 1), employee.workSites || []),
    myReasons(employee, date),
  ]);
  const office = await officeUserIds();
  const state = stateAfter(punches);
  const quiet = quietDays(date, ALARM_PLAN_DAYS, shiftAt, calendar);
  // Once clocked out, the shift shown is the next working day's. The phone plans the coming
  // days' alarms from this one shift, so on the eve of a change of hours it must be the new one.
  const nextWorkday = Array.from({ length: ALARM_PLAN_DAYS - 1 }, (_, i) => addDays(date, i + 1)).find((d) => !quiet[d]);
  const shown = state === 'out' && nextWorkday ? nextWorkday : date;
  const shift = shiftOn(shown, shiftAt(shown));
  return {
    date,
    // The live clocks in the app run on this, not on a phone clock that may be wrong.
    now: now.toISOString(),
    face,
    manualAttendance: !!employee.manualAttendance,
    // An admin or HR may clock in anywhere. An approved home day opens the fence for that day. Apps already installed read
    // only `anywhereAllowed`, so it is folded in here; newer ones say "from home".
    anywhereAllowed: isOffice(employee, office) || !!employee.anywhereAllowed || calendar.homeByDate.has(date),
    workFromHome: calendar.homeByDate.get(date) || null,
    shift: {
      id: shift._id ? String(shift._id) : null,
      name: shift.name || 'Standard',
      start: shift.start,
      end: shift.end,
      weeklyOff: shift.weeklyOff,
      graceMinutes: shift.graceMinutes || 0,
      // Break minutes a day that count as worked time, so the app's live clock follows computeDay.
      breakAllowanceMinutes: shift.breakAllowanceMinutes || 0,
    },
    sites: sites.map((s) => ({
      id: String(s._id), name: s.name, lat: s.lat, lng: s.lng, radiusM: s.radiusM,
    })),
    // The punch refuses a fix less precise than this; the app's live
    // inside/outside sign uses it to say "not precise enough" before a tap.
    gpsMaxAccuracyM: settings.gpsMaxAccuracyM,
    // False: an Admin who need not clock in; the day counts as a full day.
    clockNeeded: !noClockOn(employee, date),
    today: {
      state, allowedTypes: NEXT_TYPES[state], punches: punches.map((p) => shapePunch(p)), day: shapeDay(day),
    },
    devices: devices.filter((d) => d.active || d.pendingApproval),
    alarms: alarmPlan({
      settings, shift, punches, reasons, quiet, exempt: !getsReminders(employee, office) || noClockOn(employee, date),
      startByDate: Object.fromEntries(Array.from({ length: ALARM_PLAN_DAYS }, (_, i) => addDays(date, i)).map((d) => [d, shiftOn(d, shiftAt(d)).start])),
    }),
  };
}
