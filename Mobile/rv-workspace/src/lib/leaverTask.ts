/**
 * A task whose people have all left (RV web: components/tasks/leaverTask.tsx).
 * The server says so (`orphaned`) and says who may finish it or pass it on (`can`).
 */
import type { TaskRow } from '../api/tasks';

/** May change who does it. Older servers don't send `reassign`: there it was whoever may edit it. */
export const mayReassign = (t: Pick<TaskRow, 'can' | 'personal'>): boolean => !t.personal && (t.can.reassign ?? t.can.edit);

export function leaverNote(t: Pick<TaskRow, 'can' | 'personal' | 'orphaned' | 'bucket' | 'assignees' | 'teamLabel'>) {
  if (!t.orphaned || t.bucket !== 'open') return null;
  const canDone = t.can.status;
  const canGive = mayReassign(t);
  const names = t.assignees.map((a) => a.name).filter(Boolean).join(' and ') || 'Whoever had this';
  return {
    title: `${names} ${t.assignees.length > 1 ? 'have' : 'has'} left`,
    text: canDone || canGive
      ? 'If the work is finished, mark it done. If not, take it over or give it to someone.'
      : `It waits for the ${t.teamLabel || 'right'} team or the admin.`,
    canDone,
    canGive,
  };
}
