/**
 * The due-date rules, checked on the phone before saving — the same rules as the
 * website (Front-end/web/src/components/tasks/dueRules.tsx, DuePrompt.tsx) and
 * the server (staffTaskService.js dueRequired, taskRules). The server still
 * decides; this only stops offering choices it will refuse.
 */
import { addDays, formatDay } from './dates';

export type DuePriority = 'urgent' | 'high' | 'normal' | 'low';
/** GET /staff/tasks/rules: how far ahead each priority may be due, and when a date needs a head's OK. */
export type TaskRules = { approvalAfterDays: number; maxDays: Record<DuePriority, number> };
export const DEFAULT_TASK_RULES: TaskRules = { approvalAfterDays: 9, maxDays: { urgent: 0, high: 1, normal: 30, low: 60 } };

const LABEL: Record<DuePriority, string> = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' };
const limitText = (max: number) => (max === 0 ? 'due today' : max === 1 ? 'due today or tomorrow' : `due within ${max} days`);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * Must this task keep a due date? Outside a project only To Do may wait for one
 * (a retired 'waiting' reads as in progress), and a repeating task always needs one.
 */
export function dueRequired(t: { status: string; project?: string | null; repeat?: unknown }): boolean {
  if (t.repeat) return true;
  return !t.project && t.status !== 'todo';
}

/** What the rules say about `dueOn` at `priority`: `tooLate` (the server will refuse, with why) and the latest allowed day. */
export function dueCheck(dueOn: string | null | undefined, priority: DuePriority, today: string, rules: TaskRules = DEFAULT_TASK_RULES) {
  const max = rules.maxDays[priority] ?? DEFAULT_TASK_RULES.maxDays[priority];
  const latest = addDays(today, max);
  if (!dueOn || daysBetween(today, dueOn) <= max) {
    return { tooLate: null as string | null, needsApproval: !!dueOn && daysBetween(today, dueOn) > rules.approvalAfterDays, latest };
  }
  return {
    tooLate: `${LABEL[priority]} tasks must be ${limitText(max)} (by ${formatDay(latest)}). Pick an earlier date or a lower priority.`,
    needsApproval: false,
    latest,
  };
}
