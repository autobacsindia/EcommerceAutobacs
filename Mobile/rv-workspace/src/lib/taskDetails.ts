/**
 * A task's details form (title, notes, dates to start, tags, estimate, repeat,
 * order, project, list): what the boxes hold, why a value would be refused, and
 * exactly which fields a save sends. Same limits and words as RV web
 * (components/tasks/types.ts). Pure: tests/taskDetails.test.ts.
 */
import type { NewTask, Repeat, Task, TaskChanges } from '../api/tasks';
import { notesForEditing, textForSaving } from './richText';

export const TITLE_MAX = 200;
export const NOTES_MAX = 20000;
export const TAGS_MAX = 10;
export const TAG_MAX = 24;
export const SUBTASKS_MAX = 50;
export const REPEAT_EVERY_MAX = 99;
const ESTIMATE_MAX_MINUTES = 60000;
export const TIME_NOTE_MAX = 200;
export const TIME_PAST_DAYS = 90;

/** What the server does to a tag, so the screen shows what will be saved. */
export const cleanTag = (raw: string): string =>
  raw.replace(/\s+/g, ' ').trim().replace(/^#+/, '').trim().toLowerCase().slice(0, TAG_MAX);

export function addTag(tags: string[], raw: string): string[] {
  const t = cleanTag(raw);
  return !t || tags.includes(t) || tags.length >= TAGS_MAX ? tags : [...tags, t];
}

/** A typed length of time in whole minutes, or null: "90", "45m", "1h 30m", "1:30", "1.5h". */
export function parseDuration(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d+)\s*(?:m|min|mins)?$/))) return Number(m[1]);
  if ((m = s.match(/^(\d+):([0-5]\d)$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)$/))) return Math.round(Number(m[1]) * 60);
  if ((m = s.match(/^(\d+)\s*(?:h|hr|hrs)\s*(\d+)\s*(?:m|min|mins)?$/))) return Number(m[1]) * 60 + Number(m[2]);
  return null;
}
export function durationProblem(minutes: number | null): string {
  if (minutes === null) return 'Type a length like 45, 1h 30m or 1:30.';
  return minutes < 1 || minutes > 24 * 60 ? 'Enter between 1 minute and 24 hours.' : '';
}
export function estimateProblem(minutes: number | null): string {
  if (minutes === null) return 'Type a length like 45, 2h or 1h 30m.';
  return minutes < 1 || minutes > ESTIMATE_MAX_MINUTES ? 'Enter between 1 minute and 1000 hours.' : '';
}
/** "1h 30m": minutes as they are typed. */
export function minutesText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
/** "45s", "12m", "1h 05m". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return !h ? `${m}m` : m ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
}
/** "0:42:10". */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

