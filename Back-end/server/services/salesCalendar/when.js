/** Days and times on the calendar: India calendar days as strings, never a server-zone Date. */
import { fail } from './access.js';
import { formatIsoDateIST, istStartOfDay } from '../../utils/datetime.js';
import { DAYS_AHEAD_MAX, DAYS_BACK_MAX, RANGE_DAYS_MAX, REMINDER_MINUTES } from '../../config/salesCalendar.js';
import { officeHoursOn } from '../../config/officeHours.js';

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;
const utc = (ymd) => Date.parse(`${ymd}T00:00:00Z`);
export const addDays = (ymd, n) => new Date(utc(ymd) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / DAY_MS);
export const todayIST = (now = new Date()) => formatIsoDateIST(now);
/** 'HH:mm' in India, for an instant. */
export const timeIST = (at) => new Date(new Date(at).getTime() + 330 * MIN_MS).toISOString().slice(11, 16);

/** A real calendar day (2026-02-30 is refused). */
export function readDay(raw, message = 'Pick a real date.') {
  const s = typeof raw === 'string' ? raw : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(utc(s)) || new Date(utc(s)).toISOString().slice(0, 10) !== s) throw fail(message);
  return s;
}

export function readEventDay(raw, now = new Date()) {
  const day = readDay(raw);
  const ahead = daysBetween(todayIST(now), day);
  if (ahead < -DAYS_BACK_MAX || ahead > DAYS_AHEAD_MAX) throw fail('Pick a date within the next two years.');
  return day;
}

export function readRange(from, to) {
  const a = readDay(from, 'Pick the days to show.');
  const b = readDay(to, 'Pick the days to show.');
  const days = daysBetween(a, b) + 1;
  if (days < 1) throw fail('The end date is before the start date.');
  if (days > RANGE_DAYS_MAX) throw fail(`Show at most ${RANGE_DAYS_MAX} days at a time.`);
  return { from: a, to: b };
}

export function readTime(raw) {
  if (raw == null || raw === '') return '';
  if (typeof raw !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) throw fail('Pick a real time.');
  return raw;
}

export function checkTimes(startTime, endTime) {
  if (endTime && !startTime) throw fail('Pick a start time, or make it all day.');
  if (endTime && endTime <= startTime) throw fail('The end time must be after the start time.');
}

export function readReminder(raw) {
  if (raw === null || raw === '') return null;
  if (!REMINDER_MINUTES.includes(raw)) throw fail('Pick one of the reminder choices.');
  return raw;
}

/** When it starts; an all-day event counts as the opening of the office day. */
export const startsAt = ({ day, startTime }) => new Date(istStartOfDay(day).getTime()
  + (([h, m]) => (h * 60 + m) * MIN_MS)((startTime || officeHoursOn(day).start).split(':').map(Number)));

/** The moment to remind, or null when there is none or it has already passed. */
export function remindAtFor({ day, startTime, reminderMin, status = 'open' }, now = new Date()) {
  if (reminderMin == null || status !== 'open') return null;
  const at = new Date(startsAt({ day, startTime }).getTime() - reminderMin * MIN_MS);
  return at > now ? at : null;
}
