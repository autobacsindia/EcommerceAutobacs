/**
 * Plain-English lines for "my late/early marks" (pure — tested in
 * tests/marks.test.ts). The SERVER counts marks and LOP;
 * this only words what it sent. Rule numbers come from the server's `rules`;
 * without them the copy stays general rather than guess a figure HR changed.
 */
import type { AttendanceDay, MonthSummary } from '../api/types';
import { formatPaise } from './format';

/** `marks` is what the server counted (lateMark/earlyMark); late/early minutes are shown as information. */
export type MarkRow = { date: string; late: number; early: number; marks: number; allowed: boolean };

/** The server's mark flag; an older server without it → the late/early flag. */
const marked = (flag: boolean | undefined, fallback: boolean | undefined) => (flag ?? fallback ?? false);

/** Days worth showing: late or left early. Newest first. */
export function markRows(days: AttendanceDay[]): MarkRow[] {
  return days
    .filter((d) => d.isLate || d.isEarly)
    .map((d) => ({
      date: d.date,
      late: d.isLate ? d.lateMinutes : 0,
      early: d.isEarly ? d.earlyMinutes ?? 0 : 0,
      allowed: !!d.earlyAllowed,
      marks: Number(marked(d.lateMark, d.isLate)) + Number(marked(d.earlyMark, d.isEarly)),
    }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Marks this month: the server's figure, else late days (older servers). */
export function totalMarks(s: MonthSummary): number {
  if (s.marks != null) return s.marks;
  if (s.lateCount != null || s.earlyCount != null) return (s.lateCount ?? 0) + (s.earlyCount ?? 0);
  return s.lateMarks;
}

const hm = (min: number) => {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
export const minutesText = hm;

/** "½ day", "1 day", "1½ days" */
export function daysText(days: number): string {
  const whole = Math.floor(days);
  const half = days - whole >= 0.5;
  if (!whole && half) return '½ day';
  return `${whole}${half ? '½' : ''} ${whole === 1 && !half ? 'day' : 'days'}`;
}

/** The rules, worded. */
export function ruleLines(s: MonthSummary): string[] {
  const r = s.rules;
  const lines: string[] = [];
  if (r?.graceMinutes != null) lines.push(`Coming in more than ${r.graceMinutes} min after your shift starts = 1 mark.`);
  else lines.push('Coming in late = 1 mark.');
  if (r?.earlyGraceMinutes != null) lines.push(`Leaving more than ${r.earlyGraceMinutes} min before your shift ends = 1 mark.`);
  else lines.push('Leaving early = 1 mark.');
  lines.push('Leaving early with an approved request is not a mark.');
  const perHalf = s.marksPerHalfDayLop ?? r?.marksPerHalfDayLop;
  if (perHalf) lines.push(`Every ${perHalf} marks in a month = ½ day of pay cut.`);
  else lines.push('Marks can cut pay at the end of the month.');
  if (r?.punctualityBonusPaise) lines.push(`On-time bonus: ${formatPaise(r.punctualityBonusPaise)} a month when you have few or no marks.`);
  return lines;
}

/** One sentence on what the marks cost this month. */
export function marksVerdict(s: MonthSummary): string {
  const marks = totalMarks(s);
  if (!marks) return 'No marks this month. Well done.';
  const lop = s.marksLopDays ?? 0;
  const base = `${marks} ${marks === 1 ? 'mark' : 'marks'} this month.`;
  return lop > 0 ? `${base} That cuts ${daysText(lop)} of pay.` : `${base} No pay cut yet.`;
}
