/** Attendance board, alarm answers and the monthly late and early counts, in the website's words (pure — tests/staffReports.test.ts). */
import type { AlarmAnswerRow, AlarmChoice, MonthSummary, TodayRow } from '../api/types';
import { formatMinutes, formatTime } from '../lib/dates';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'grey';
export type BoardFilter = 'all' | 'late' | 'absent' | 'review';
export const BOARD_FILTERS: { value: BoardFilter; label: string }[] = [
  { value: 'all', label: 'Everyone' }, { value: 'late', label: 'Late' }, { value: 'absent', label: 'Not in or absent' }, { value: 'review', label: 'Needs review' },
];

/** One status per person, from the server's own day record. */
export function boardStatus(row: Pick<TodayRow, 'day' | 'state'>): { label: string; tone: Tone } {
  const d = row.day;
  if (!d) return { label: 'Not in yet', tone: 'grey' };
  if (d.needsReview) return { label: 'Needs review', tone: 'warn' };
  switch (d.status) {
    case 'leave': return { label: 'On leave', tone: 'info' };
    case 'half_leave': return { label: 'Half-day leave', tone: 'info' };
    case 'holiday': return { label: 'Holiday', tone: 'grey' };
    case 'weekly_off': return { label: 'Weekly off', tone: 'grey' };
    case 'absent': return { label: 'Absent', tone: 'bad' };
    default:
      if (d.noClock && !d.firstIn) return { label: 'No clock-in needed', tone: 'grey' };
      if (d.isLate) return { label: `Late ${d.lateMinutes}m`, tone: 'warn' };
      return { label: row.state === 'out' ? 'Clocked out' : 'Present', tone: 'ok' };
  }
}
export function boardMatches(row: Pick<TodayRow, 'day'>, f: BoardFilter): boolean {
  if (f === 'late') return !!row.day?.isLate;
  if (f === 'absent') return !row.day || row.day.status === 'absent';
  if (f === 'review') return !!row.day?.needsReview;
  return true;
}
/** "In 10:02 am · Out 7:01 pm (auto) · Worked 8h 20m" */
export function boardTimes({ day: d }: Pick<TodayRow, 'day'>): string {
  if (!d) return '';
  return [
    d.firstIn ? `In ${formatTime(d.firstIn)}` : '',
    d.lastOut ? `Out ${formatTime(d.lastOut)}${d.autoClosed ? ' (auto)' : ''}` : '',
    d.workedMinutes ? `Worked ${formatMinutes(d.workedMinutes)}` : '',
  ].filter(Boolean).join(' · ');
}

const CHOICE_TONE: Partial<Record<AlarmChoice, Tone>> = {
  late: 'warn', not_coming: 'bad', forgot: 'warn', left_early: 'warn', left_for_day: 'warn', overtime: 'info', official_work: 'info', working_outside: 'info',
};
export const alarmTone = (c: AlarmChoice | null): Tone => (c ? CHOICE_TONE[c] ?? 'grey' : 'bad');
/** The extra the person gave: arrival time for "late", how much longer for "still working". */
export function alarmDetail(r: Pick<AlarmAnswerRow, 'choice' | 'expectedAt' | 'overtimeMinutes'>): string {
  if (r.choice === 'late' && r.expectedAt) return `Will arrive by ${formatTime(r.expectedAt)}`;
  if (r.choice === 'overtime' && r.overtimeMinutes) return `Staying ${formatMinutes(r.overtimeMinutes)} more`;
  return '';
}

/** The server's own monthly counts (payroll uses the same ones), never recounted here. */
export const monthCounts = (s: MonthSummary): [string, string][] => [
  ['Late', String(s.lateCount ?? 0)],
  ['Early', String(s.earlyCount ?? 0)],
  ['Marks', String(s.marks ?? 0)],
  ['Days cut', String(s.marksLopDays ?? 0)],
  ['Absent', String(s.absentDays ?? 0)],
];

/** "By Asha (Admin)"; the system's own lines say so. */
export const historyBy = (r: { actorName: string; actorRole: string }): string =>
  r.actorName === 'system' ? 'Done automatically' : `By ${r.actorName}${r.actorRole ? ` (${r.actorRole})` : ''}`;
