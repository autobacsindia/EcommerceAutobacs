/**
 * Office hours in India time, for follow-up deadlines. Every function takes the hours, so tests
 * pin them and nothing reads a clock it was not given. Company holidays are days off, from the
 * same list as every other office clock (config/projectTemplates.js staffHolidays).
 */
import { META_LEAD_OFFICE } from '../config/leadConstants.js';
import { staffHolidays } from '../config/projectTemplates.js';

const IST_MS = 5.5 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MIN_MS;

/** India wall-clock parts of a moment. */
function istParts(date) {
  const shifted = new Date(date.getTime() + IST_MS);
  return { minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(), midnight: date.getTime() - ((date.getTime() + IST_MS) % DAY_MS) };
}

const isWorkday = (midnight, office, closed) => office.days.includes(new Date(midnight + IST_MS).getUTCDay())
  && !closed.has(new Date(midnight + IST_MS).toISOString().slice(0, 10));
/** Longest stretch of days off looked through: a week's rule plus a run of holidays. */
const MAX_DAYS_OFF = 30;

export function isOfficeTime(date, office = META_LEAD_OFFICE, closed = staffHolidays()) {
  const { midnight, minutes } = istParts(date);
  return isWorkday(midnight, office, closed) && minutes >= office.startHour * 60 && minutes < office.endHour * 60;
}

/** The moment itself when it is in office hours, else the next opening (10 am of the next working day). */
export function snapToOffice(date, office = META_LEAD_OFFICE, closed = staffHolidays()) {
  if (isOfficeTime(date, office, closed)) return new Date(date);
  let { minutes, midnight } = istParts(date);
  // Before opening on a working day: that day's opening. Otherwise the next day's.
  if (!(isWorkday(midnight, office, closed) && minutes < office.startHour * 60)) midnight += DAY_MS;
  for (let i = 0; i < MAX_DAYS_OFF && !isWorkday(midnight, office, closed); i += 1) midnight += DAY_MS;
  return new Date(midnight + office.startHour * 60 * MIN_MS);
}

/** `minutes` of office time after `date` (nights and days off do not count). */
export function addOfficeMinutes(date, minutes, office = META_LEAD_OFFICE, closed = staffHolidays()) {
  let at = snapToOffice(date, office, closed);
  let left = minutes;
  for (let guard = 0; guard < 400; guard += 1) {
    const { minutes: now, midnight } = istParts(at);
    const room = office.endHour * 60 - now;
    if (left < room) return new Date(at.getTime() + left * MIN_MS);
    left -= room;
    at = snapToOffice(new Date(midnight + office.endHour * 60 * MIN_MS), office, closed);
  }
  return at;
}

/** "12-11-2026 16:00" in India time: the shape the sheet reader (parseSheetDate) reads back. */
export function sheetDateTime(date) {
  if (!date) return '';
  const iso = new Date(new Date(date).getTime() + IST_MS).toISOString();
  return `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)} ${iso.slice(11, 16)}`;
}
