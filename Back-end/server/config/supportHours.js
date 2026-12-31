/**
 * After-hours auto-reply timing ("Nothing Extra" campaign, 2026-11-23).
 *
 * NOT a second definition of support hours: it reads the published ones
 * (config/supportPolicy.js SUPPORT_HOURS, Mon–Sat, by date) and the
 * closures (SUPPORT_HOLIDAYS plus HR's whole-company holidays), through the same utils/businessHours.js the ticket
 * SLA clock uses. Change the hours there and both move together.
 *
 * Pure apart from the default `holidays` (the env list and HR's list as they stand):
 * every function takes `now`, so tests never depend on the clock.
 */
import { BUSINESS_HOURS, SUPPORT_HOLIDAYS, supportHoursAt } from './supportPolicy.js';
import { holidayDates } from './companyHolidays.js';
import { isWithinBusinessHours, addBusinessMinutes } from '../utils/businessHours.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** The SUPPORT_HOLIDAYS list alone: what would be closed without HR's holidays. */
export const envSupportHolidays = () => new Set(SUPPORT_HOLIDAYS);
/** Every day support is closed besides Sundays. */
export const supportHolidays = () => new Set([...SUPPORT_HOLIDAYS, ...holidayDates()]);

const clock = (h) => (h === 12 ? '12 noon' : h < 12 ? `${h} am` : `${h - 12} pm`);

/** Shown to customers, for the hours in force at a moment. No weekday names: automated mail never names a day. */
export const supportHoursText = (at) =>
  `${clock(supportHoursAt(at).startHour)} to ${clock(supportHoursAt(at).endHour)} India time, ` +
  `${BUSINESS_HOURS.workingDays.length === 6 ? 'six days a week' : `${BUSINESS_HOURS.workingDays.length} days a week`}`;

/** True while the support team is working (holidays count as closed). */
export const isWithinSupportHours = (now = new Date(), holidays = supportHolidays()) =>
  isWithinBusinessHours(now, holidays);

/** The moment support is next open: `now` itself while open. */
export const nextOpening = (now = new Date(), holidays = supportHolidays()) => addBusinessMinutes(now, 0, holidays);

/**
 * The India day ('YYYY-MM-DD') support next opens, seen from `now`; today while
 * open. Every moment of one closed stretch — Saturday 7 pm, Sunday noon, Monday
 * 8 am, a holiday — gives the same day, so it names "this night" for the
 * once-only key.
 */
export function nextOpeningDay(now = new Date(), holidays = supportHolidays()) {
  return new Date(nextOpening(now, holidays).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Once-only key for "the after-hours note for this closed stretch". */
export const afterHoursKey = (now = new Date(), holidays = supportHolidays()) =>
  `after-hours:${nextOpeningDay(now, holidays)}`;

export default { supportHoursText, isWithinSupportHours, nextOpening, nextOpeningDay, afterHoursKey };
