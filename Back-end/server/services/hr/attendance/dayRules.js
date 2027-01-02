/**
 * The attendance rules for ONE day, as a pure function: punches + shift + leave
 * + holiday in, the AttendanceDay figures out. Pure so every rule (late, half
 * day, breaks, overnight, auto-close) is unit-tested without a DB,
 * and so monthSummary can compute days nobody punched on without writing rows.
 */
import {
  shiftOn, shiftWindow, minutesBetween, weekday, MINUTE_MS,
} from './time.js';

/**
 * Used when an employee has no shift and the company has no default shift yet.
 * No start/end here on purpose: they are the company's office hours of the day in
 * question (time.js shiftOn, config/officeHours.js). An office day is 480 minutes on
 * the clock; breaks up to breakAllowanceMinutes count as worked time, so a day with a
 * lunch hour is still a full one.
 */
export const FALLBACK_SHIFT = Object.freeze({
  _id: null,
  graceMinutes: 10,
  earlyGraceMinutes: 10,
  latesPerHalfDayLop: 3,
  halfDayMinMinutes: 270,
  absentBelowMinutes: 120,
  fullDayMinutes: 480,
  breakAllowanceMinutes: 60,
  weeklyOff: Object.freeze([0]),
});

/**
 * Walk the ACCEPTED punches in time order. Out-of-sequence rows (only possible
 * from HR manual entries) are skipped rather than trusted.
 */
export function walkPunches(punches) {
  let state = 'none';
  let sessionStart = null;
  let breakStart = null;
  let sessionMinutes = 0;
  let breakMinutes = 0;
  let firstIn = null;
  let lastOut = null;
  let autoClosed = false;
  for (const p of punches) {
    if (p.status !== 'accepted') continue;
    if (p.type === 'in' && (state === 'none' || state === 'out')) {
      sessionStart = p.at; firstIn = firstIn || p.at; state = 'in';
    } else if (p.type === 'break_start' && state === 'in') {
      breakStart = p.at; state = 'break';
    } else if (p.type === 'break_end' && state === 'break') {
      breakMinutes += minutesBetween(breakStart, p.at); state = 'in';
    } else if (p.type === 'out' && (state === 'in' || state === 'break')) {
      if (state === 'break') breakMinutes += minutesBetween(breakStart, p.at);
      sessionMinutes += minutesBetween(sessionStart, p.at);
      lastOut = p.at;
      if (p.source === 'auto_close') autoClosed = true;
      state = 'out';
    }
  }
  return {
    state, firstIn, lastOut, sessionMinutes, breakMinutes, autoClosed, open: state === 'in' || state === 'break',
  };
}

/**
 * Which punch types may come next after `state` (the app's buttons, and the
 * server's sequence rule).
 */
export const NEXT_TYPES = Object.freeze({
  none: ['in'],
  out: ['in'],
  in: ['break_start', 'out'],
  break: ['break_end', 'out'],
});

/** Is the list (time order, accepted + pending) a valid sequence? */
export function isValidSequence(punches) {
  let state = 'none';
  for (const p of punches) {
    if (!NEXT_TYPES[state].includes(p.type)) return false;
    state = { in: 'in', out: 'out', break_start: 'break', break_end: 'in' }[p.type];
  }
  return true;
}

/**
 * May HR's punch (a correction or a manual one) join the day? The automatic
 * clock-out is only a stand-in for a time nobody gave, so when it is the one
 * thing in the way of a real clock-out it gives way: `replaces` is that punch.
 * A clock-out a person made is never replaced.
 *
 * @returns {{ ok: boolean, replaces: object|null }}
 */
export function fitHrPunch(dayPunches, added) {
  const fits = (list) => isValidSequence([...list, added].sort((a, b) => new Date(a.at) - new Date(b.at)));
  if (fits(dayPunches)) return { ok: true, replaces: null };
  const auto = added.type === 'out' ? dayPunches.find((p) => p.type === 'out' && p.source === 'auto_close') : null;
  if (auto && fits(dayPunches.filter((p) => p !== auto))) return { ok: true, replaces: auto };
  return { ok: false, replaces: null };
}

/** State after a time-ordered list of punches (accepted + pending). */
export function stateAfter(punches) {
  let state = 'none';
  for (const p of punches) {
    if (NEXT_TYPES[state].includes(p.type)) state = { in: 'in', out: 'out', break_start: 'break', break_end: 'in' }[p.type];
  }
  return state;
}

const floorMinute = (at) => Math.floor(new Date(at).getTime() / MINUTE_MS);
/** Whole clock minutes `firstIn` is after `start` (0 when on time or early). */
const clockLate = (firstIn, start) => Math.max(0, floorMinute(firstIn) - floorMinute(start));
/** Whole clock minutes `lastOut` is before `end` (0 when at or after the end). */
const clockEarly = (lastOut, end) => Math.max(0, floorMinute(end) - floorMinute(lastOut));

