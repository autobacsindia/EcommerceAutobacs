/**
 * Team calendar + today dashboard helpers (pure — tests/teamCalendar.test.ts).
 * The server decides who is listed; these only lay the answer out.
 */
import type { TeamCalendar, TeamLeaveDay, TodayGroup } from '../api/types';
import { addDays, shiftMonth } from './dates';

export type CalView = 'week' | 'month';

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Monday of the week `date` falls in (weeks run Monday → Sunday). */
export function weekStart(date: string): string {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

/** The dates a view shows around `anchor`. A month view is the calendar month. */
export function viewRange(view: CalView, anchor: string): { from: string; to: string; dates: string[] } {
  let from: string;
  let to: string;
  if (view === 'week') {
    from = weekStart(anchor);
    to = addDays(from, 6);
  } else {
    from = `${anchor.slice(0, 7)}-01`;
    to = addDays(`${shiftMonth(anchor.slice(0, 7), 1)}-01`, -1);
  }
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  return { from, to, dates };
}

/** Move the anchor one week or one month. */
export function stepAnchor(view: CalView, anchor: string, n: number): string {
  return view === 'week' ? addDays(anchor, 7 * n) : `${shiftMonth(anchor.slice(0, 7), n)}-01`;
}

export type CalDay = { date: string; holiday: string | null; out: TeamLeaveDay[] };

/** One row per date: the holiday (if any) and who is out, A→Z. */
export function calendarDays(cal: TeamCalendar | undefined, dates: string[]): CalDay[] {
  const holidays = new Map((cal?.holidays ?? []).map((h) => [h.date, h.name]));
  const out = new Map<string, TeamLeaveDay[]>();
  for (const l of cal?.leave ?? []) {
    const list = out.get(l.date) ?? [];
    list.push(l);
    out.set(l.date, list);
  }
  return dates.map((date) => ({
    date,
    holiday: holidays.get(date) ?? null,
    out: (out.get(date) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

/** Days where two or more people are out — the clashes to avoid. */
export const clashDays = (days: CalDay[]) => days.filter((d) => d.out.length >= 2).length;

export const TODAY_GROUPS: { key: TodayGroup; label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'grey' }[] = [
  { key: 'present', label: 'At work', tone: 'ok' },
  { key: 'late', label: 'Late', tone: 'warn' },
  { key: 'not_in', label: 'Not in yet', tone: 'bad' },
  { key: 'on_leave', label: 'On leave', tone: 'info' },
  { key: 'clocked_out', label: 'Clocked out', tone: 'grey' },
  { key: 'off', label: 'Day off', tone: 'grey' },
];

export const OFF_LABEL = { weekly_off: 'Weekly off', holiday: 'Holiday', no_clock: 'No clock-in needed' } as const;
export const groupLabel = (g: TodayGroup) => TODAY_GROUPS.find((x) => x.key === g)?.label ?? g;
