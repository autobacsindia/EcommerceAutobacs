/**
 * "Make a task" from a message: what the form starts with, and the staff Tasks
 * due-date rules (the same as RV Workspace, src/lib/taskDueRules.ts there). The
 * server still decides; this only says so before it refuses. Pure —
 * tests/makeTask.test.ts.
 */
import type { Message } from '../api/types';
import { copyableText, plainText } from './richText';

export type Priority = 'urgent' | 'high' | 'normal' | 'low';
export type TaskRules = { approvalAfterDays: number; maxDays: Record<Priority, number> };
export const DEFAULT_RULES: TaskRules = { approvalAfterDays: 9, maxDays: { urgent: 0, high: 1, normal: 30, low: 60 } };
export const TITLE_MAX = 200;
export const TITLE_MIN = 2;
export const NOTES_MAX = 20_000;

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
/** A task's due day is an Indian calendar day, whatever the phone's clock is set to. */
export const istToday = (now = Date.now()): string => new Date(now + IST_MS).toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export const canMakeTask = (m: Pick<Message, 'kind' | 'deleted' | 'pending'>): boolean => m.kind === 'user' && !m.deleted && !m.pending;

/** The first line (cut at a word) as the title; the whole message as notes when the title cannot hold it. */
export function taskFrom(m: Pick<Message, 'text' | 'attachments'>): { title: string; notes: string } {
  const full = copyableText(m.text);
  const files = m.attachments.map((a) => a.name).filter(Boolean);
  const first = plainText(full.split('\n').find((l) => plainText(l)) ?? '');
  let title = first;
  if (title.length > TITLE_MAX) {
    const cut = title.slice(0, TITLE_MAX - 1);
    title = `${cut.replace(/\s+\S*$/, '') || cut}…`;
  }
  const notes = [full === title ? '' : full, files.length ? `Files in the chat: ${files.join(', ')}` : ''].filter(Boolean).join('\n\n');
  return { title, notes: notes.slice(0, NOTES_MAX) };
}

/** Days to offer: past the priority's limit the server refuses, so those are not shown. */
export function dueChoices(today: string, priority: Priority, rules: TaskRules = DEFAULT_RULES): { label: string; value: string | null }[] {
  const max = rules.maxDays[priority] ?? DEFAULT_RULES.maxDays[priority];
  return [
    ...[{ label: 'Today', n: 0 }, { label: 'Tomorrow', n: 1 }, { label: 'In 3 days', n: 3 }, { label: 'In a week', n: 7 }]
      .filter((d) => d.n <= max)
      .map((d) => ({ label: d.label, value: addDays(today, d.n) as string | null })),
    { label: 'No date', value: null },
  ];
}
