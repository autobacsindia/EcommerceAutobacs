/** Changes of the company's hours that HR plans (HrSettings.officeHours), and their copy in config/officeHours.js. */
import hrSettingsRepository from '../../repositories/hr/hrSettingsRepository.js';
import { setOfficeHours } from '../../config/officeHours.js';
import { todayIST } from '../salesCalendar/when.js';
import AppError from '../../utils/AppError.js';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_LINES = 50;
const MIN_HOURS = 4;
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const fail = (message) => new AppError(message, 400, { expose: true });
const same = (a, b) => a.from === b.from && a.start === b.start && a.end === b.end;

/**
 * The lines to save, or an error in plain words. A line can be added, changed or removed only
 * while its first day is still to come: attendance already counted keeps the hours it was
 * counted with.
 */
export function plannedOfficeHours(input, before = [], now = new Date()) {
  if (!Array.isArray(input) || input.length > MAX_LINES) throw fail('Send the list of planned hours.');
  const rows = input.map((l) => ({ from: String(l?.from ?? ''), start: String(l?.start ?? ''), end: String(l?.end ?? '') }))
    .sort((a, b) => (a.from < b.from ? -1 : 1));
  const today = todayIST(now);
  rows.forEach((l, i) => {
    if (!DAY.test(l.from) || new Date(`${l.from}T00:00:00Z`).toISOString().slice(0, 10) !== l.from) throw fail('Pick the first day of the new hours.');
    if (!TIME.test(l.start) || !TIME.test(l.end)) throw fail('Pick an opening and a closing time.');
    if (minutes(l.end) - minutes(l.start) < MIN_HOURS * 60) throw fail(`Closing time must be at least ${MIN_HOURS} hours after opening time.`);
    if (rows[i + 1]?.from === l.from) throw fail('There are already new hours from that day. Remove them first.');
    if (l.from <= today && !before.some((b) => same(b, l))) throw fail('New hours can start tomorrow at the earliest, so days already worked keep their hours.');
  });
  if (before.some((b) => b.from <= today && !rows.some((l) => same(b, l)))) throw fail('Hours that have already started cannot be changed. Add new hours from a later day.');
  return rows;
}

/** Never throws: when the settings cannot be read, the last good copy stays in use. */
export async function refreshOfficeHours() {
  try {
    setOfficeHours((await hrSettingsRepository.findDefault())?.officeHours ?? []);
    return true;
  } catch (err) {
    console.error('[OfficeHours] could not read the planned hours:', err?.message);
    return false;
  }
}
