import employeeRepository from '../../repositories/hr/employeeRepository.js';
import attendanceDayRepository from '../../repositories/hr/attendanceDayRepository.js';
import attendancePunchRepository from '../../repositories/hr/attendancePunchRepository.js';
import teamOverviewRepository from '../../repositories/hr/teamOverviewRepository.js';
import { canAccessEmployee, isHrOrAdmin } from '../../middleware/hrAuth.js';
import { monthView } from '../hr/attendance/viewService.js';
import { shiftFor } from '../hr/attendance/dayService.js';
import { stateAfter } from '../hr/attendance/dayRules.js';
import {
  istDate, istInstant, addDays, monthOf,
} from '../hr/attendance/time.js';
import { getBalances } from '../hr/leave/balances.js';
import { listEmployeeLeave, leaveInbox } from '../hr/leave/requests.js';
import { listPendingOvertime } from '../hr/attendance/overtimeService.js';
import { todaySummary, todayPeople } from '../hr/team/today.js';
import { teamCalendar, MAX_SPAN_DAYS } from '../hr/team/calendar.js';
import { teamScope } from '../hr/team/scope.js';
import { CLOCK_OUT_AFTER_MIN } from '../hr/team/rules.js';
import { STAFF_TEAM_LABELS } from '../../config/staff.js';

/**
 * Sprocket's attendance and leave tools. READ ONLY, and every read goes
 * through the HR module's own services and access rules, exactly as the HR
 * panel and the employee app do:
 *   - my_attendance: the person's own record only (their EmployeeProfile).
 *   - team_attendance: teamScope() decides who is visible (HR/admin: everyone;
 *     a head: their team; a manager: their reports; anyone else: their own
 *     team's leave calendar only), and canAccessEmployee() guards one person.
 *
 * Never returned: salary, bank, ID numbers, phone, address, leave REASONS and
 * medical documents. Leave figures in the HR module are half-days; the model
 * gets days.
 */

const LIST_CAP = 10;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const days = (halves) => Math.round((Number(halves) || 0) * 5) / 10; // half-days → days (0.5 steps)
const clock = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
});
const timeOf = (d) => (d ? clock.format(new Date(d)) : null);
const teamName = (t) => STAFF_TEAM_LABELS[t] || t || '';

const statusWords = {
  present: 'present',
  half_day: 'half day',
  absent: 'absent',
  leave: 'on leave',
  half_leave: 'half-day leave',
  holiday: 'holiday',
  weekly_off: 'weekly off',
  holiday_worked: 'worked on a holiday',
};

/** An HR-module refusal (AppError 4xx) → a plain answer; anything else is a real failure. */
function refusal(err) {
  const code = err?.statusCode;
  if (code === 403) return { notAllowed: true, message: err.message || 'This is outside your access.' };
  if (code === 404) return { notFound: true, message: err.message || 'Not found.' };
  if (code === 400) return { badInput: true, message: err.message };
  throw err;
}
const tryRead = async (fn) => {
  try { return await fn(); } catch (err) { return refusal(err); }
};

/** Link to the HR panel's employee page — only for people who can open /hr. */
const personRef = (user, refs, e) => (isHrOrAdmin(user) && e?._id
  ? { ref: refs.add({ href: `/hr/employees/${e._id}`, label: e.name }) }
  : {});

/** A date the person named, or today/yesterday, never in the future. */
function pickDate(input, now, fallbackOffset = 0) {
  const today = istDate(now);
  const date = DATE_RE.test(input.date || '') ? input.date : addDays(today, fallbackOffset);
  if (date > today) return { error: `That date is in the future. Today is ${today}.` };
  return { date, today };
}

const NOT_SET_UP = { notSetUp: true, message: 'There is no HR profile for this person yet, so there is no attendance or leave record. HR can set it up.' };

// ── my_attendance ───────────────────────────────────────────────────────────

const balanceRows = (rows) => rows
  .filter((b) => b.granted || b.used || b.pending || b.balance)
  .map((b) => ({
    leaveType: b.leaveType?.name || b.leaveType?.code || 'Leave',
    availableDays: days(b.available),
    usedDays: days(b.used),
    pendingDays: days(b.pending),
  }));

const requestRow = (r) => ({
  number: r.number,
  leaveType: r.leaveTypeName || 'Leave',
  from: r.from,
  to: r.to,
  days: days(r.halfDays),
  status: String(r.status || '').replace('pending_head', 'waiting for the team head').replace('pending_hr', 'waiting for HR'),
});

