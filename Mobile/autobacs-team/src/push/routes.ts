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
export const PUSH_PATHS = ['/', '/history', '/leave', '/payslips', '/marks', '/approvals', '/holidays', '/documents', '/team-calendar', '/today', '/announcements', '/calendar'] as const;
/** Home, showing the "this task is in RV Workspace" note. */
export type MovedTaskPath = `/?moved=tasks` | `/?moved=tasks&task=${string}`;
/** The attendance alarm screen (src/alarms). Built only from checked parts. */
export type AlarmPath = `/alarm?kind=${string}` | `/alarm?kind=${string}&cid=${string}`;
/** One HR notice (`/announcements/<24-hex>`), from an announcement push. */
export type AnnouncementPath = `/announcements/${string}`;
/** One company event (`/calendar/<24-hex>`), from a calendar notice or reminder. */
export type CalendarPath = `/calendar/${string}`;
/** One exact record: my day, a team member's day, a request, a payslip. */
export type RecordPath = `/day/${string}` | `/staff-day/${string}/${string}` | `/request/leave/${string}` | `/request/on_duty/${string}` | `/request/early_leave/${string}` | `/payslip/${string}`;
export type PushPath = (typeof PUSH_PATHS)[number] | MovedTaskPath | AlarmPath | AnnouncementPath | CalendarPath | RecordPath;

const ALARM_KINDS = ['clock_in', 'clock_out', 'left_area', 'break_over'];
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * A local attendance alarm's screen, from its notification data
 * ({ alarm: 'true', kind, cid? }). Anything else → null.
 */
export function alarmTarget(data: unknown): AlarmPath | null {
  const d = data as { alarm?: unknown; kind?: unknown; cid?: unknown; test?: unknown } | null | undefined;
  if (d?.alarm !== 'true' || d.test === 'true' || typeof d.kind !== 'string' || !ALARM_KINDS.includes(d.kind)) return null;
  return typeof d.cid === 'string' && CLIENT_ID.test(d.cid) ? `/alarm?kind=${d.kind}&cid=${d.cid}` : `/alarm?kind=${d.kind}`;
}

const TASK_ID = /^[a-f\d]{24}$/i;
const TASK_PATH = /^\/tasks\/([a-f\d]{24})$/i;
const CALENDAR_PATH = /^\/calendar\/([a-f\d]{24})$/i;
const ANNOUNCEMENT_PATH = /^\/announcements\/([a-f\d]{24})$/i;

const HEX = '[a-f\\d]{24}';
const RECORD_PATH = new RegExp(`^/(?:day/\\d{4}-\\d{2}-\\d{2}|staff-day/${HEX}/\\d{4}-\\d{2}-\\d{2}|request/(?:leave|on_duty|early_leave)/${HEX}|payslip/${HEX})$`, 'i');

/** `openPath` (the exact record, newer servers) when this version knows it, else `path` (its list). */
export function pushTarget(data: unknown): PushPath | null {
  const alarm = alarmTarget(data);
  if (alarm) return alarm;
  const d = data as { path?: unknown; openPath?: unknown } | null | undefined;
  if (typeof d?.openPath === 'string' && RECORD_PATH.test(d.openPath)) return d.openPath as RecordPath;
  const path = d?.path;
  if (typeof path !== 'string') return null;
  if ((PUSH_PATHS as readonly string[]).includes(path)) return path as PushPath;
  const notice = ANNOUNCEMENT_PATH.exec(path);
  if (notice) return `/announcements/${notice[1]}`;
  const event = CALENDAR_PATH.exec(path);
  if (event) return `/calendar/${event[1]}`;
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
