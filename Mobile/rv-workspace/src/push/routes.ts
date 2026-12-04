/**
 * Where a tapped notification (or a notification-centre line) opens. The server
 * sends an app path ("/tasks/<id>"); this checks it against the screens that
 * exist and what this person may open, so a stale or odd path never lands on
 * a blank "not found" screen. Pure — tested in tests/push.test.ts.
 */
import type { Access } from '../lib/roles';

const ID = '[A-Za-z0-9_-]{1,40}';
const TASK = new RegExp(`^/tasks/(${ID})$`);
const JOB = new RegExp(`^/jobs/(${ID})$`);
const ORDER = new RegExp(`^/orders/(${ID})$`);

/** The notification centre: always there, and every line is listed in it. */
export const FALLBACK = '/inbox';

type RouteAccess = Pick<Access, 'tasks' | 'orderLists' | 'delays' | 'hotSoup'>;

export function routeFor(path: unknown, access: RouteAccess): string {
  if (typeof path !== 'string') return FALLBACK;
  const p = path.trim();
  if (TASK.test(p) || JOB.test(p)) return access.tasks ? p : FALLBACK;
  if (ORDER.test(p)) {
    if (access.orderLists.length > 0) return p;
    return access.delays ? '/delays' : FALLBACK;
  }
  if (p === '/delays') return access.delays ? p : FALLBACK;
  if (p === '/hot-soup') return access.hotSoup ? p : FALLBACK;
  if (p === '/tasks') return access.tasks ? p : FALLBACK;
  return FALLBACK;
}
