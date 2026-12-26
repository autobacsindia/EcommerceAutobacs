/**
 * The day salaries are paid, for the calendar. Not a record of payment, and never an amount.
 *
 *   HrSettings.payday (a day of the month), or the working day BEFORE when that is a Sunday or
 *   a company-wide holiday (owner, 2026-12-26); HR can set another date for one month.
 */
import holidayRepository from '../../repositories/hr/holidayRepository.js';
import { fail } from './leave/common.js';
import { addDays, daysBetween, isValidDate } from './leave/calendar.js';
import { noteSalaryDate } from '../companyCalendar/notices.js';
import { getHrSettings, updateHrSettings } from './settings.js';

/** How far from the usual day one month's date may be set. */
export const SALARY_SHIFT_MAX_DAYS = 15;
const OVERRIDES_KEPT = 36;
const isSunday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay() === 0;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Pure. `closed`: the company-wide holiday dates. */
export function salaryDateFor(month, { payday, paydayOverrides = [] }, closed) {
  const chosen = paydayOverrides.find((o) => o.month === month);
  const usual = `${month}-${String(payday).padStart(2, '0')}`;
  if (chosen) return { month, date: chosen.date, usual, chosen: true };
  let date = usual;
  while (isSunday(date) || closed.has(date)) date = addDays(date, -1);
  return { month, date, usual, chosen: false };
}

const nextMonth = (m) => { const [y, n] = m.split('-').map(Number); return n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`; };
async function closedDays(from, to) {
  return new Set((await holidayRepository.inRange(from, to)).filter((h) => !h.sites?.length).map((h) => h.date));
}

/** The salary dates that fall in [from, to]. */
export async function salaryDatesIn(from, to) {
  const reach = SALARY_SHIFT_MAX_DAYS + 1;
  const [settings, closed] = await Promise.all([getHrSettings(), closedDays(addDays(from, -31), addDays(to, 31))]);
  const out = [];
  for (let m = addDays(from, -reach).slice(0, 7); m <= addDays(to, reach).slice(0, 7); m = nextMonth(m)) {
    const s = salaryDateFor(m, settings, closed);
    if (s.date >= from && s.date <= to) out.push(s);
  }
  return out;
}

/** One month's salary date, as it stands. */
export async function salaryDateOf(month) {
  const [settings, closed] = await Promise.all([getHrSettings(), closedDays(addDays(`${month}-01`, -31), addDays(`${month}-01`, 62))]);
  return salaryDateFor(month, settings, closed);
}

/** Set one month's date, or `date: null` for the usual one. `was` = the date the person saw. */
export async function setSalaryDate(actor, month, { date, was } = {}, req = null) {
  if (!MONTH.test(month ?? '')) throw fail('Pick a month', 400);
  if (date !== null && !isValidDate(date)) throw fail('Pick a real date.', 400);
  const settings = await getHrSettings();
  const closed = await closedDays(addDays(`${month}-01`, -31), addDays(`${month}-01`, 62));
  const now = salaryDateFor(month, settings, closed);
  if (date === null ? !now.chosen : now.chosen && now.date === date) return now; // a second tap
  if (was !== now.date) throw fail('Someone changed this just now. Check it and try again.', 409);
  if (date !== null && Math.abs(daysBetween(now.usual, date)) > SALARY_SHIFT_MAX_DAYS) throw fail(`Pick a date within ${SALARY_SHIFT_MAX_DAYS} days of the usual one.`, 400);
  const others = (settings.paydayOverrides || []).filter((o) => o.month !== month).map(({ month: m, date: d }) => ({ month: m, date: d }));
  const paydayOverrides = [...others, ...(date === null ? [] : [{ month, date }])].sort((a, b) => a.month.localeCompare(b.month)).slice(-OVERRIDES_KEPT);
  const saved = await updateHrSettings(actor, { paydayOverrides }, { rev: settings.rev || 0, reason: `Salary date for ${month}`, req });
  await noteSalaryDate(actor, month, now.date);
  return salaryDateFor(month, saved, closed);
}