const ordinal = (n: number) => {
  const rem = n % 100;
  if (rem >= 11 && rem <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
};
export function repeatText(r: Repeat | null | undefined): string {
  if (!r) return 'Never';
  const base = r.every === 1 ? `Every ${r.unit}` : `Every ${r.every} ${r.unit}s`;
  return r.unit === 'month' && r.day ? `${base} on the ${ordinal(r.day)}` : base;
}

export type DetailsDraft = {
  title: string;
  /** The phone's plain lines; null = formatted in a way the phone would lose, so it is left alone. */
  notes: string | null;
  startOn: string;
  tags: string[];
  estimate: string;
  repeat: Repeat | null;
  order: { id: string; code: string } | null;
  projectId: string | null;
  projectListId: string | null;
  listId: string | null;
};

export const EMPTY_DRAFT: DetailsDraft = {
  title: '', notes: '', startOn: '', tags: [], estimate: '', repeat: null, order: null, projectId: null, projectListId: null, listId: null,
};

export function draftOf(t: Task): DetailsDraft {
  const notes = notesForEditing(t.description);
  const r = t.repeat;
  return {
    title: t.title,
    notes: notes.editable ? notes.text : null,
    startOn: t.startOn ?? '',
    tags: t.tags ?? [],
    estimate: t.estimateMinutes ? minutesText(t.estimateMinutes) : '',
    repeat: r ? { unit: r.unit as Repeat['unit'], every: r.every, ...(r.day ? { day: r.day } : {}) } : null,
    order: t.order ?? null,
    projectId: t.project ?? null,
    projectListId: t.projectList ?? null,
    listId: t.list ?? null,
  };
}

/** Why it cannot be saved ('' = fine). */
export function draftProblem(d: DetailsDraft, dueOn: string | null): string {
  if (d.title.trim().length < 2) return 'The title needs at least 2 letters.';
  if (d.estimate.trim()) {
    const p = estimateProblem(parseDuration(d.estimate));
    if (p) return p;
  }
  if (d.startOn && dueOn && d.startOn > dueOn) return "The start date can't be after the due date.";
  if (d.repeat && !dueOn) return 'A repeating task needs a due date.';
  if (d.repeat && (!Number.isInteger(d.repeat.every) || d.repeat.every < 1 || d.repeat.every > REPEAT_EVERY_MAX)) return `Repeat every 1 to ${REPEAT_EVERY_MAX}.`;
  return '';
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Only the fields that were changed here, so a save never undoes someone else's edit of another field. */
export function changesFrom(t: Task, before: DetailsDraft, d: DetailsDraft): TaskChanges {
  const c: TaskChanges = {};
  if (d.title.trim() !== before.title.trim()) c.title = d.title.trim();
  if (d.notes !== null && d.notes !== before.notes) c.description = textForSaving(t.description, d.notes);
  if (d.startOn !== before.startOn) c.startOn = d.startOn || null;
  if (!same(d.tags, before.tags)) c.tags = d.tags;
  if (d.estimate.trim() !== before.estimate) c.estimateMinutes = d.estimate.trim() ? parseDuration(d.estimate) : null;
  if (!same(d.repeat, before.repeat)) c.repeat = d.repeat ?? 'never';
  if (d.order?.id !== before.order?.id) c.orderId = d.order?.id ?? null;
  if (d.projectId !== before.projectId) c.projectId = d.projectId;
  if (d.projectListId !== before.projectListId) c.projectListId = d.projectId ? d.projectListId : null;
  if (d.listId !== before.listId) c.listId = d.listId;
  return c;
}

/** The extra fields of a new task: only what was filled in. */
export function extrasOf(d: DetailsDraft): Partial<NewTask> {
  return {
    ...(d.notes?.trim() ? { description: d.notes.trim() } : {}),
    ...(d.startOn ? { startOn: d.startOn } : {}),
    ...(d.tags.length ? { tags: d.tags } : {}),
    ...(d.estimate.trim() ? { estimateMinutes: parseDuration(d.estimate) } : {}),
    ...(d.repeat ? { repeat: d.repeat } : {}),
    ...(d.order ? { orderId: d.order.id } : {}),
    ...(d.projectId ? { projectId: d.projectId, ...(d.projectListId ? { projectListId: d.projectListId } : {}) } : {}),
    ...(d.listId ? { listId: d.listId } : {}),
  };
}

/** A copy, as RV web's Duplicate makes it: comments, files, sub-tasks and time stay with the original. */
export function copyOf(t: Task, clientId: string): NewTask {
  const people = t.assignees.flatMap((p) => (p.id ? [p.id] : []));
  return {
    title: `${t.title} (copy)`.slice(0, TITLE_MAX),
    description: t.description || '',
    // A copy under way needs a date; without one it starts in To do.
    ...(t.status === 'in_progress' && t.dueOn ? { status: 'in_progress' as const } : {}),
    priority: t.priority,
    ...(t.dueOn ? { dueOn: t.dueOn, ...(t.dueTime ? { dueTime: t.dueTime } : {}) } : {}),
    ...(t.startOn ? { startOn: t.startOn } : {}),
    ...(t.tags?.length ? { tags: t.tags } : {}),
    ...(t.personal ? { personal: true } : people.length ? { assigneeIds: people, shared: true } : {}),
    ...(t.order ? { orderId: t.order.id } : {}),
    ...(t.list ? { listId: t.list } : {}),
    ...(t.parent ? { parentId: t.parent.id } : {}),
    ...(t.checklistItems.length ? { checklist: t.checklistItems.slice(0, 30).map((c) => c.text) } : {}),
    clientId,
  };
}

/** "2 sub-tasks are still open. Complete anyway?", or '' when nothing is. */
export function openSubtasksQuestion(t: { subtasks?: { total: number; done: number } }): string {
  const n = Math.max(0, (t.subtasks?.total ?? 0) - (t.subtasks?.done ?? 0));
  return n ? `${n === 1 ? '1 sub-task is' : `${n} sub-tasks are`} still open. Complete anyway?` : '';
}

/** The project status a task shows in: its own, else the first of its kind. */
export function stageOf<S extends { id: string; type: string }>(stages: S[], t: { stage?: string | null; status: string }): S | undefined {
  return stages.find((s) => s.id === t.stage) ?? stages.find((s) => s.type === t.status)
    ?? (t.status === 'in_progress' ? stages.find((s) => s.type === 'todo') : undefined);
}
