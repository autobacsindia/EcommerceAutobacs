/** The dates an event falls on: its repeat rule, minus cancelled dates, with moved ones moved. Pure, but for the company's holidays. */
import { isCompanyHoliday } from '../../config/companyHolidays.js';
import { NEXT_LOOKAHEAD_DAYS, NO_END, RULE_END } from '../../config/companyCalendar.js';
import { addDays, daysBetween, startsAt, todayIST } from '../salesCalendar/when.js';

export const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const max = (a, b) => (a > b ? a : b);
const min = (a, b) => (a < b ? a : b);
const monday = (ymd) => addDays(ymd, -((weekday(ymd) + 6) % 7));

/** `n` months after `ymd`, on the same day of the month or the month's last one. */
export function addMonths(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10);
}
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/** Which one of its weekday in the month: the 8th to 14th are the 2nd. */
export const nthOf = (ymd) => Math.ceil(Number(ymd.slice(8)) / 7);
/** `n` months after `ymd`, on the same numbered weekday ('' when that month has no 5th one) or the last one. */
function weekdayInMonth(ymd, n, last) {
  const first = addMonths(`${ymd.slice(0, 7)}-01`, n);
  const at = addDays(first, ((weekday(ymd) - weekday(first) + 7) % 7) + (last ? 28 : (nthOf(ymd) - 1) * 7));
  if (at.slice(0, 7) === first.slice(0, 7)) return at;
  return last ? addDays(at, -7) : '';
}

/** The repeat as one shape, whether it is one of the short names or the person's own rule. */
function ruleOf({ day, repeat, rule }) {
  switch (repeat) {
    case 'workdays': return { freq: 'day', every: 1, working: true };
    case 'weekly': return { freq: 'week', every: 1, weekdays: [weekday(day)] };
    case 'fortnightly': return { freq: 'week', every: 2, weekdays: [weekday(day)] };
    case 'monthly': return { freq: 'month', every: 1, by: 'date' };
    default: return rule;
  }
}

/** The dates of period number `k` (a day, a week, a month) of the rule, in order; the first is 0. */
function periodDays(day, { freq, every, weekdays, by, working }, k) {
  if (freq === 'day') {
    const d = addDays(day, k * every);
    return working && (weekday(d) === 0 || isCompanyHoliday(d)) ? [] : [d];
  }
  if (freq === 'week') {
    const start = addDays(monday(day), k * every * 7);
    return weekdays.map((w) => addDays(start, (w + 6) % 7)).sort().filter((d) => d >= day);
  }
  // Counted from the first day each time, so the 31st does not drift to the 28th.
  const n = k * every * (freq === 'year' ? 12 : 1);
  if (freq === 'year' || by === 'date') return [addMonths(day, n)];
  return [weekdayInMonth(day, n, by === 'last')].filter(Boolean);
}
const periodOf = (day, { freq, every }, at) => Math.floor((freq === 'day' ? daysBetween(day, at)
  : freq === 'week' ? daysBetween(monday(day), at) / 7
    : freq === 'month' ? monthsBetween(day, at) : monthsBetween(day, at) / 12) / every);

/** The days the rule itself gives in [from, to], exceptions not applied; at most `limit` of them. */
export function ruleDays(e, from, to, limit = Infinity) {
  const { day, repeat, repeatUntil } = e;
  if (!repeat) return day >= from && day <= to ? [day] : [];
  const start = max(day, from);
  const end = min(min(repeatUntil || NO_END, to), RULE_END);
  const out = [];
  if (start > end) return out;
  const rule = ruleOf(e);
  const lastPeriod = periodOf(day, rule, end);
  for (let k = periodOf(day, rule, start); k <= lastPeriod; k += 1) {
    for (const d of periodDays(day, rule, k)) {
      if (d < start || d > end) continue;
      out.push(d);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export const isRuleDay = (e, day) => ruleDays(e, day, day).length === 1;
/** The day of the `count`-th date, or '' when the rule never gets that far. */
export const dayOfCount = (e, count) => ruleDays({ ...e, repeatUntil: '' }, e.day, RULE_END, count)[count - 1] || '';

const OWN = ['title', 'description', 'location'];
/**
 * [{ onDay, day, endDay, startTime, endTime, moved }] overlapping [from, to]. `onDay` names the
 * date in the series. A date with its own title, details or place carries those too.
 */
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
    out.push({
      onDay: x.day, day: x.toDay, endDay: x.toDay, startTime: x.startTime, endTime: x.endTime,
      moved: x.toDay !== x.day || (x.startTime || '') !== (e.startTime || '') || (x.endTime || '') !== (e.endTime || ''),
      ...Object.fromEntries(OWN.filter((f) => x[f] != null).map((f) => [f, x[f]])),
    });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.startTime.localeCompare(b.startTime));
}

/** firstDay / lastDay as stored: every day the event can appear on. */
export function daySpan(e) {
  if (!e.repeat) return { firstDay: e.day, lastDay: e.endDay };
  const moved = (e.exceptions || []).filter((x) => !x.cancelled).map((x) => x.toDay);
  return { firstDay: moved.reduce(min, e.day), lastDay: moved.reduce(max, e.repeatUntil || NO_END) };
}

/** The first date it still falls on; '' = none. Looks far enough for a rule that runs every few years. */
export function firstDate(e) {
  const { firstDay, lastDay } = daySpan(e);
  const near = occurrences(e, firstDay, min(lastDay, addDays(max(firstDay, e.day), NEXT_LOOKAHEAD_DAYS)))[0];
  return (near || occurrences(e, firstDay, min(lastDay, RULE_END))[0])?.day || '';
}
/** Does it still fall on any date at all? */
export const hasAnyDate = (e) => !!firstDate(e);

/** Every reminder of the event, in minutes before the start. */
export const remindersOf = (e) => (e.reminders?.length ? e.reminders : e.reminderMin == null ? [] : [e.reminderMin]);

/** { remindAt, remindDay, remindMin } of the next reminder after `now`; { null, '', null } when there is none. */
export function nextReminder(e, now = new Date()) {
  let best = { remindAt: null, remindDay: '', remindMin: null };
  const list = remindersOf(e);
  if (!list.length || e.status === 'cancelled') return best;
  const { firstDay, lastDay } = daySpan(e);
  const from = max(addDays(todayIST(now), -1), firstDay);
  const soon = addDays(from, NEXT_LOOKAHEAD_DAYS);
  let dates = occurrences(e, from, soon);
  // Every two years, say: the next date is further off than that.
  if (!dates.some((o) => startsAt(o) > now) && lastDay > soon) {
    const next = ruleDays(e, addDays(soon, 1), lastDay, 1)[0];
    if (next) dates = occurrences(e, next, next);
  }
  for (const o of dates) {
    for (const minutes of list) {
      const at = new Date(startsAt(o).getTime() - minutes * 60_000);
      if (at > now && (!best.remindAt || at < best.remindAt)) best = { remindAt: at, remindDay: o.onDay, remindMin: minutes };
    }
  }
  return best;
}
