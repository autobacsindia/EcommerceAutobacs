/**
 * The company's office hours, by date. THE one source: attendance (services/hr), follow-up
 * deadlines, hot soup, task alerts, My delays and lead alerts all ask here, for the day they
 * are working on. A change of hours is a new dated line, never an edit of an old one:
 * a December day recalculated in January must keep December's hours.
 *
 * Later changes are HR's (HR panel → Work sites & settings), kept in HrSettings.officeHours.
 * services/hr/officeHours.js copies them here at startup, on every save and every few minutes,
 * as it does the holiday list. Without them only the built-in lines below apply.
 *
 * Not customer support hours: those are published separately (config/supportPolicy.js).
 */
const IST = '+05:30';
const minuteOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

const line = (from, start, end) => Object.freeze({
  from, start, end, startMinute: minuteOf(start), endMinute: minuteOf(end), fromMs: Date.parse(`${from}T00:00:00${IST}`),
});

/** Oldest first. `from` is the first India day the hours apply. */
const BUILT_IN = Object.freeze([
  line('2000-01-01', '10:00', '18:00'),
  line('2027-01-01', '09:00', '17:00'), // owner, 2026-12-31
]);

let lines = BUILT_IN;

/** HR's own lines; one for the same day as a built-in line replaces it. */
export function setOfficeHours(own = []) {
  const byDay = new Map(BUILT_IN.map((l) => [l.from, l]));
  for (const { from, start, end } of own) byDay.set(from, line(from, start, end));
  lines = Object.freeze([...byDay.values()].sort((a, b) => a.fromMs - b.fromMs));
}

/** Every line, oldest first, as the panels and apps read it. */
export const officeHoursLines = () => lines.map(({ from, start, end }) => ({ from, start, end }));

/** The hours in force at a moment (Date or ms). */
export function officeHoursAt(at = Date.now()) {
  const ms = Number(at);
  for (let i = lines.length - 1; i > 0; i -= 1) if (ms >= lines[i].fromMs) return lines[i];
  return lines[0];
}

/** The hours of an India day, 'YYYY-MM-DD'. */
export const officeHoursOn = (day) => officeHoursAt(Date.parse(`${day}T00:00:00${IST}`));

/**
 * Opening and closing minute of an office clock at a moment. An office object with its own
 * startMinute/endMinute (an env override, a test) keeps them; one without follows the company.
 */
export const officeWindow = (office, at) => (office.startMinute == null ? officeHoursAt(at) : office);

/**
 * For a job that runs every five minutes but should act once, `minutes` after opening:
 * true for exactly one five-minute step of each day.
 */
export function isStepAfterOpening(at, minutes) {
  const minute = Math.floor((Number(at) + 330 * 60_000) / 60_000) % (24 * 60);
  const due = officeHoursAt(at).startMinute + minutes;
  return minute >= due && minute < due + 5;
}

/** "10:00–18:00" */
export const officeHoursText = (at) => { const h = officeHoursAt(at); return `${h.start}–${h.end}`; };
