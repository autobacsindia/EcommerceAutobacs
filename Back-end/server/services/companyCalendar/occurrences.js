/** The dates an event falls on: its repeat rule, minus cancelled dates, with moved ones moved. Pure, but for the company's holidays. */
import { isCompanyHoliday } from '../../config/companyHolidays.js';
import { NEXT_LOOKAHEAD_DAYS, NO_END } from '../../config/companyCalendar.js';
import { addDays, daysBetween, startsAt, todayIST } from '../salesCalendar/when.js';

const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const max = (a, b) => (a > b ? a : b);
const min = (a, b) => (a < b ? a : b);

/** `n` months after `ymd`, on the same day of the month or the month's last one. */
export function addMonths(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10);
}
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/** The days the rule itself gives in [from, to], exceptions not applied. */
export function ruleDays({ day, repeat, repeatUntil }, from, to) {
  if (!repeat) return day >= from && day <= to ? [day] : [];
  const start = max(day, from);
  const end = min(repeatUntil || NO_END, to);
  const out = [];
  if (start > end) return out;
  if (repeat === 'monthly') {
    // Counted from the first day each time, so the 31st does not drift to the 28th.
    for (let n = monthsBetween(day, start); ; n += 1) {
      const d = addMonths(day, n);
      if (d > end) return out;
      if (d >= start) out.push(d);
    }
  }
  const step = { workdays: 1, weekly: 7, fortnightly: 14 }[repeat];
  for (let d = addDays(day, Math.ceil(daysBetween(day, start) / step) * step); d <= end; d = addDays(d, step)) {
    if (repeat !== 'workdays' || (weekday(d) !== 0 && !isCompanyHoliday(d))) out.push(d);
  }
  return out;
}

export const isRuleDay = (e, day) => ruleDays(e, day, day).length === 1;

/** [{ onDay, day, endDay, startTime, endTime, moved }] overlapping [from, to]. `onDay` names the date in the series. */
export function occurrences(e, from, to) {
  if (!e.repeat) {
    return e.day <= to && e.endDay >= from
      ? [{ onDay: e.day, day: e.day, endDay: e.endDay, startTime: e.startTime, endTime: e.endTime, moved: false }] : [];
  }
  const changed = new Map((e.exceptions || []).map((x) => [x.day, x]));
  const out = ruleDays(e, from, to).filter((d) => !changed.has(d))
    .map((d) => ({ onDay: d, day: d, endDay: d, startTime: e.startTime, endTime: e.endTime, moved: false }));
  for (const x of changed.values()) {
    if (x.cancelled || x.toDay < from || x.toDay > to) continue;
    out.push({ onDay: x.day, day: x.toDay, endDay: x.toDay, startTime: x.startTime, endTime: x.endTime, moved: true });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.startTime.localeCompare(b.startTime));
}

/** firstDay / lastDay as stored: every day the event can appear on. */
export function daySpan(e) {
  if (!e.repeat) return { firstDay: e.day, lastDay: e.endDay };
  const moved = (e.exceptions || []).filter((x) => !x.cancelled).map((x) => x.toDay);
  return { firstDay: moved.reduce(min, e.day), lastDay: moved.reduce(max, e.repeatUntil || NO_END) };
}

/** Does it still fall on any date at all? */
export function hasAnyDate(e) {
  const { firstDay, lastDay } = daySpan(e);
  return occurrences(e, firstDay, min(lastDay, addDays(max(firstDay, e.day), NEXT_LOOKAHEAD_DAYS))).length > 0;
}

/** { remindAt, remindDay } of the next reminder after `now`; { null, '' } when there is none. */
export function nextReminder(e, now = new Date()) {
  let best = { remindAt: null, remindDay: '' };
  if (e.reminderMin == null || e.status === 'cancelled') return best;
  const from = max(addDays(todayIST(now), -1), daySpan(e).firstDay);
  for (const o of occurrences(e, from, addDays(from, NEXT_LOOKAHEAD_DAYS))) {
    const at = new Date(startsAt(o).getTime() - e.reminderMin * 60_000);
    if (at > now && (!best.remindAt || at < best.remindAt)) best = { remindAt: at, remindDay: o.onDay };
  }
  return best;
}