/** What a month looked like for one employee: totals plus the days worth naming. */
async function monthFor(employee, month, now) {
  const view = await monthView(employee, month, now);
  const s = view.summary;
  const pick = (fn, map) => view.days.filter(fn).slice(-LIST_CAP).map(map);
  return {
    month,
    presentDays: s.presentDays,
    halfDays: s.halfDays,
    absentDays: s.absentDays,
    leaveDays: s.leaveDays,
    lateDays: s.lateCount,
    leftEarlyDays: s.earlyCount,
    lateMarks: s.marks,
    lossOfPayDaysFromMarks: s.marksLopDays,
    marksPerHalfDayLossOfPay: s.marksPerHalfDayLop,
    overtimeApprovedHours: Math.round((s.otApprovedMinutes / 60) * 10) / 10,
    overtimePendingHours: Math.round((s.otPendingMinutes / 60) * 10) / 10,
    daysWaitingForHrReview: s.unresolvedDays,
    lateOn: pick((d) => d.isLate, (d) => ({ date: d.date, minutesLate: d.lateMinutes, firstIn: timeOf(d.firstIn) })),
    forgotToClockOutOn: pick((d) => d.autoClosed, (d) => ({ date: d.date, closedAutomaticallyAt: timeOf(d.lastOut) })),
    absentOn: pick((d) => d.status === 'absent', (d) => d.date),
  };
}

async function myAttendance(user, input, { now }) {
  const employee = await employeeRepository.findByUser(user._id);
  if (!employee) return { ...NOT_SET_UP, message: 'You do not have an HR profile yet, so I cannot see your attendance or leave. Please ask HR to set it up.' };
  const today = istDate(now);
  const month = MONTH_RE.test(input.month || '') ? input.month : monthOf(today);
  if (month > monthOf(today)) return { badInput: true, message: `That month has not started yet. Today is ${today}.` };
  const year = Number(month.slice(0, 4));

  const [shift, punches, dayRow, monthRes, balances, requests] = await Promise.all([
    shiftFor(employee),
    attendancePunchRepository.listForDay(employee._id, today),
    attendanceDayRepository.find(employee._id, today),
    tryRead(() => monthFor(employee, month, now)),
    tryRead(() => getBalances(employee._id, year)),
    tryRead(() => listEmployeeLeave(employee._id, { limit: 5 })),
  ]);
  const state = stateAfter(punches);
  const firstIn = punches.find((p) => p.type === 'in');
  const last = punches[punches.length - 1];
  return {
    today: {
      date: today,
      shift: `${shift.start}–${shift.end}`,
      clockedIn: Boolean(firstIn),
      stillClockedIn: state === 'in' || state === 'break',
      onBreak: state === 'break',
      firstIn: timeOf(firstIn?.at),
      lastPunch: last ? `${{ in: 'clock in', out: 'clock out', break_start: 'break start', break_end: 'break end' }[last.type] || last.type} at ${timeOf(last.at)}` : null,
      ...(dayRow ? { status: statusWords[dayRow.status] || dayRow.status, minutesLate: dayRow.isLate ? dayRow.lateMinutes : 0 } : {}),
    },
    month: monthRes,
    leaveBalances: Array.isArray(balances) ? balanceRows(balances) : balances,
    recentLeaveRequests: Array.isArray(requests?.items) ? requests.items.map(requestRow) : requests,
    note: 'Leave is in days. To apply for leave or fix a punch, use the RV Employee app.',
  };
}

// ── team_attendance ─────────────────────────────────────────────────────────

const person = (user, refs, p) => ({
  ...personRef(user, refs, { _id: p.id, name: p.name }),
  name: p.name,
  team: teamName(p.team),
});

/** One day for everyone this person may see: counts, then who was late / not in / on leave. */
async function dayView(user, input, { refs, now }) {
  const picked = pickDate(input, now, 0);
  if (picked.error) return { badInput: true, message: picked.error };
  const { date, today } = picked;
  // The team views classify "today"; for an earlier day, ask as of that evening.
  const at = date === today ? now : istInstant(date, '23:00');
  const team = input.team || undefined;
  const summary = await todaySummary(user, { team }, at);
  const group = async (g) => (await todayPeople(user, { group: g, team, limit: LIST_CAP }, at)).items;
  const [late, notIn, onLeave] = await Promise.all([group('late'), group('not_in'), group('on_leave')]);
  return {
    date,
    ...(date === today ? {} : { note: '"notIn" on a past day means they never clocked in that day (and were not on leave or off).' }),
    people: summary.total,
    counts: {
      present: summary.counts.present + summary.counts.clocked_out,
      late: summary.counts.late,
      onLeave: summary.counts.on_leave,
      notIn: summary.counts.not_in,
      off: summary.counts.off,
    },
    late: late.map((p) => ({ ...person(user, refs, p), minutesLate: p.lateMinutes, firstIn: timeOf(p.firstIn), shiftStart: p.shift?.start })),
    notIn: notIn.map((p) => person(user, refs, p)),
    onLeave: onLeave.map((p) => person(user, refs, p)),
    ...(summary.truncated ? { truncated: true } : {}),
  };
}

