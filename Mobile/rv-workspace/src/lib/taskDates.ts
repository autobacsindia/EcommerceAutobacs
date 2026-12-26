/**
 * New dates on a task (RV web lateDates.tsx): the words, and what may be sent. Pure,
 * tested. The server decides who may ask or answer, and checks the date again.
 */
import type { TaskRow } from '../api/tasks';
import { formatDay, istDate } from './dates';
import { formatTime12 } from './pickers';

/** The same list as the server's (models/StaffTask.js LATE_REASONS). */
export const LATE_REASONS = [
  { value: 'waiting_on_someone', label: 'Waiting on someone else' },
  { value: 'more_work', label: 'Too much other work' },
  { value: 'needed_info', label: 'Needed more information' },
  { value: 'outside_delay', label: 'Customer, supplier or courier delay' },
  { value: 'forgot', label: 'Forgot or missed it' },
  { value: 'other', label: 'Other' },
];
export const NOTE_MIN = 5;
export type AskKind = 'late' | 'early' | 'start';
export const ASK_TEXT: Record<AskKind, { open: string; why: string }> = {
  late: { open: 'Say why, and ask for a new date', why: 'Why wasn’t it done on time?' },
  early: { open: 'Need more time? Ask before it’s late', why: 'Why do you need more time?' },
  start: { open: 'Can’t make this date', why: 'Why can’t you make this date?' },
};
export const askKind = (t: Pick<TaskRow, 'overdue' | 'can'>): AskKind => (t.overdue ? 'late' : t.can.accept ? 'start' : 'early');

export const dueText = (dueOn: string, dueTime?: string | null) => `${formatDay(dueOn)}${dueTime ? `, ${formatTime12(dueTime)}` : ''}`;
/** 'YYYY-MM-DD' or 'YYYY-MM-DD HH:mm', as the server writes an approved date. */
export const dueKeyText = (key: string) => dueText(key.slice(0, 10), key.slice(11, 16) || null);

/** Still ahead, India time. */
export function isAhead(dueOn: string, dueTime: string | null, now = new Date()): boolean {
  const today = istDate(now);
  if (!dueOn || dueOn < today) return false;
  return dueOn > today || !dueTime || dueTime > new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(11, 16);
}
