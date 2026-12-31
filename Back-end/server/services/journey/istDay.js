/** Days as people in India mean them: midnight to midnight, IST (no daylight saving). */
const IST_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;

/** '2026-12-31' */
export const istDay = (at) => new Date(Number(at) + IST_MS).toISOString().slice(0, 10);
/** The moment that day starts. */
export const dayStart = (day) => new Date(`${day}T00:00:00+05:30`);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
/** A real calendar day, not just the right shape: 2026-02-31 is refused. */
export const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && addDays(v, 0) === v;