/** Who did not clock out on a day: the auto-close cron closed their day at the shift end. */
async function missedClockOut(user, input, { refs, now }) {
  const picked = pickDate(input, now, -1);
  if (picked.error) return { badInput: true, message: picked.error };
  const { date, today } = picked;
  const { query } = await teamScope(user, 'manage', { team: input.team || undefined });
  const employees = await teamOverviewRepository.employees(query, 2000);
  const byId = new Map(employees.map((e) => [String(e._id), e]));
  const rows = employees.length ? await attendanceDayRepository.listForEmployeesOn(employees.map((e) => e._id), date) : [];
  const closed = rows.filter((d) => d.autoClosed);

  // Today: anyone still clocked in an hour after their shift ended (auto-close runs late at night).
  let stillIn = [];
  if (date === today) {
    const present = await todayPeople(user, { group: 'present', team: input.team || undefined, limit: 100 }, now);
    const nowHHMM = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(now);
    const plus = (hhmm, min) => {
      const [h, m] = hhmm.split(':').map(Number);
      const t = h * 60 + m + min;
      return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    };
    stillIn = present.items
      .filter((p) => p.shift?.end && p.shift.end > p.shift.start && nowHHMM >= plus(p.shift.end, CLOCK_OUT_AFTER_MIN))
      .map((p) => ({ ...person(user, refs, p), shiftEnded: p.shift.end }));
  }

  return {
    date,
    meaning: 'These people did not clock out. Their day was closed automatically at their shift end, so no overtime counts for it; HR can correct the time.',
    count: closed.length,
    forgotToClockOut: closed.slice(0, LIST_CAP * 2).map((d) => {
      const e = byId.get(String(d.employee));
      return {
        ...personRef(user, refs, e),
        name: e?.name || 'Unknown',
        team: teamName(e?.team),
        firstIn: timeOf(d.firstIn),
        closedAutomaticallyAt: timeOf(d.lastOut),
      };
    }),
    ...(date === today ? { stillClockedInAfterShift: stillIn } : {}),
  };
}

/** Who was late most often in a month. */
async function monthLate(user, input, { refs, now }) {
  const today = istDate(now);
  const month = MONTH_RE.test(input.month || '') ? input.month : monthOf(today);
  if (month > monthOf(today)) return { badInput: true, message: `That month has not started yet. Today is ${today}.` };
  const { query } = await teamScope(user, 'manage', { team: input.team || undefined });
  const employees = await teamOverviewRepository.employees(query, 2000);
  const byId = new Map(employees.map((e) => [String(e._id), e]));
  const rows = employees.length ? await attendanceDayRepository.monthLateCounts(employees.map((e) => e._id), month, LIST_CAP * 2) : [];
  return {
    month,
    peopleChecked: employees.length,
    peopleLateAtLeastOnce: rows.length,
    mostLate: rows.map((r) => {
      const e = byId.get(String(r._id));
      return {
        ...personRef(user, refs, e),
        name: e?.name || 'Unknown',
        team: teamName(e?.team),
        lateDays: r.lateDays,
        totalMinutesLate: r.lateMinutes,
        lateMarks: r.lateMarks,
      };
    }),
  };
}

/** Who is on leave between two dates (default: today and the next 6 days). */
async function leaveCalendar(user, input, { now }) {
  const today = istDate(now);
  const from = DATE_RE.test(input.from || '') ? input.from : (DATE_RE.test(input.date || '') ? input.date : today);
  const to = DATE_RE.test(input.to || '') ? input.to : (DATE_RE.test(input.date || '') && !input.from ? input.date : addDays(from, 6));
  if (to < from) return { badInput: true, message: 'The end date is before the start date.' };
  const cal = await teamCalendar(user, { from, to, team: input.team || undefined });
  // One line per person: their dates collapsed.
  const byPerson = new Map();
  for (const l of cal.leave) {
    const k = l.employeeId;
    if (!byPerson.has(k)) byPerson.set(k, { name: l.name, team: teamName(l.team), leaveType: l.leaveType, dates: [], halfDays: 0 });
    const p = byPerson.get(k);
    p.dates.push(l.date);
    p.halfDays += l.half ? 1 : 2;
  }
  const people = [...byPerson.values()].map((p) => ({
    name: p.name, team: p.team, leaveType: p.leaveType, days: days(p.halfDays), from: p.dates[0], to: p.dates[p.dates.length - 1],
  }));
  return {
    from,
    to,
    whoCanBeSeen: cal.scope === 'hr' ? 'everyone' : 'your team',
    count: people.length,
    onLeave: people.slice(0, LIST_CAP * 2),
    holidays: (cal.holidays || []).slice(0, LIST_CAP).map((h) => ({ date: h.date, name: h.name })),
    note: `Leave reasons are private and not shown. At most ${MAX_SPAN_DAYS} days at a time.`,
  };
}

