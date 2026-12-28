/**
 * Plain words for one day's detail (pure, tested in tests/dayDetail.test.ts).
 * Every figure is the server's; this only words it and pairs up the breaks.
 */
import type { DayDetail, DayPlace, DayPunch } from '../api/types';
import { formatMinutes, formatTime, minutesBetweenIso } from './dates';

/** The server accepts fixes for this many past days (attendance correctionService). */
export const FIX_MAX_AGE_DAYS = 62;

export function placeText(p: DayPlace): string {
  switch (p.kind) {
    case 'site':
      return p.name ? `At ${p.name}` : 'At the work site';
    case 'home':
      return 'From home';
    case 'away':
      return 'Away from the work site (allowed)';
    case 'outside':
      return 'Outside the work site';
    case 'hr':
      return 'Added by HR';
    case 'correction':
      return 'Fixed by HR after your request';
    case 'auto':
      return 'Closed by the system: no clock-out was made';
    default:
      return '';
  }
}

export function punchLine(p: DayPunch, self: boolean): string {
  const place = p.place.kind === 'correction' && !self ? 'Fixed by HR after a request' : placeText(p.place);
  return [place, p.offline ? 'Sent later, phone was offline' : '', p.status === 'pending_review' ? 'Waiting for HR to check' : ''].filter(Boolean).join(' · ');
}

export type BreakRow = { id: string; from: string; to: string | null; minutes: number | null; kind: string | null };

/** break_start / break_end pairs. A break still open, or ended by clocking out, is kept. */
export function breakRows(punches: DayPunch[]): BreakRow[] {
  const out: BreakRow[] = [];
  let open: DayPunch | null = null;
  const close = (at: string | null) => {
    if (!open) return;
    out.push({ id: open.id, from: open.at, to: at, minutes: at ? minutesBetweenIso(open.at, at) : null, kind: open.breakKind });
    open = null;
  };
  for (const p of punches) {
    if (p.type === 'break_start') {
      close(null);
      open = p;
    } else if (p.type === 'break_end' || p.type === 'out') close(p.at);
  }
  close(null);
  return out;
}

export function noteText(d: Pick<DayDetail, 'note'>, self: boolean): string | null {
  switch (d.note) {
    case 'before_joining':
      return self ? 'This is before your joining date, so it is not counted.' : 'This is before the joining date, so it is not counted.';
    case 'after_leaving':
      return self ? 'This is after your last working day, so it is not counted.' : 'This is after the last working day, so it is not counted.';
    case 'before_first_punch':
      return self
        ? 'This day shows Absent because you had not made your first clock-in in the app yet. If you worked this day, ask HR to fix it.'
        : 'Shows Absent because the first clock-in in the app came later. If this person worked this day, HR should fix it.';
    default:
      return null;
  }
}

/** The figures card: label and value, only what applies to the day. */
export function figureRows(d: DayDetail): { label: string; value: string }[] {
  const { day } = d;
  const rows: { label: string; value: string }[] = [];
  if (day.firstIn) rows.push({ label: 'First clock-in', value: formatTime(day.firstIn) });
  if (day.lastOut) rows.push({ label: 'Last clock-out', value: formatTime(day.lastOut) });
  if (day.workedMinutes) rows.push({ label: 'Hours worked', value: formatMinutes(day.workedMinutes) });
  if (day.breakMinutes) rows.push({ label: 'Breaks', value: formatMinutes(day.breakMinutes) });
  if (day.isLate && day.lateMinutes) rows.push({ label: 'Late by', value: formatMinutes(day.lateMinutes) });
  if (day.isEarly && day.earlyMinutes) rows.push({ label: 'Left early by', value: formatMinutes(day.earlyMinutes) });
  if (day.overtimeMinutes > 0) {
    const state = day.overtimeStatus === 'approved' ? `${formatMinutes(day.overtimeApprovedMinutes ?? 0)} approved` : day.overtimeStatus === 'rejected' ? 'not approved' : 'waiting for approval';
    rows.push({ label: 'Overtime', value: `${formatMinutes(day.overtimeMinutes)} (${state})` });
  }
  return rows;
}

const ALARM: Record<string, string> = {
  late: 'Running late',
  not_coming: 'Not coming',
  working_outside: 'Working outside',
  overtime: 'Staying for overtime',
  forgot: 'Forgot to clock out',
  left_early: 'Left early',
  official_work: 'Out on official work',
  on_break: 'On a break',
  left_for_day: 'Left for the day',
  other: 'Other reason',
};
const ALARM_FOR: Record<string, string> = { clock_in: 'Clock-in alarm', clock_out: 'Clock-out alarm', left_area: 'Left the work site' };
export const alarmTitle = (kind: string) => ALARM_FOR[kind] ?? 'Attendance alarm';
export const alarmAnswer = (choice: string | null) => (choice ? ALARM[choice] ?? 'Answered' : 'Not answered');

const STEP: Record<string, string> = { head: 'Team head', hr: 'HR', management: 'Management' };
/** "HR approved it: Hema" — one answered step of a request. */
export function decisionTitle(d: { step: string; decision: string; byName: string }): string {
  const did = d.decision === 'approved' ? 'approved' : d.decision === 'rejected' ? 'did not approve' : d.decision;
  return `${STEP[d.step] ?? 'HR'} ${did}${d.byName ? `: ${d.byName}` : ''}`;
}
