/** Keeps config/companyHolidays.js in step with HR's holiday list, and config/officeHours.js with HR's planned hours. */
import holidayRepository from '../../repositories/hr/holidayRepository.js';
import { setCompanyDays } from '../../config/companyHolidays.js';
import { refreshOfficeHours } from './officeHours.js';
import { addDays, todayIST } from '../salesCalendar/when.js';

/** Far enough back for late items still being counted, far enough ahead for any deadline. */
const BACK_DAYS = 200;
const AHEAD_DAYS = 400;
const REFRESH_MS = 5 * 60_000;

/** Never throws: when the list cannot be read, the last good copy stays in use. */
export async function refreshCompanyDays(now = new Date()) {
  const today = todayIST(now);
  const range = [addDays(today, -BACK_DAYS), addDays(today, AHEAD_DAYS)];
  try {
    const days = (await holidayRepository.specialInRange(...range)).filter((h) => !h.sites?.length);
    const home = (h) => h.kind === 'work_from_home';
    setCompanyDays({ holidays: days.filter((h) => !home(h)), homeDays: days.filter(home) });
    return true;
  } catch (err) {
    console.error('[CompanyDays] could not read the holiday list:', err?.message);
    return false;
  }
}

let timer = null;
export async function startCompanyDays() {
  if (timer) return;
  timer = setInterval(() => { refreshCompanyDays(); refreshOfficeHours(); }, REFRESH_MS);
  timer.unref?.();
  await Promise.all([refreshCompanyDays(), refreshOfficeHours()]);
}
