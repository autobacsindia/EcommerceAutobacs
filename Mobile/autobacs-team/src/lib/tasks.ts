/**
 * Pure helpers for the Tasks tab — tested in tests/tasks.test.ts.
 */
import type { JobDetails, TaskRow } from '../api/tasks';
import { formatDay } from './dates';

export type TaskGroupKey = 'overdue' | 'today' | 'upcoming' | 'none';
export type TaskGroup = { key: TaskGroupKey; title: string; tasks: TaskRow[] };

const TITLES: Record<TaskGroupKey, string> = {
  overdue: 'Overdue',
  today: 'Today',
  upcoming: 'Upcoming',
  none: 'No date',
};

/**
 * Overdue / Today / Upcoming / No date, in the server's order inside each group.
 * The server's own `overdue` flag wins (it knows due times: a task due today at
 * 10:00 is overdue at 11:00); `dueOn` against today (IST) places the rest.
 * Empty groups are left out.
 */
export function groupTasks(rows: TaskRow[], today: string): TaskGroup[] {
  const by: Record<TaskGroupKey, TaskRow[]> = { overdue: [], today: [], upcoming: [], none: [] };
  for (const t of rows) {
    if (t.overdue || (t.dueOn && t.dueOn < today)) by.overdue.push(t);
    else if (!t.dueOn) by.none.push(t);
    else if (t.dueOn === today || t.dueToday) by.today.push(t);
    else by.upcoming.push(t);
  }
  return (Object.keys(by) as TaskGroupKey[]).filter((k) => by[k].length).map((k) => ({ key: k, title: TITLES[k], tasks: by[k] }));
}

/** "Due 3 Dec, 10:30" / "Due 3 Dec" / "" — for a row's second line. */
export function dueLabel(t: Pick<TaskRow, 'dueOn' | 'dueTime'>): string {
  if (!t.dueOn) return '';
  return `Due ${formatDay(t.dueOn)}${t.dueTime ? `, ${t.dueTime}` : ''}`;
}

/** The job card facts the floor needs, in order. Money stays on the panel. */
const JOB_FIELDS: { key: string; label: string; date?: boolean }[] = [
  { key: 'customerName', label: 'Customer' },
  { key: 'customerPhone', label: 'Phone' },
  { key: 'vehicleModel', label: 'Vehicle' },
  { key: 'vehicleReg', label: 'Registration' },
  { key: 'vehicleReceivedOn', label: 'Received', date: true },
  { key: 'odometerKm', label: 'Odometer (km)' },
  { key: 'workToDo', label: 'Work to do' },
  { key: 'conditionNotes', label: 'Condition when received' },
  { key: 'deliveryOn', label: 'Delivery', date: true },
];

export function jobFacts(details: JobDetails | null | undefined): { label: string; value: string }[] {
  if (!details) return [];
  const out: { label: string; value: string }[] = [];
  for (const f of JOB_FIELDS) {
    const raw = details.values?.[f.key];
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const value = String(raw).trim();
    out.push({ label: f.label, value: f.date && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDay(value) : value });
  }
  if (details.order?.number) out.push({ label: 'Order', value: details.order.number });
  for (const c of details.custom || []) if (c.value?.trim()) out.push({ label: c.label, value: c.value.trim() });
  return out;
}

/** "KL 07 AB 1234 · Toyota Hilux" — a job row's second line, from its details. */
export function jobVehicle(details: JobDetails | null | undefined): string {
  const v = details?.values || {};
  return [v.vehicleReg, v.vehicleModel].filter((x) => x !== null && x !== undefined && String(x).trim()).join(' · ');
}

export const isImage = (f: { mime?: string; kind?: string }): boolean => f.kind === 'image' || /^image\//.test(f.mime || '');

/** A photo update's text: "Before photo — scratch on bumper". */
export function photoNote(stage: 'before' | 'after' | 'progress', note: string): string {
  const head = stage === 'before' ? 'Before photo' : stage === 'after' ? 'After photo' : 'Work photo';
  const n = note.trim();
  return n ? `${head} — ${n}` : head;
}
