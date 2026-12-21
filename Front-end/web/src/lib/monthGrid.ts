/** 'YYYY-MM-DD' arithmetic on calendar days (UTC inside, so no clock or zone shifts). */
const parse = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) => { const d = parse(ymd); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
export const monthStart = (ymd: string) => `${ymd.slice(0, 7)}-01`;
export const addMonths = (first: string, n: number) => { const d = parse(first); d.setUTCMonth(d.getUTCMonth() + n); return fmt(d); };

/** The days on screen for the month starting `first`: whole weeks, Monday first (28 to 42 days). */
export function monthGrid(first: string): string[] {
  const back = (parse(first).getUTCDay() + 6) % 7;
  const start = addDays(first, -back);
  const last = addDays(addMonths(first, 1), -1);
  const days: string[] = [];
  for (let d = start; days.length < 42; d = addDays(d, 1)) {
    days.push(d);
    if (d >= last && days.length % 7 === 0) break;
  }
  return days;
}

const label = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
  return (ymd: string) => format.format(parse(ymd)).replace(',', '');
};
/** 'December 2026' */
export const monthLabel = label({ month: 'long', year: 'numeric' });
/** 'Mon 21 Dec' */
export const dayLabel = label({ weekday: 'short', day: 'numeric', month: 'short' });
/** 'Monday 21 December 2026' */
export const longDayLabel = label({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
