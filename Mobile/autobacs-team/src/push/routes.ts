/**
 * Where a notification tap may take the app. The server sends a `path` in the
 * notification data; only these screens are allowed, so a crafted payload can
 * never deep-link somewhere unexpected. Pure — tested in tests/push.test.ts.
 *
 * Fixed screens, plus one task by id (`/tasks/<24-hex>`): "new task" and
 * "mentioned you" pushes open that task.
 */
export const PUSH_PATHS = ['/', '/history', '/leave', '/payslips', '/marks', '/approvals', '/holidays', '/documents', '/team-calendar', '/today', '/tasks'] as const;
export type PushPath = (typeof PUSH_PATHS)[number] | `/tasks/${string}`;

const TASK_PATH = /^\/tasks\/[a-f\d]{24}$/i;

export function pushTarget(data: unknown): PushPath | null {
  const path = (data as { path?: unknown } | null | undefined)?.path;
  if (typeof path !== 'string') return null;
  if ((PUSH_PATHS as readonly string[]).includes(path)) return path as PushPath;
  return TASK_PATH.test(path) ? (path as PushPath) : null;
}
