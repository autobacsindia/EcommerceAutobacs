/** The short line after a task field is changed: which task, which field, and what it is now (the server's answer). */
import { formatDue, formatDueDay, minutesText, peopleOf, repeatText, type Task } from './types';

const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 59)}…` : s);

const SAY: Record<string, (t: Task) => string> = {
  title: (t) => `name is now “${clip(t.title)}”`,
  description: () => 'description saved',
  priority: (t) => `priority is now ${t.priorityLabel}`,
  dueOn: (t) => (t.dueOn ? `due ${formatDue(t.dueOn, t.dueTime)}` : 'due date removed'),
  dueTime: (t) => (t.dueOn ? `due ${formatDue(t.dueOn, t.dueTime)}` : 'due time removed'),
  startOn: (t) => (t.startOn ? `starts ${formatDueDay(t.startOn)}` : 'start date removed'),
  tags: (t) => (t.tags.length ? `tags: ${clip(t.tags.join(', '))}` : 'tags removed'),
  orderId: (t) => (t.order ? `linked to order ${t.order.code}` : 'order unlinked'),
  status: (t) => `moved to ${t.statusLabel}`,
  stageId: (t) => `moved to ${t.statusLabel}`,
  assigneeId: (t) => `given to ${clip(peopleOf(t).map((p) => p.name).join(', '))}`,
  assigneeIds: (t) => `given to ${clip(peopleOf(t).map((p) => p.name).join(', '))}`,
  archived: (t) => (t.archivedAt ? 'archived' : 'restored'),
  listId: (t) => (t.list ? 'moved to another list' : 'taken out of its list'),
  projectId: (t) => (t.project ? 'moved to another job' : 'taken out of its job'),
  projectListId: () => 'moved to another list in the job',
  estimateMinutes: () => 'time estimate saved',
  repeat: () => 'repeat saved',
};

export function savedText(patch: Record<string, unknown>, task: Task): string {
  const said = [...new Set(Object.keys(patch).map((k) => SAY[k]?.(task)).filter(Boolean))];
  return `${task.code}: ${said.join(', ') || 'saved'}`;
}