async function leaveRequests(user, _input, { refs }) {
  const inbox = await leaveInbox(user, { limit: LIST_CAP });
  return {
    waitingFor: isHrOrAdmin(user) ? 'HR' : 'you (team head)',
    count: inbox.items.length,
    ...(inbox.nextCursor ? { more: true } : {}),
    requests: inbox.items.map((r) => ({
      ...(isHrOrAdmin(user) ? { ref: refs.add({ href: '/hr/leave', label: `Leave ${r.number}` }) } : {}),
      name: r.employeeName || 'Unknown',
      ...requestRow(r),
      ...(r.needsManagement ? { needsAdminBecauseTeamClash: true } : {}),
      requestedOn: istDate(r.createdAt),
    })),
    note: 'Approve or reject in the HR panel (Leave) or the RV Employee app. Reasons are private and not shown here.',
  };
}

async function overtime(user, input) {
  const q = await listPendingOvertime(user, { limit: LIST_CAP, team: input.team || undefined });
  return {
    count: q.items.length,
    ...(q.nextCursor ? { more: true } : {}),
    waiting: q.items.map((r) => ({
      name: r.employee?.name || 'Unknown',
      team: teamName(r.employee?.team),
      date: r.date,
      overtimeHours: Math.round(((r.overtimeMinutes || 0) / 60) * 10) / 10,
    })),
    note: 'Approve overtime in the HR panel (Overtime).',
  };
}

/** Find one employee by name among the people this person may see. */
async function findPerson(user, name) {
  const { query } = await teamScope(user, 'manage');
  const safe = String(name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!safe) return { error: { badInput: true, message: 'Say whose record you mean.' } };
  const found = await teamOverviewRepository.employees({ ...query, name: new RegExp(`(^|\\s)${safe}`, 'i') }, 10);
  if (!found.length) return { error: { notFound: true, message: `I could not find "${name}" among the people you can see.` } };
  if (found.length > 1) {
    return { error: { ambiguous: true, message: 'More than one person matches. Ask which one.', matches: found.slice(0, 10).map((e) => ({ name: e.name, team: teamName(e.team) })) } };
  }
  return { employee: await employeeRepository.findById(found[0]._id) };
}

/** One employee's month and leave balance — only where the HR rules allow it. */
async function personView(user, input, { refs, now }) {
  if (!input.name) return { badInput: true, message: 'Say whose record you mean.' };
  const { employee, error } = await findPerson(user, input.name);
  if (error) return error;
  const seeAttendance = canAccessEmployee(user, employee, 'attendance');
  const seeLeave = canAccessEmployee(user, employee, 'leave');
  if (!seeAttendance && !seeLeave) return { notAllowed: true, message: 'This person\'s record is outside your access.' };
  const today = istDate(now);
  const month = MONTH_RE.test(input.month || '') ? input.month : monthOf(today);
  const [monthRes, balances] = await Promise.all([
    seeAttendance ? tryRead(() => monthFor(employee, month, now)) : null,
    seeLeave ? tryRead(() => getBalances(employee._id, Number(month.slice(0, 4)))) : null,
  ]);
  return {
    ...personRef(user, refs, employee),
    name: employee.name,
    team: teamName(employee.team),
    ...(monthRes ? { month: monthRes } : {}),
    ...(balances ? { leaveBalances: Array.isArray(balances) ? balanceRows(balances) : balances } : {}),
  };
}

const VIEWS = {
  day: dayView,
  missed_clock_out: missedClockOut,
  month_late: monthLate,
  on_leave: leaveCalendar,
  leave_requests: leaveRequests,
  overtime,
  person: personView,
};
export const TEAM_ATTENDANCE_VIEWS = Object.freeze(Object.keys(VIEWS));

async function teamAttendance(user, input, ctx) {
  const view = VIEWS[input.view] ? input.view : 'day';
  if (input.date && !DATE_RE.test(input.date)) return { badInput: true, message: 'Dates look like 2026-12-10.' };
  return tryRead(() => VIEWS[view](user, input, ctx));
}

export const hrRunners = { my_attendance: myAttendance, team_attendance: teamAttendance };
