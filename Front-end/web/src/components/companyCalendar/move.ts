/** Moving an event by dragging it: where it lands, and what the server is asked. Pure. */
import { formatDueTime } from '@/components/tasks/types';
import { addDays, dayLabel } from '@/lib/monthGrid';
import { weekdayOf } from './recurrence';
import { minutes, toTime } from './timeLayout';
import type { CompanyEvent, CompanyOccurrence, FeedItem } from './types';

export type When = { day: string; endDay: string; time: string | null; endTime: string | null };
export type MoveScope = 'one' | 'following' | 'all';
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const STEP_MIN = 15;
const DAY_MIN = 24 * 60;
const LAST_MIN = DAY_MIN - 1;
const SHORTEST_MIN = 30;
const snap = (min: number) => Math.round(min / STEP_MIN) * STEP_MIN;
const clamp = (n: number, from: number, to: number) => Math.min(Math.max(n, from), to);

/** Holidays, leave, home days and salary dates are HR's and are never moved from here; sales items on their own calendar. */
export const canMove = (i: FeedItem): i is CompanyOccurrence => i.kind === 'company' && i.can.edit;

export const byDays = (i: When, n: number): When => ({ day: addDays(i.day, n), endDay: addDays(i.endDay, n), time: i.time, endTime: i.endTime });
/** To another start on one day, as long as it was; it never runs past midnight. */
export function toStart(i: When, day: string, start: number): When {
  const length = i.endTime ? minutes(i.endTime) - minutes(i.time!) : 0;
  const at = clamp(snap(start), 0, DAY_MIN - Math.max(length, SHORTEST_MIN));
  return { day, endDay: day, time: toTime(at), endTime: i.endTime ? toTime(Math.min(at + length, LAST_MIN)) : null };
}
export const toEnd = (i: When, end: number): When => ({ ...i, endTime: toTime(clamp(snap(end), Math.min(minutes(i.time!) + STEP_MIN, LAST_MIN), LAST_MIN)) });
/** An empty stretch drawn from `a` to `b`, in half hours. */
export function stretch(day: string, a: number, b: number): When {
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  const start = clamp(Math.floor(from / 30) * 30, 0, DAY_MIN - 30);
  return { day, endDay: day, time: toTime(start), endTime: toTime(Math.min(Math.max(Math.ceil(to / 30) * 30, start + 30), LAST_MIN)) };
}

export const sameWhen = (a: When, b: When) => a.day === b.day && a.endDay === b.endDay && (a.time ?? '') === (b.time ?? '') && (a.endTime ?? '') === (b.endTime ?? '');
export const whenWords = (w: When) => [dayLabel(w.day), w.time && formatDueTime(w.time)].filter(Boolean).join(', ');
const times = (w: When) => ({ startTime: w.time ?? '', endTime: w.endTime ?? '' });

/** An event every day has no other day to go to: only one date of it can change its day. */
export const scopesFor = (e: CompanyEvent, from: When, to: When): MoveScope[] => (
  from.day !== to.day && (e.repeat === 'workdays' || (e.repeat === 'custom' && e.rule?.freq === 'day')) ? ['one'] : ['one', 'following', 'all']);

/** The PATCH body, without the rev. */
export function moveBody(e: CompanyEvent | null, on: CompanyOccurrence, to: When, scope: MoveScope): object {
  if (!e?.repeat) return { day: to.day, endDay: to.endDay, ...times(to) };
  if (scope !== 'all') return { onDay: on.onDay, ...(scope === 'following' ? { following: true } : {}), day: to.day, ...times(to) };
  const shift = daysBetween(on.day, to.day);
  if (!shift) return times(to);
  const [was, now] = [weekdayOf(on.day), weekdayOf(to.day)];
  // Monday, Wednesday and Friday, with the Wednesday dragged to Thursday: the Mondays and Fridays stay.
  if (e.repeat === 'custom' && e.rule?.freq === 'week' && e.rule.weekdays.length > 1 && weekdayOf(e.day) !== was) {
    return { ...times(to), repeat: 'custom', rule: { ...e.rule, weekdays: [...new Set(e.rule.weekdays.map((w) => (w === was ? now : w)))].sort() } };
  }
  return { day: addDays(e.day, shift), ...times(to) };
}
/** The body that puts it back; null when one step cannot. */
export function undoBody(e: CompanyEvent | null, on: CompanyOccurrence, scope: MoveScope): object | null {
  const was: When = { day: on.day, endDay: on.endDay, time: on.time, endTime: on.endTime };
  if (!e?.repeat) return { day: was.day, endDay: was.endDay, ...times(was) };
  if (scope === 'one') return { onDay: on.onDay, day: was.day, ...times(was) };
  // Changed single dates were carried along with the move; they would not all come back.
  if (scope === 'following' || e.exceptions.length) return null;
  return { day: e.day, startTime: e.time ?? '', endTime: e.endTime ?? '', ...(e.rule ? { repeat: 'custom', rule: e.rule } : {}) };
}
