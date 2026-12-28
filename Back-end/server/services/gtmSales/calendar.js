/**
 * The days behind the sales reminders, in India time. Pure: every function is given `now`
 * and the office (config/followUp.js shape, with `holidays`).
 */
import { isWorkday, istDayKey, istMidnight } from '../followUp/officeClock.js';

const DAY_MS = 86_400_000;
const GUARD_DAYS = 800;

/** The countdown shows from this many days before month end, today included. */
export const COUNTDOWN_DAYS = 10;
/** … and alerts go out at these. */
export const ALERT_AT_DAYS = Object.freeze([10, 5, 2]);

/** The last day of the month holding `now`, and days left counting today: on 22 December, 10. */
export function monthEnd(now) {
  const today = istMidnight(now.getTime());
  const [y, m] = istDayKey(today).split('-').map(Number);
  const last = Date.parse(`${new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)}T00:00:00+05:30`);
  return { month: istDayKey(today).slice(0, 7), last, daysLeft: Math.round((last - today) / DAY_MS) + 1 };
}

/**
 * The countdown alert that is due by `now` (10, 5 or 2), or null before the first. One that
 * falls on a day off is due on the workday before it. Only the latest: a missed one is not
 * sent on top of the next.
 */
export function dueAlert(now, office) {
  const today = istMidnight(now.getTime());
  const { last } = monthEnd(now);
  let due = null;
  for (const n of ALERT_AT_DAYS) {
    let day = last - (n - 1) * DAY_MS;
    while (!isWorkday(day, office)) day -= DAY_MS;
    if (day <= today) due = n;
  }
  return due;
}

/** Whole workdays after `from`'s day and before `now`'s day, without `off` days ('YYYY-MM-DD'). */
export function workdaysSince(from, now, office, off = new Set()) {
  const today = istMidnight(now.getTime());
  let days = 0;
  let day = istMidnight(new Date(from).getTime()) + DAY_MS;
  for (let i = 0; day < today && i < GUARD_DAYS; i += 1, day += DAY_MS) {
    if (isWorkday(day, office) && !off.has(istDayKey(day))) days += 1;
  }
  return days;
}
