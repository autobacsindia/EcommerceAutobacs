/**
 * A task's history line in words ("Priya moved it from To do to Done"), the
 * same sentences as RV web's TaskDetail. Unknown actions still read sensibly.
 * Pure — tests/history.test.ts.
 */
import type { HistoryLine } from '../api/tasks';
import { formatDay } from './dates';
import { minutesText } from './taskDetails';

const due = (v: string) => {
  if (!v || v === 'none') return 'none';
  const [d, t] = v.split(' ');
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${formatDay(d)}${t ? ` ${t}` : ''}` : v;
};

const moved = (where: string) => (h: HistoryLine) =>
  (h.from && h.to ? `moved it from the ${where} ${h.from} to ${h.to}` : h.to ? `put it in the ${where} ${h.to}` : `took it out of the ${where} ${h.from}`.trim());
const LINK_WORDS: Record<string, string> = { waiting_on: 'waiting on', blocking: 'blocking', related: 'related to' };
const estimate = (v: string) => (/^\d+$/.test(v) ? minutesText(Number(v)) : v || 'none');

const TEXT: Record<string, (h: HistoryLine) => string> = {
  created: (h) => (h.from ? `created this task for ${h.to} (${h.from})` : `created this task for ${h.to}`),
  status: (h) => (h.from ? `moved it from ${h.from} to ${h.to}` : `moved it to ${h.to}`),
  accepted: () => 'accepted the task',
  assignee: (h) => (h.from ? `changed who does it to ${h.to} (was ${h.from})` : `gave it to ${h.to}`),
  priority: (h) => `changed priority from ${h.from} to ${h.to}`,
  due: (h) => `changed the due date from ${due(h.from)} to ${due(h.to)}`,
  due_approval: (h) => `due date: ${h.to}`,
  late_request: (h) => `asked for a new date${h.to ? `: ${h.to}` : ''}`,
  follower_added: (h) => `added ${h.to} as a follower`,
  follower_removed: (h) => `removed ${h.from} as a follower`,
  check_added: (h) => `added the step “${h.to}”`,
  check_removed: (h) => `removed the step “${h.to}”`,
  check_renamed: (h) => `renamed a step to “${h.to}”`,
  checked: (h) => `ticked “${h.to}”`,
  unchecked: (h) => `unticked “${h.to}”`,
  subtask_added: (h) => `added the sub-task ${h.to}`,
  check_to_subtask: (h) => `made the step “${h.from}” into the sub-task ${h.to}`,
  file_added: (h) => `added the file ${h.to}`,
  file_removed: (h) => `removed the file ${h.from || h.to}`,
  comment_assigned: (h) => `assigned a comment to ${h.to}`,
  comment_resolved: () => 'resolved a comment',
  edited: (h) => `edited the ${h.from || 'task'}`,
  comment_unassigned: () => 'took back a comment',
  archived: (h) => (h.to ? `moved it to Trash ${h.to}` : 'moved it to Trash'),
  restored: (h) => (h.to ? `restored it ${h.to}` : 'restored it'),
  start: (h) => `changed the start date from ${due(h.from)} to ${due(h.to)}`,
  estimate: (h) => `changed the time estimate from ${estimate(h.from)} to ${estimate(h.to)}`,
  repeat: (h) => (h.to === 'Never' ? `stopped it repeating (was ${h.from.toLowerCase()})` : `set it to repeat: ${h.to.toLowerCase()}`),
  tags: (h) => (h.to === 'none' ? 'removed the tags' : `set the tags to ${h.to}`),
  order: (h) => `changed the order from ${h.from} to ${h.to}`,
  project: moved('project'),
  list: moved('list'),
  project_list: moved('project list'),
  link_added: (h) => `linked it: ${LINK_WORDS[h.from] ?? h.from} ${h.to}`,
  link_removed: (h) => `removed the link: ${LINK_WORDS[h.from] ?? h.from} ${h.to}`,
};

export function historyText(h: HistoryLine): string {
  const f = TEXT[h.action];
  if (f) return f(h);
  const words = h.action.replace(/_/g, ' ');
  return h.to ? `${words}: ${h.to}` : words;
}

/** The icon for a line, by what it changed. */
export function historyIcon(action: string): string {
  if (action === 'created') return 'add-circle';
  if (action === 'status' || action === 'accepted') return 'swap-horizontal';
  if (action.startsWith('check')) return 'checkbox';
  if (action === 'due' || action === 'start' || action === 'repeat' || action.startsWith('due_') || action === 'late_request') return 'calendar';
  if (action === 'assignee' || action.startsWith('follower')) return 'people';
  if (action.startsWith('file')) return 'attach';
  if (action.startsWith('comment')) return 'chatbubble';
  return 'ellipse';
}