/**
 * @param {object} a
 * @param {string} a.date        IST workday
 * @param {object} a.shift       HrShift (or FALLBACK_SHIFT)
 * @param {Array}  a.punches     that workday's punches (accepted + pending), time order
 * @param {object} [a.leave]     { halves: 1|2, paid } or null
 * @param {string} [a.onDuty]    approved on-duty: 'full' | 'first_half' | 'second_half' | null.
 *                               Work away from the office counts as PRESENT: a full day is
 *                               present without punches; a half day credits half a shift, so
 *                               the other half must still be worked (no punches → half day).
 *                               The covered half never carries a late/early mark.
 * @param {string} [a.earlyOut]  approved "leave early" time, IST 'HH:mm'. Leaving at that minute or
 *                               later carries no early mark; it changes nothing else.
 * @param {boolean}[a.noClock]   clocking in is not needed that day (workPlan.js): a working day is
 *                               present whatever the punches say, with no marks.
 * @param {boolean}[a.holiday]
 * @param {string} a.today       IST date "now", to tell past days from today
 * @returns the AttendanceDay fields (without employee/locks)
 */
export function computeDay({
  date, shift = FALLBACK_SHIFT, punches = [], leave = null, holiday = false, today, onDuty = null, earlyOut = null, noClock = false,
}) {
  const w = walkPunches(punches);
  const pending = punches.some((p) => p.status === 'pending_review');
  const isPast = date < today;
  const weeklyOff = (shift.weeklyOff || []).includes(weekday(date));
  const hasWork = !!w.firstIn;

  // Breaks within the allowance are paid time; only the excess is deducted.
  const excessBreak = Math.max(0, w.breakMinutes - (shift.breakAllowanceMinutes || 0));
  const workedMinutes = Math.max(0, w.sessionMinutes - excessBreak);

  const closed = hasWork && !(w.open && !isPast);
  // On-duty only applies on a working day without leave (the server never lets a
  // day be both leave and on-duty; leave wins here if old data ever disagrees).
  const od = !holiday && !weeklyOff && !(leave?.halves > 0) && onDuty ? onDuty : null;
  const odCredit = (shift.fullDayMinutes ?? FALLBACK_SHIFT.fullDayMinutes) / 2;
  let status;
  if (holiday || weeklyOff) status = hasWork ? 'holiday_worked' : (holiday ? 'holiday' : 'weekly_off');
  else if (leave?.halves >= 2) status = 'leave';
  else if (leave?.halves === 1) status = 'half_leave';
  else if (od === 'full' || noClock) status = 'present';
  else if (!hasWork) status = od ? 'half_day' : 'absent';
  else if (!closed) status = 'present'; // still at work today
  else if (od) status = workedMinutes + odCredit >= shift.halfDayMinMinutes ? 'present' : 'half_day';
  else if (workedMinutes < (shift.absentBelowMinutes ?? FALLBACK_SHIFT.absentBelowMinutes)) status = 'absent';
  else status = workedMinutes >= shift.halfDayMinMinutes ? 'present' : 'half_day';

  // Late / early are measured on a normal working day without leave, by the
  // CLOCK MINUTE (seconds dropped): with a 09:00 start and 10 min grace, 09:10:59
  // is on time and 09:11 is late; with a 17:00 end, leaving at 16:50 is fine
  // and 16:49 is early. That is what the employee and HR read on the clock.
  const workingDay = hasWork && !noClock && (status === 'present' || status === 'half_day');
  const { start, end } = shiftWindow(date, shift);
  // The on-duty half is spent elsewhere: arriving after it is not late, leaving for it is not early.
  const lateMinutes = workingDay && od !== 'full' && od !== 'first_half' ? clockLate(w.firstIn, start) : 0;
  const isLate = lateMinutes > (shift.graceMinutes || 0);
  // Early only once the day is closed by a real punch: the auto-close punch is
  // at the shift end by definition, and an open day has not ended yet.
  const earlyMinutes = workingDay && closed && w.lastOut && od !== 'full' && od !== 'second_half' ? clockEarly(w.lastOut, end) : 0;
  const isEarly = earlyMinutes > (shift.earlyGraceMinutes ?? FALLBACK_SHIFT.earlyGraceMinutes);
  // A mark only on a full 'present' day: a short day already costs pay.
  const lateMark = isLate && status === 'present';
  const outAt = earlyOut ? shiftWindow(date, { ...shiftOn(date, shift), end: earlyOut }).end : null;
  const earlyAllowed = isEarly && !!outAt && clockEarly(w.lastOut, outAt) === 0;
  const earlyMark = isEarly && status === 'present' && !earlyAllowed;

  return {
    shift: shift._id || null,
    status,
    onDuty: od,
    noClock,
    firstIn: w.firstIn || null,
    lastOut: w.lastOut || null,
    workedMinutes,
    breakMinutes: w.breakMinutes,
    lateMinutes: isLate ? lateMinutes : 0,
    isLate,
    earlyMinutes: isEarly ? earlyMinutes : 0,
    isEarly,
    lateMark,
    earlyMark,
    earlyAllowed,
    autoClosed: w.autoClosed,
    needsReview: pending || (w.open && isPast && !noClock),
  };
}
