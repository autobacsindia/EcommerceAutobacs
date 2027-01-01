/**
 * Office hours in India time, for follow-up deadlines. Every function takes the hours, so tests
 * pin them and nothing reads a clock it was not given. Company holidays are days off, from the
 * same list as every other office clock (config/projectTemplates.js staffHolidays).
 */
import { META_LEAD_OFFICE } from '../config/leadConstants.js';
import { staffHolidays } from '../config/projectTemplates.js';
import { officeHoursAt } from '../config/officeHours.js';

const IST_MS = 5.5 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MIN_MS;

/** India wall-clock parts of a moment. */
function istParts(date) {
  const shifted = new Date(date.getTime() + IST_MS);
  return { minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(), midnight: date.getTime() - ((date.getTime() + IST_MS) % DAY_MS) };
}

/** Opening and closing minute of the day starting at `midnight`: the clock's own hours, else the company's that day. */
const windowOf = (midnight, office) => (office.startHour == null
  ? officeHoursAt(midnight)
  : { startMinute: office.startHour * 60, endMinute: office.endHour * 60 });

const isWorkday = (midnight, office, closed) => office.days.includes(new Date(midnight + IST_MS).getUTCDay())
  && !closed.has(new Date(midnight + IST_MS).toISOString().slice(0, 10));
/** Longest stretch of days off looked through: a week's rule plus a run of holidays. */
const MAX_DAYS_OFF = 30;

export function isOfficeTime(date, office = META_LEAD_OFFICE, closed = staffHolidays()) {
  const { midnight, minutes } = istParts(date);
  const { startMinute, endMinute } = windowOf(midnight, office);
  return isWorkday(midnight, office, closed) && minutes >= startMinute && minutes < endMinute;
}

/** The moment itself when it is in office hours, else the next opening. */
export function snapToOffice(date, office = META_LEAD_OFFICE, closed = staffHolidays()) {
  if (isOfficeTime(date, office, closed)) return new Date(date);
  let { minutes, midnight } = istParts(date);
  // Before opening on a working day: that day's opening. Otherwise the next day's.
  if (!(isWorkday(midnight, office, closed) && minutes < windowOf(midnight, office).startMinute)) midnight += DAY_MS;
  for (let i = 0; i < MAX_DAYS_OFF && !isWorkday(midnight, office, closed); i += 1) midnight += DAY_MS;
  return new Date(midnight + windowOf(midnight, office).startMinute * MIN_MS);
}

/** When the office last closed before `date`, across nights and days off. */
export function lastOfficeClose(date, office = META_LEAD_OFFICE, closed = staffHolidays()) {
  const { midnight, minutes } = istParts(date);
  const closing = (day) => new Date(day + windowOf(day, office).endMinute * MIN_MS);
  if (isWorkday(midnight, office, closed) && minutes >= windowOf(midnight, office).endMinute) return closing(midnight);
  let day = midnight - DAY_MS;
  for (let i = 0; i < MAX_DAYS_OFF && !isWorkday(day, office, closed); i += 1) day -= DAY_MS;
  return closing(day);
}

/** `minutes` of office time after `date` (nights and days off do not count). */
export function addOfficeMinutes(date, minutes, office = META_LEAD_OFFICE, closed = staffHolidays()) {
  let at = snapToOffice(date, office, closed);
  let left = minutes;
  for (let guard = 0; guard < 400; guard += 1) {
    const { minutes: now, midnight } = istParts(at);
    const { endMinute } = windowOf(midnight, office);
    const room = endMinute - now;
    if (left < room) return new Date(at.getTime() + left * MIN_MS);
    left -= room;
    at = snapToOffice(new Date(midnight + endMinute * MIN_MS), office, closed);
  }
  return at;
}

/** "12-11-2026 16:00" in India time: the shape the sheet reader (parseSheetDate) reads back. */
export function sheetDateTime(date) {
  if (!date) return '';
  const iso = new Date(new Date(date).getTime() + IST_MS).toISOString();
  return `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)} ${iso.slice(11, 16)}`;
}
