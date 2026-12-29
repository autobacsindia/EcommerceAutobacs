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

/** What a job update is: plain words, or a photo of the work at one stage. */
export type PhotoStage = 'note' | 'before' | 'after' | 'progress';

/** An update's text: the words alone, or "Before photo — scratch on bumper". */
export function photoNote(stage: PhotoStage, note: string): string {
  if (stage === 'note') return note.trim();
  const head = stage === 'before' ? 'Before photo' : stage === 'after' ? 'After photo' : 'Work photo';
  const n = note.trim();
  return n ? `${head} — ${n}` : head;
}

/** The Monday–Sunday week (IST days) that holds `date`. */
export function weekOf(date: string): string[] {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  const monday = addDaysUtc(date, -((dow + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDaysUtc(monday, i));
}
const addDaysUtc = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** day → its tasks (server order kept); every day of `days` present, even empty. */
export function byDay(rows: TaskRow[], days: string[]): Record<string, TaskRow[]> {
  const out: Record<string, TaskRow[]> = Object.fromEntries(days.map((d) => [d, []]));
  for (const t of rows) if (t.dueOn && out[t.dueOn]) out[t.dueOn].push(t);
  return out;
}

export type BoardColumn = { key: TaskRow['status']; title: string; tasks: TaskRow[] };
/** Open tasks by status (To do / In progress / Waiting) + the done ones, for the board. */
export function boardColumns(open: TaskRow[], done: TaskRow[]): BoardColumn[] {
  const col = (key: TaskRow['status'], title: string) => ({ key, title, tasks: open.filter((t) => t.status === key) });
  return [col('todo', 'To do'), col('in_progress', 'In progress'), col('waiting', 'Waiting'), { key: 'done', title: 'Done', tasks: done }];
}

// ── followers ────────────────────────────────────────────────────────────────

/**
 * What to send to PATCH /staff/tasks/:id/followers to go from `before` to
 * `after` (person ids). Only the difference travels, so two people editing the
 * list at once do not wipe each other's picks.
 */
export function followerChange(before: string[], after: string[]): { add: string[]; remove: string[] } {
  const was = new Set(before);
  const now = new Set(after);
  return { add: [...now].filter((x) => !was.has(x)), remove: [...was].filter((x) => !now.has(x)) };
}

/**
 * Who may be picked as a follower: not someone already doing it (they hear
 * about it anyway — the server drops them too).
 */
export function followerCandidates<P extends { id: string }>(people: P[], doing: { id: string | null }[]): P[] {
  const busy = new Set(doing.map((d) => d.id));
  return people.filter((p) => !busy.has(p.id));
}

/** The one line on the task card: "Nobody yet", "Asha", "Asha, Ravi +2". */
export function followersLine(followers: { name: string }[] | undefined, max = 2): string {
  const list = followers ?? [];
  if (!list.length) return 'Nobody yet';
  const shown = list.slice(0, max).map((f) => f.name).join(', ');
  return list.length > max ? `${shown} +${list.length - max}` : shown;
}

export type TaskGrouping = '' | 'status' | 'assignee' | 'priority';
export const TASK_GROUPINGS: { value: Exclude<TaskGrouping, ''>; label: string }[] = [
  { value: 'status', label: 'Status' }, { value: 'assignee', label: 'Person' }, { value: 'priority', label: 'Priority' },
];

/** The list's groups by something other than the due date, from the rows loaded; a shared task sits under each of its people (as on RV web). */
export function groupTasksBy(rows: TaskRow[], by: Exclude<TaskGrouping, ''>): { key: string; title: string; tasks: TaskRow[] }[] {
  if (by === 'status') {
    return ([['in_progress', 'In progress'], ['waiting', 'Waiting'], ['todo', 'To do'], ['done', 'Done']] as const)
      .map(([key, title]) => ({ key, title, tasks: rows.filter((t) => t.status === key) })).filter((g) => g.tasks.length);
  }
  if (by === 'priority') {
    return ([['urgent', 'Urgent'], ['high', 'High'], ['normal', 'Normal'], ['low', 'Low']] as const)
      .map(([key, title]) => ({ key, title, tasks: rows.filter((t) => t.priority === key) })).filter((g) => g.tasks.length);
  }
  const people = new Map<string, { key: string; title: string; tasks: TaskRow[] }>();
  for (const t of rows) {
    for (const p of t.assignees) {
      const key = p.id ?? p.name;
      if (!people.has(key)) people.set(key, { key, title: p.name || 'Someone', tasks: [] });
      people.get(key)!.tasks.push(t);
    }
  }
  return [...people.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/** What was typed in the list's search box: "#hilux" asks for a tag, anything else for words. */
export function searchFilter(text: string): { q?: string; tag?: string } {
  const s = text.trim();
  if (!s.startsWith('#')) return s ? { q: s } : {};
  const tag = s.slice(1).trim().toLowerCase();
  return tag ? { tag } : {};
}

/** The earliest month the server accepts. */
export const FIRST_TASK_MONTH = '2025-01';

/** What the month says about one task, in RV web's words. */
export function monthOutcome(t: { bucket: string; month: { late: boolean; completed: boolean; overdue: boolean } }): { text: string; tone: 'ok' | 'bad' | 'grey' } {
  if (t.month.completed) return t.month.late ? { text: 'Done late', tone: 'bad' } : { text: 'Done on time', tone: 'ok' };
  if (t.month.overdue) return { text: t.bucket === 'done' ? 'Done late' : 'Late, still open', tone: 'bad' };
  return { text: 'Not done yet', tone: 'grey' };
}

/** What a change to many tasks did: "3 changed. 1 not changed: You can't edit this task." */
export function bulkWords(r: { changed: number; unchanged: number; failed: number; results: { ok: boolean; error?: string }[] }): string {
  const reasons = [...new Set(r.results.filter((x) => !x.ok).map((x) => x.error).filter(Boolean))];
  return [
    r.changed ? `${r.changed} changed.` : r.failed ? '' : 'Already like that.',
    r.failed ? `${r.failed} not changed${reasons.length ? `: ${reasons.slice(0, 2).join(' ')}` : '.'}` : '',
  ].filter(Boolean).join(' ');
}
