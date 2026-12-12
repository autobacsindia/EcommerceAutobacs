/**
 * Day-first (Indian) date text ⇄ the ISO `YYYY-MM-DD` the API speaks.
 *
 * A native `<input type="date">` follows the computer's locale: on a Windows PC set
 * to US English it reads `08/12/2026` as 12 August. Staff type day first by habit,
 * so the panels use these helpers (via `DateField`) and read text as DD/MM/YYYY on
 * every computer. Pure functions, no Date-in-local-time maths: a calendar day is
 * handled as three numbers, so no timezone can shift it.
 */

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number) => String(n).padStart(2, '0');

/** Days in a month (month 1–12). */
export const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A real calendar day? (31/02 is not.) */
export function isRealDay(year: number, month: number, day: number): boolean {
  return Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day)
    && year >= 1900 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** `YYYY-MM-DD` from parts. */
export const isoDay = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

/** Split a `YYYY-MM-DD` (or the date part of `YYYY-MM-DDTHH:mm`) into numbers, or null. */
export function splitIso(value: string | null | undefined): { year: number; month: number; day: number } | null {
  const m = ISO_DAY.exec(String(value ?? '').slice(0, 10));
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return isRealDay(year, month, day) ? { year, month, day } : null;
}

/**
 * Typed text → `YYYY-MM-DD`, read DAY FIRST, or null when it is not a whole real date.
 * Accepts `8/12/2026`, `08/12/2026`, `08-12-2026`, `08.12.2026`, `08 12 2026`, `08122026`,
 * and year-first `2026-12-08` (a year in front cannot be misread).
 * A two-digit year is refused: `08/12/26` could be 1926 or 2026.
 */
export function parseDayFirst(text: string): string | null {
  const t = String(text ?? '').trim();
  // Year first (2026-12-08, as pasted from a sheet or an ISO date) cannot be misread.
  const y = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (y) return isRealDay(Number(y[1]), Number(y[2]), Number(y[3])) ? isoDay(Number(y[1]), Number(y[2]), Number(y[3])) : null;
  const m = /^(\d{1,2})\s*[/.\- ]\s*(\d{1,2})\s*[/.\- ]\s*(\d{4})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (!m) return null;
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return isRealDay(year, month, day) ? isoDay(year, month, day) : null;
}

/** `YYYY-MM-DD` → `DD/MM/YYYY`, or '' when not a real date. */
export function formatDayFirst(value: string | null | undefined): string {
  const p = splitIso(value);
  return p ? `${pad(p.day)}/${pad(p.month)}/${p.year}` : '';
}

/** `YYYY-MM-DD` → "8 December 2026", or '' when not a real date. */
export function dateInWords(value: string | null | undefined): string {
  const p = splitIso(value);
  return p ? `${p.day} ${MONTH_NAMES[p.month - 1]} ${p.year}` : '';
}

/** `HH:mm` (24 h) → "3:30 pm", or '' when not a time. */
export function timeInWords(value: string | null | undefined): string {
  const m = /^(\d{2}):(\d{2})/.exec(String(value ?? ''));
  if (!m) return '';
  const h = Number(m[1]);
  if (h > 23 || Number(m[2]) > 59) return '';
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
}

/** Today's calendar day on THIS computer, as `YYYY-MM-DD` (what a native date box calls today). */
export function todayIso(now: Date = new Date()): string {
  return isoDay(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/**
 * Smooths typing: after the day's or the month's two digits, add the `/` for the user.
 * Only when they are adding characters, so Backspace over a slash still works.
 */
export function autoSlash(next: string, previous: string): string {
  if (next.length <= previous.length) return next;
  if (/^\d{2}$/.test(next) || /^\d{1,2}\/\d{2}$/.test(next)) return `${next}/`;
  return next;
}

/** Why a day is outside [min, max] (ISO strings compare as text), or ''. */
export function rangeProblem(value: string, min?: string, max?: string): string {
  const v = value.slice(0, 10);
  if (min && splitIso(min) && v < min.slice(0, 10)) return `Choose ${dateInWords(min)} or later.`;
  if (max && splitIso(max) && v > max.slice(0, 10)) return `Choose ${dateInWords(max)} or earlier.`;
  return '';
}
