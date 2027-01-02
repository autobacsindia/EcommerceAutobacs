/**
 * Pure rules for the team views and the clock reminders. No I/O, so every
 * case (weekly off, holiday, half leave, overnight shift, late, stale window)
 * is unit-tested directly in tests/hrTeamRules.test.js.
 */
import { shiftWindow, weekday, MINUTE_MS } from '../attendance/time.js';
import { FALLBACK_SHIFT } from '../attendance/dayRules.js';
import { shiftAsOf, shiftIdOn } from '../attendance/workPlan.js';

/** "You haven't clocked in" fires this long after shift start + grace. */
export const CLOCK_IN_AFTER_MIN = 15;
/** "Forgot to clock out?" fires this long after shift end. */
export const CLOCK_OUT_AFTER_MIN = 60;
/** A reminder more than this late (cron down, deploy) is dropped, never sent stale. */
export const REMINDER_WINDOW_MIN = 180;

export const TODAY_GROUPS = Object.freeze(['present', 'late', 'on_leave', 'not_in', 'clocked_out', 'off']);

const idOf = (x) => (x == null ? '' : String(x));

/**
 * The shift an employee works on `date`: their own if active, else the company default,
 * else the built-in fallback. `shifts` is a Map(id → shift) of ACTIVE shifts.
 */
export function shiftOf(employee, shifts, defaultShift, date) {
  return shiftAsOf(shifts.get(shiftIdOn(employee, date)) || defaultShift || FALLBACK_SHIFT, date);
}

/** Holiday dates that apply to someone at `siteIds` (no sites on the holiday = everyone). */
export function holidaysFor(holidays, siteIds = []) {
  const sites = new Set((siteIds || []).map(idOf));
  const out = new Map();
  for (const h of holidays || []) {
    if (!h.sites?.length || h.sites.some((s) => sites.has(idOf(s)))) out.set(h.date, h.name);
  }
  return out;
}

/**
 * What kind of day `date` is for one employee, before any punch:
 *   { off: 'weekly_off'|'holiday'|null, holidayName, leaveHalves: 0|1|2 }
 */
export function dayKind({ date, shift, holidayDates, leaveHalves = 0 }) {
  if (holidayDates?.has(date)) return { off: 'holiday', holidayName: holidayDates.get(date) || '', leaveHalves };
  if ((shift.weeklyOff || []).includes(weekday(date))) return { off: 'weekly_off', holidayName: '', leaveHalves };
  return { off: null, holidayName: '', leaveHalves: Math.min(2, leaveHalves) };
}

/**
 * Is a reminder due for this employee on `date` at `now`?
 *   kind     'in' | 'out'
 *   punch    { count, last } for that date, or null (no punch)
 * Returns { due: boolean, reason } — reason names the rule that stopped it.
 */
export function reminderDue({
  kind, date, now, shift, holidayDates, leaveHalves = 0, punch = null,
}) {
  const k = dayKind({
    date, shift, holidayDates, leaveHalves,
  });
  if (k.off) return { due: false, reason: k.off };
  if (k.leaveHalves >= 2) return { due: false, reason: 'leave' };
  const { start, end } = shiftWindow(date, shift);
  let at;
  if (kind === 'in') {
    // A half-day leave may mean they come in for the second half: no nag.
    if (k.leaveHalves > 0) return { due: false, reason: 'leave' };
    if (punch && punch.count > 0) return { due: false, reason: 'punched' };
    at = new Date(start.getTime() + ((shift.graceMinutes || 0) + CLOCK_IN_AFTER_MIN) * MINUTE_MS);
  } else if (kind === 'out') {
    if (!punch || !punch.count || punch.last === 'out') return { due: false, reason: 'not_open' };
    at = new Date(end.getTime() + CLOCK_OUT_AFTER_MIN * MINUTE_MS);
  } else {
    throw new Error(`unknown reminder kind ${kind}`);
  }
  if (now < at) return { due: false, reason: 'not_yet' };
  if (now.getTime() - at.getTime() > REMINDER_WINDOW_MIN * MINUTE_MS) return { due: false, reason: 'stale' };
  return { due: true, reason: 'due', at };
}

/**
 * Today's group for one employee (the dashboard).
 *   punch  { firstIn, last, count } or null
 *   day    the AttendanceDay row (may be null)
 * Returns { group, late, lateMinutes }. `late` is a separate flag: a late
 * person is also in present/clocked_out, and the "late" group lists them.
 */
export function todayGroup({
  date, shift, holidayDates, leaveHalves = 0, punch = null, day = null, noClock = false,
}) {
  const k = dayKind({
    date, shift, holidayDates, leaveHalves,
  });
  if (punch && punch.count > 0) {
    let lateMinutes = 0;
    if (!k.off && punch.firstIn) {
      const { start } = shiftWindow(date, shift);
      const mins = Math.max(0, Math.floor((new Date(punch.firstIn) - start) / MINUTE_MS));
      // Late only past the grace, and not on a half-leave morning.
      if (mins > (shift.graceMinutes || 0) && k.leaveHalves === 0) lateMinutes = mins;
    }
    // The day row (when it exists) is the attendance module's verdict: prefer it.
    if (day && typeof day.isLate === 'boolean') lateMinutes = day.isLate ? (day.lateMinutes || lateMinutes || 1) : 0;
    return { group: punch.last === 'out' ? 'clocked_out' : 'present', late: lateMinutes > 0, lateMinutes };
  }
  if (k.leaveHalves > 0 || day?.status === 'leave' || day?.status === 'half_leave') return { group: 'on_leave', late: false, lateMinutes: 0 };
  if (k.off) return { group: 'off', late: false, lateMinutes: 0, off: k.off };
  // An admin who need not clock in is not "not in".
  if (noClock) return { group: 'off', late: false, lateMinutes: 0, off: 'no_clock' };
  return { group: 'not_in', late: false, lateMinutes: 0 };
}

/** Sum the leave halves per (employee, date) from approved requests' day snapshots. */
export function leaveIndex(requests, from, to) {
  const out = new Map(); // `${emp}|${date}` → { halves, leaveType }
  for (const r of requests || []) {
    for (const d of r.days || []) {
      if (d.date < from || d.date > to) continue;
      const key = `${idOf(r.employee)}|${d.date}`;
      const prev = out.get(key);
      out.set(key, { halves: Math.min(2, (prev?.halves || 0) + (Number(d.halves) || 0)), leaveType: idOf(r.leaveType) });
    }
  }
  return out;
}
