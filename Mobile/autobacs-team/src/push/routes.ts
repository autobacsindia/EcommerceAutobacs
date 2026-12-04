/**
 * Where a notification tap may take the app. The server sends a `path` in the
 * notification data; only these screens are allowed, so a crafted payload can
 * never deep-link somewhere unexpected. Pure — tested in tests/push.test.ts.
 *
 * Tasks and job cards moved to the RV Workspace app (2026-12-02). The server
 * still sends "new task" / "mentioned you" pushes here (`/tasks`,
 * `/tasks/<24-hex>`) because RV Workspace cannot receive pushes yet. Those taps
 * land on Home with a note and an "Open in RV Workspace" button — never on a
 * missing screen.
 */
export const PUSH_PATHS = ['/', '/history', '/leave', '/payslips', '/marks', '/approvals', '/holidays', '/documents', '/team-calendar', '/today'] as const;
/** Home, showing the "this task is in RV Workspace" note. */
export type MovedTaskPath = `/?moved=tasks` | `/?moved=tasks&task=${string}`;
export type PushPath = (typeof PUSH_PATHS)[number] | MovedTaskPath;

const TASK_ID = /^[a-f\d]{24}$/i;
const TASK_PATH = /^\/tasks\/([a-f\d]{24})$/i;

export function pushTarget(data: unknown): PushPath | null {
  const path = (data as { path?: unknown } | null | undefined)?.path;
  if (typeof path !== 'string') return null;
  if ((PUSH_PATHS as readonly string[]).includes(path)) return path as PushPath;
  if (path === '/tasks') return '/?moved=tasks';
  const m = TASK_PATH.exec(path);
  return m ? `/?moved=tasks&task=${m[1]}` : null;
}

/** RV Workspace link for a moved task (its scheme is `rvworkspace`). A bad id opens its task list. */
export function workspaceTaskUrl(taskId?: string | null): string {
  return taskId && TASK_ID.test(taskId) ? `rvworkspace://tasks/${taskId}` : 'rvworkspace://tasks';
}

/** The server's notification id from a push payload (to mark it read), or null. */
export function pushNotificationId(data: unknown): string | null {
  const id = (data as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' && TASK_ID.test(id) ? id : null;
}
