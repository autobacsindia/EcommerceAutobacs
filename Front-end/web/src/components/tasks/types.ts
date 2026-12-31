/**
 * Staff tasks — the shapes the API returns (services/staffTaskService.js on the
 * backend) and the small helpers every task screen shares.
 *
 * The API decides who may do what and says so per task in `can`; the screens only
 * hide what would be refused.
 */
import { CHAT_FILES } from '@/lib/attachments';

/** Like ClickUp: to do, in progress, complete. ('waiting' was retired; the server shows old ones as in progress.) */
export type TaskStatus = 'todo' | 'in_progress' | 'done';
export type TaskPriority = 'urgent' | 'high' | 'normal' | 'low';
export type TaskBucket = 'open' | 'done' | 'archived';
export type TaskView = 'mine' | 'following' | 'created' | 'team' | 'personal' | 'project' | 'approvals';
export type TaskDue = 'late' | 'overdue' | 'today' | 'week';
/** How a list is ordered (server-side, keyset-paged). Open tasks only; done and archived keep "most recently finished first". */
export type TaskSort = 'due' | 'newest' | 'oldest' | 'updated';
/** How the list view groups the rows it has loaded. */
export type TaskGroupBy = 'status' | 'assignee' | 'priority' | 'due' | 'none';

/** What the Tasks page is showing: whose tasks, and the filters on top. */
export type TaskFilters = {
  view: TaskView;
  due?: TaskDue | '';
  priority?: TaskPriority | '';
  q?: string;
  /** The team list only: one person's tasks. */
  assignee?: string;
  /** The admin's team list only: one team ('admin' = the admin's own). */
  team?: string;
  /** The admin's "Approve dates" only: 'all' = every pending date, not just the heads' requests. */
  scope?: 'all' | '';
  /** Only tasks with this tag. */
  tag?: string;
  sort?: TaskSort;
  /** The team list only: one list of the space (its id), or 'none' for "Other tasks". */
  list?: string;
  /** The project view only: the project's id. */
  project?: string;
  /** The project view only: one of its lists (its id), or 'none' for tasks in no list. */
  projectList?: string;
};

/** The list a new task made in this view goes in: the one being shown, if any. */
export const listOf = (filters: TaskFilters) => (filters.view === 'team' && filters.list && filters.list !== 'none' ? filters.list : undefined);
/** The project a new task made in this view goes in: the one being shown, if any. */
export const projectOf = (filters: TaskFilters) => (filters.view === 'project' && filters.project ? filters.project : undefined);
/** The project list a new task made in this view goes in: the one being shown, if any. */
export const projectListOf = (filters: TaskFilters) => (filters.view === 'project' && filters.projectList && filters.projectList !== 'none' ? filters.projectList : undefined);

export type Task = {
  id: string;
  number: number;
  code: string;
  title: string;
  /** Lists carry a short summary; the task page carries the full notes. */
  summary?: string;
  description?: string;
  status: TaskStatus;
  /** What the status is called: the project's own name ("Review") when it has its own statuses. */
  statusLabel: string;
  /** Its project's own status (Project.statuses[].id), or null; `status` is that status's kind. */
  stage?: string | null;
  /** Which of its project's lists it is in (Project.lists[].id), or null. */
  projectList?: string | null;
  priority: TaskPriority;
  priorityLabel: string;
  /** IST calendar day, YYYY-MM-DD. */
  dueOn: string | null;
  /** Optional IST time on the due day, 'HH:mm' (24-hour); late from that minute. Never without dueOn. */
  dueTime?: string | null;
  /** When work should start (never after dueOn), YYYY-MM-DD. */
  startOn: string | null;
  /** Lower-case labels, at most TAGS_MAX. */
  tags: string[];
  overdue: boolean;
  dueToday: boolean;
  /** The first person doing it; `assignees` is everyone. */
  assignee: { id: string; name: string };
  /** Everyone doing it: one shared task, one status. */
  assignees: Person[];
  /** Everyone on it has left: it waits for its team to finish it or take it over (leaverTask.tsx). */
  orphaned?: boolean;
  /** People who see it and hear about it without doing it. */
  followers: Person[];
  /** The viewer follows it. */
  following: boolean;
  team: string | null;
  teamLabel: string;
  createdBy: { id: string; name: string };
  order: { id: string; code: string } | null;
  /** Set when the giver chose "own copy each": each person has their own copy. */
  group: { id: string; size: number } | null;
  /** The list it is filed in (spaces.ts), or null: the space's "Other tasks". */
  list?: string | null;
  /** The project it belongs to (Projects.tsx), or null. */
  project?: string | null;
  /** The task this is a sub-task of (its number and title; the viewer may not be allowed to open it). */
  parent?: { id: string; code: string; title: string } | null;
  /** On a parent: its sub-tasks that are not archived, and how many of them are done. */
  subtasks?: { done: number; total: number };
  /** How many checklist steps are ticked, of how many. */
  checklist: { done: number; total: number };
  /** The task page only: the steps themselves. */
  checklistItems?: ChecklistItem[];
  bucket: TaskBucket;
  completedAt: string | null;
  archivedAt: string | null;
  commentCount: number;
  lastCommentAt: string | null;
  /** The task page only: files attached to the task itself (comments carry their own). */
  files?: TaskFile[];
  createdAt: string;
  updatedAt: string;
  rev: number;
  /** `status` also allows ticking steps; `checklist` is adding, renaming and removing them. */
  /** `follow`: follow or stop following it yourself; `followers`: choose who else follows it. */
  can: {
    edit: boolean; status: boolean; reassign: boolean; archive: boolean; restore: boolean; comment: boolean; checklist: boolean; files: boolean;
    follow: boolean; followers: boolean;
    /** Add sub-tasks (never on a sub-task: one level only). */
    subtask?: boolean;
    /** Make it repeat, or stop it (whoever may edit it; never on a sub-task). */
    repeat?: boolean;
    /** Start a timer or add time on it (anyone who sees it, while it is not archived). */
    time?: boolean;
    /** Approve or refuse the due date it waits on (a head of its team or the admin — never whoever asked). */
    approveDue?: boolean;
    /** Ask for a new date (the people doing it: late, or early). */
    askNewDate?: boolean;
    /** Approve or refuse a new date someone asked for (whoever gave it, a head, the admin — never whoever asked). */
    decideNewDate?: boolean;
    /** Take on a task someone gave you, at its date. */
    accept?: boolean;
    /** May open its team's folders and lists (own team, or the admin). Another team's space is a 403. */
    lists?: boolean;
  };
  /** Set only when the due date needed a manager's approval (more than 9 days away). */
  dueApproval?: DueApproval | null;
  /** Times its deadline has passed before it was done, this one included when it is late now. */
  misses?: number;
  /** Missed twice or more: dark red, with a danger sign. */
  danger?: boolean;
  /** Late, the viewer is doing it, and no new date is asked for yet: the panel asks them why. */
  needsReason?: boolean;
  /** Given to the viewer by someone else and not answered yet: Accept, or "can't make this date". */
  needsAccept?: boolean;
  /** Everyone on it who has not accepted yet. */
  notAccepted?: Person[];
  /** The last "I need a new date", while it waits and once decided. */
  lateRequest?: LateRequest | null;
  /** The task page only: every time its deadline moved, newest first. */
  dateMoves?: DateMove[];
  /** In its maker's private Personal list: nobody else can see it. */
  personal?: boolean;
  /** How long it should take, in whole minutes; null when not planned. */
  estimateMinutes?: number | null;
  /** How often it comes back by itself; null for a one-off task. `label`: "Every month on the 1st". */
  repeat?: TaskRepeat | null;
  /** On a repeat's copy: the task it was made from. */
  repeatOf?: string | null;
  /** The next copy this one made when it was done. */
  repeatNext?: { id: string; code: string } | null;
  /** The lists only: how many unfinished tasks this one is waiting on. */
  waitingOn?: number;
  /** The lists only: all the time logged on it, everyone's, in seconds. */
  timeSeconds?: number;
  history?: { at: string; by: string; action: string; from: string; to: string }[];
  /** The task page only: the other people's copies the viewer may see. */
  siblings?: TaskSibling[];
};

export type RepeatUnit = 'day' | 'week' | 'month';
/** A repeat rule as sent: every N days / weeks / months; `day` (1-31) for months only. */
export type RepeatInput = { unit: RepeatUnit; every: number; day?: number | null };
export type TaskRepeat = RepeatInput & { label: string };
/** The most a task may wait between repeats (the server checks too). */
export const REPEAT_EVERY_MAX = 99;

const ordinal = (n: number) => {
  const rem = n % 100;
  if (rem >= 11 && rem <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
};
/** "Every month on the 1st", "Every 2 weeks" — the same words the server puts in `label`. */
export function repeatText(r: RepeatInput | null | undefined): string {
  if (!r) return 'Never';
  const base = r.every === 1 ? `Every ${r.unit}` : `Every ${r.every} ${r.unit}s`;
  return r.unit === 'month' && r.day ? `${base} on the ${ordinal(r.day)}` : base;
}

/** A row under "Sub-tasks": every sub-task is listed to whoever sees the parent; `canOpen` says which they may open. */
export type Subtask = Task & { canOpen: boolean };
export type SubtaskList = { subtasks: Subtask[]; total: number; done: number };
/** Sub-tasks under one task, at most this many. */
export const SUBTASKS_MAX = 50;
/** Sub-tasks still open on `t` (not done, not archived). */
export const openSubtasks = (t: Pick<Task, 'subtasks'>) => Math.max(0, (t.subtasks?.total ?? 0) - (t.subtasks?.done ?? 0));
/**
 * Completing a task whose sub-tasks are still open is allowed, but asked first.
 * True when it may go ahead.
 */
export function confirmComplete(t: Pick<Task, 'subtasks'>): boolean {
  const n = openSubtasks(t);
  if (!n) return true;
  return window.confirm(`${n === 1 ? '1 sub-task is' : `${n} sub-tasks are`} still open. Complete anyway?`);
}

export type ChecklistItem = { id: string; text: string; done: boolean; doneAt: string | null; doneBy: string };

export type TaskSibling = {
  id: string; code: string; assignee: { id: string; name: string }; status: TaskStatus; statusLabel: string; bucket: TaskBucket;
};

/** `summary`: how many open tasks match (the open list's first page only; counting stops at 1,000). */
export type TaskPage = { tasks: Task[]; nextCursor: string | null; summary?: { count: number; capped: boolean } };

/** A file on a task or a comment. `url` is served only to people who can see the task. */
export type TaskFile = {
  url: string; name: string; mime: string; size: number; kind: 'image' | 'video' | 'file';
  /** Task files only: who added it, and whether the viewer may remove it. */
  by?: { id: string; name: string }; at?: string; canRemove?: boolean;
};

export type TaskReaction = { emoji: string; count: number; mine: boolean; names: string[] };

/**
 * A comment. A deleted one keeps its place with no words or files. `editableUntil`
 * is set only for the viewer's own comment while they may still change it.
 */
export type TaskComment = {
  id: string; by: { id: string; name: string }; text: string; createdAt: string;
  editedAt: string | null; deleted: boolean; mine: boolean; editableUntil: string | null;
  mentions: { id: string; name: string }[]; files: TaskFile[]; reactions: TaskReaction[];
  /** Given to someone to act on; `canChange` = this viewer may resolve or remove it. */
  assignment: {
    to: Person; by: Person; at: string; resolvedAt: string | null; resolvedBy: string; canChange: boolean;
  } | null;
};
export type CommentPage = { comments: TaskComment[]; nextBefore: string | null };

/** `left`: no longer works here (sent for the people on an open task only). */
export type Person = { id: string; name: string; left?: boolean };

/** A manager's approval for a far due date. `auto`: set by a manager, so approved there and then. */
export type DueApproval = {
  status: 'pending' | 'approved' | 'rejected';
  dueOn: string;
  auto: boolean;
  /** While pending: who decides it — "Rahul (GTM head)" or "the admin". */
  waitingOn?: string | null;
  requestedBy: Person;
  requestedAt: string | null;
  decidedBy: Person | null;
  decidedAt: string | null;
  note: string;
};

/** Why a task is late — the same list as the server's (models/StaffTask.js LATE_REASONS). */
export const LATE_REASONS = [
  { value: 'waiting_on_someone', label: 'Waiting on someone else' },
  { value: 'more_work', label: 'Too much other work' },
  { value: 'needed_info', label: 'Needed more information' },
  { value: 'outside_delay', label: 'Customer, supplier or courier delay' },
  { value: 'forgot', label: 'Forgot or missed it' },
  { value: 'other', label: 'Other' },
] as const;
export type LateReason = (typeof LATE_REASONS)[number]['value'];

export type LateRequest = {
  status: 'pending' | 'approved' | 'rejected';
  /** Asked after the deadline had passed. */
  late: boolean;
  reason: LateReason;
  reasonLabel: string;
  note: string;
  /** The deadline when it was asked: 'YYYY-MM-DD' or 'YYYY-MM-DD HH:mm'. */
  fromDue: string;
  dueOn: string;
  dueTime: string | null;
  /** While pending: who decides it — "Rahul (GTM head)" or "the admin". */
  waitingOn?: string | null;
  requestedBy: Person;
  requestedAt: string | null;
  decidedBy: Person | null;
  decidedAt: string | null;
  /** The date given — the approver's own when they picked another. */
  approvedDue: string;
  decisionNote: string;
  /** "I can't make this date", asked before accepting the task. */
  atStart?: boolean;
};

export type DateMove = {
  at: string;
  fromDue: string;
  toDue: string;
  /** The old deadline had already passed: a miss. */
  late: boolean;
  how: 'request' | 'start' | 'edit';
  reason: string;
  note: string;
  by: string;
};

/** The admin's due-date rules (GET /staff/tasks/rules). */
export type TaskRules = {
  approvalAfterDays: number;
  maxDays: Record<TaskPriority, number>;
  updatedAt?: string | null;
  updatedByName?: string;
};

/** One line in the Inbox (GET /staff/tasks/inbox). */
export type InboxKind = 'assigned' | 'status' | 'comment' | 'mention' | 'subtask' | 'comment_assigned' | 'comment_resolved' | 'approval_requested' | 'approval_decided' | 'late_requested' | 'late_decided' | 'due_soon' | 'due_late' | 'due_escalated' | 'project_added';
export type InboxItem = {
  id: string;
  kind: InboxKind;
  /** The live title when it still opens; the title it had then when not. Null on a project line. */
  task: { id: string; code: string; title: string } | null;
  /** A project line ("added you to Vicky's Hilux"): the project, its live name when it still opens. */
  project?: { id: string; name: string } | null;
  by: Person | null;
  text: string;
  read: boolean;
  at: string;
  canOpen: boolean;
};
/** One line of "Assigned comments" (GET /staff/tasks/assigned-comments). */
export type AssignedComment = {
  id: string; task: { id: string; code: string; title: string }; canOpen: boolean; text: string;
  by: Person | null; assignedBy: string; at: string; resolvedAt: string | null;
};
export type AssignedCommentPage = { comments: AssignedComment[]; nextBefore: string | null };

/** GET /staff/tasks/overview. */
export type TeamOverviewData = {
  team: string;
  counts: { open: number; late: number; today: number; nextWeek: number; noDate: number; unassigned: number; doneWeek: number };
  capped: boolean;
  byStatus: { status: string; label: string; count: number }[];
  people: { id: string; name: string; open: number; late: number }[];
  morePeople: number;
  late: { id: string; code: string; title: string; dueOn: string | null; dueTime: string; completedAt: string | null }[];
  recentDone: { id: string; code: string; title: string; dueOn: string | null; dueTime: string; completedAt: string | null }[];
};
export type InboxFilter = 'all' | 'unread';
export type InboxPage = { items: InboxItem[]; nextCursor: string | null; unread: number };
/** The server stops counting here; the badge says "99+". */
export const INBOX_UNREAD_CAP = 100;
export const unreadLabel = (n: number) => (n >= INBOX_UNREAD_CAP ? '99+' : String(n));

/** Everyone on a task, for screens that may meet a task saved before `assignees` existed. */
export const peopleOf = (t: Pick<Task, 'assignee' | 'assignees'>): Person[] => (t.assignees?.length ? t.assignees : [t.assignee]);

/** The server's limits on people (services/staffTaskService.js). */
export const MAX_ASSIGNEES = 30;
export const FOLLOWERS_MAX = 50;

export type Assignee = { id: string; name: string; team: string | null; teamLabel: string; isHead: boolean; me: boolean };

/** "Amarnath · Marketing head", "Akash CT · Operations", "AutoBacs India (me) · Admin". */
export const personLabel = (p: Assignee) =>
  `${p.name}${p.me ? ' (me)' : ''}${p.teamLabel ? ` · ${p.teamLabel}${p.isHead ? ' head' : ''}` : ''}`;

/** The server's limits (services/staffTaskService.js). */
export const TAGS_MAX = 10;
export const TAG_MAX = 24;
export const BULK_MAX = 50;

/** What the server does to a tag, so the screen shows what will be saved. */
export const cleanTag = (raw: string) => raw.replace(/\s+/g, ' ').trim().replace(/^#+/, '').trim().toLowerCase().slice(0, TAG_MAX);

export const TASK_SORTS: { value: TaskSort; label: string }[] = [
  { value: 'due', label: 'Due date' },
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'updated', label: 'Recently changed' },
];

export const TASK_GROUPINGS: { value: TaskGroupBy; label: string }[] = [
  { value: 'status', label: 'Status' },
  { value: 'assignee', label: 'Person' },
  { value: 'priority', label: 'Priority' },
  { value: 'due', label: 'Due date' },
  { value: 'none', label: 'No groups' },
];

/** One bulk change, as POST /staff/tasks/bulk takes it. */
export type BulkChange = Partial<{
  status: TaskStatus; priority: TaskPriority; dueOn: string | null; assigneeId: string; archived: boolean;
  addTags: string[]; removeTags: string[];
}>;
export type BulkResult = {
  results: { id: string; ok: boolean; changed?: boolean; status?: number; error?: string }[];
  changed: number; unchanged: number; failed: number;
};

export const TASK_STATUSES: { value: TaskStatus; label: string }[] = [
  { value: 'todo', label: 'To do' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'done', label: 'Complete' },
];

export const TASK_PRIORITIES: { value: TaskPriority; label: string }[] = [
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
];

export const STATUS_BADGE: Record<TaskStatus, string> = {
  todo: 'bg-gray-100 text-gray-700',
  in_progress: 'bg-sky-100 text-sky-800',
  done: 'bg-green-100 text-green-800',
};

export const PRIORITY_BADGE: Record<TaskPriority, string> = {
  urgent: 'bg-red-600 text-white',
  high: 'bg-orange-100 text-orange-800',
  normal: 'bg-gray-100 text-gray-600',
  low: 'bg-gray-50 text-gray-500',
};

/** One id per form open: a double-click or a retried request then creates ONE task. */
export const newClientId = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

/** The API refused an edit because someone else changed the task first. */
export const isConflict = (e: unknown) => (e as { status?: number })?.status === 409;

/** Today's calendar day in India, YYYY-MM-DD — what "overdue" is measured against. */
export const todayIST = (now: Date = new Date()) =>
  new Date(now.getTime() + (5 * 60 + 30) * 60_000).toISOString().slice(0, 10);

/** A due day that has already gone by (the task would be overdue the moment it is saved). */
/**
 * Minutes left until a task due TODAY at a time (null otherwise: no time, another
 * day, already late). Display only — the server owns lateness and the alerts.
 */
export function minutesLeft(t: Pick<Task, 'dueOn' | 'dueTime'>, now: Date = new Date()): number | null {
  if (!t.dueOn || !t.dueTime || t.dueOn !== todayIST(now)) return null;
  const left = Math.floor((Date.parse(`${t.dueOn}T${t.dueTime}:00+05:30`) - now.getTime()) / 60000);
  return left > 0 ? left : null;
}
/** Under this many minutes left, the pill turns red with a countdown (the server's "only Xh left" is 3 h). */
export const SOON_MINUTES = 180;
/** "2h 10m", "45m". */
export const leftLabel = (m: number) => (m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);
export const isPastDay = (ymd: string, today: string = todayIST()) => !!ymd && ymd < today;

/** The time in India now, 'HH:mm' (24-hour). */
export const timeIST = (now: Date = new Date()) =>
  new Date(now.getTime() + (5 * 60 + 30) * 60_000).toISOString().slice(11, 16);

/** A due day (and time) already gone: an earlier day, or today at a time that has come. */
export const isPastDue = (ymd: string, hhmm?: string | null, now: Date = new Date()) =>
  !!ymd && (ymd < todayIST(now) || (ymd === todayIST(now) && !!hhmm && hhmm <= timeIST(now)));

/** "5:30 PM", "10 AM" for a 24-hour 'HH:mm'. */
export function formatDueTime(hhmm: string | null | undefined): string {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const half = h < 12 ? 'AM' : 'PM';
  const hour = h % 12 || 12;
  return m ? `${hour}:${String(m).padStart(2, '0')} ${half}` : `${hour} ${half}`;
}

/** "6 Nov" or "6 Nov, 5:30 PM". */
export const formatDue = (ymd: string | null, hhmm?: string | null) =>
  (ymd ? `${formatDueDay(ymd)}${hhmm ? `, ${formatDueTime(hhmm)}` : ''}` : '');

/** A due value as the server writes it in history and the Inbox: 'YYYY-MM-DD' or 'YYYY-MM-DD HH:mm'. */
export const formatDueKey = (key: string) => {
  const [ymd, hhmm] = key.split(' ');
  return formatDue(ymd, hhmm);
};

/** The times a due time is picked from: every 15 minutes (a time set another way is added to the list). */
export const DUE_TIMES: string[] = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);

/** "15 Jan" / "15 Jan 2027" for a YYYY-MM-DD due day (no timezone shift: it is a day, not an instant). */
export function formatDueDay(ymd: string | null): string {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const thisYear = new Date().getUTCFullYear() === y;
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
}

/**
 * The staff safety cap on long text (server: config/staffTextLimits.js). Not a
 * limit anyone meets in normal use — the box only shows a counter past 80%.
 */
export const LONG_TEXT_MAX = 20000;

/** Files on one comment, and on one task over its life (the server checks both). */
export const COMMENT_FILES_MAX = 10;
export const TASK_FILES_MAX = 30;
/**
 * What a task, comment or project-update file may be — the same as team chat:
 * photos, videos (MP4, MOV, WebM), PDFs and common documents. On a phone the
 * picker offers the camera and the gallery. The server checks the bytes too.
 */
export const TASK_FILE_ACCEPT = CHAT_FILES;

/** Your running timer, as the server read it (`seconds` at the moment it answered). */
export type RunningTimer = {
  id: string; task: { id: string; code: string; title: string }; startedAt: string; seconds: number; limitSeconds: number;
};

/** One stretch of time on a task: from a timer, or added by hand. */
export type TimeEntry = {
  id: string; by: { id: string; name: string }; source: 'timer' | 'manual'; day: string;
  startedAt: string; endedAt: string | null; seconds: number; running: boolean; autoStopped: boolean; edited: boolean; note: string;
  can: { edit: boolean; delete: boolean };
  /** Only on an entry that was just stopped: the task it was on. */
  task?: { id: string; code: string };
};

/** `GET /staff/tasks/time/current`. `autoStopped` is a timer left past the limit, stopped by this very read. */
export type TimerState = { timer: RunningTimer | null; autoStopped: TimeEntry | null };

/** One page of `GET /staff/tasks/:id/time`; the totals cover every entry, not just this page. */
export type TaskTimePage = {
  entries: TimeEntry[]; nextCursor: string | null;
  total: { seconds: number; people: { id: string; name: string; seconds: number }[] };
  can: { track: boolean };
};

/** What can be added by hand at once, and how far back (the server checks both). */
export const TIME_MAX_MINUTES = 24 * 60;
export const TIME_PAST_DAYS = 90;
export const TIME_NOTE_MAX = 200;

/** "45s", "12m", "1h 05m", "10h" — a length of time, rounded down to the minute past one minute. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
}

/** "0:42:10" — the running timer's clock. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/**
 * What someone typed as a length of time, in whole minutes — or null when it
 * cannot be read. "90" and "90m" are minutes; "1h 30m", "1:30", "1.5h" and
 * "2h" read as you would expect.
 */
export function parseDuration(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d+)\s*(?:m|min|mins)?$/))) return Number(m[1]);
  if ((m = s.match(/^(\d+):([0-5]\d)$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)$/))) return Math.round(Number(m[1]) * 60);
  if ((m = s.match(/^(\d+)\s*(?:h|hr|hrs)\s*(\d+)\s*(?:m|min|mins)?$/))) return Number(m[1]) * 60 + Number(m[2]);
  return null;
}

/** Why a length typed by hand would be refused, or '' when it is fine. */
export function durationProblem(minutes: number | null): string {
  if (minutes === null) return 'Type a length like 45, 1h 30m or 1:30.';
  if (minutes < 1 || minutes > TIME_MAX_MINUTES) return 'Enter between 1 minute and 24 hours.';
  return '';
}

export type TaskLinkKind = 'waiting_on' | 'blocking' | 'related';
export type TaskLinkOption = { id: string; code: string; title: string; status: TaskStatus; statusLabel: string; bucket: string };
export type TaskLinkRow = { linkId: string; task: TaskLinkOption; canRemove: boolean };
/** `GET /staff/tasks/:id/links`. `hidden`: links to tasks this person can't open (a count, never a name). */
export type TaskLinks = { waitingOn: TaskLinkRow[]; blocking: TaskLinkRow[]; related: TaskLinkRow[]; hidden: number; hiddenWaiting: number; canAdd: boolean };

export const ESTIMATE_MAX_MINUTES = 60000;
/** Why a typed estimate would be refused, or '' when it is fine. */
export function estimateProblem(minutes: number | null): string {
  if (minutes === null) return 'Type a length like 45, 2h or 1h 30m.';
  if (minutes < 1 || minutes > ESTIMATE_MAX_MINUTES) return 'Enter between 1 minute and 1000 hours.';
  return '';
}

/** "1h 30m" — a whole number of minutes as it is typed back into the box. */
export const minutesText = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
};

/** How a project stands: from its tasks and deadline, or the owner's word. */
export type ProjectStatus = 'on_track' | 'at_risk' | 'late' | 'done';

/** A project (services/staffProjectService.js): tasks from any team, one owner, dates and progress. */
export type Project = {
  id: string;
  /** "PRJ-0007" — what people type on a payment to link it. null only before the backfill. */
  code: string | null;
  name: string;
  description: string;
  colour: string;
  owner: { id: string; name: string };
  /** Everyone in it, the owner first. */
  people: { id: string; name: string; team: string | null }[];
  teams: { value: string; label: string }[];
  startOn: string | null;
  dueOn: string | null;
  /** Lists inside the project ("Ads", "Website"), in order. */
  lists: ProjectList[];
  /** Its own statuses in board order; empty = To do / In progress / Done. */
  statuses: ProjectStage[];
  status: ProjectStatus;
  statusLabel: string;
  /** Set when the owner chose the status by hand; null lets the tasks decide. */
  statusOverride: ProjectStatus | null;
  /** Open and done tasks (never archived or personal ones); overdue = open, due before today. */
  progress: { total: number; done: number; overdue: number; percent: number };
  archivedAt: string | null;
  createdBy: { id: string; name: string };
  rev: number;
  /** The job's details on its form (Back-end config/projectTemplates.js); null until filled in. */
  details?: ProjectDetails | null;
  /** One project's "Create slip" menu (only on GET of one project): stored templates, then the summary. */
  slips?: ProjectSlip[];
  can: { edit: boolean; archive: boolean; restore: boolean; editDetails?: boolean; fillFromOrder?: boolean; /** Add, rename, recolour, reorder board columns (every member). */ columns?: boolean };
};

export type ProjectFieldType = 'text' | 'textarea' | 'phone' | 'date' | 'number' | 'money' | 'email';
export type SlipFieldType = ProjectFieldType | 'items';
export type SlipField = { key: string; label: string; type: SlipFieldType; max?: number; upper?: boolean; placeholder?: string; notBefore?: string };
export type SlipItem = { name: string; qty: number | string; rate: number | string };
export type ProjectSlip = {
  key: string;
  label: string;
  /** What will print blank (labels). */
  missing: string[];
  /** The slip's own boxes, asked when it is made; empty = one click. */
  fields: SlipField[];
  /** What was filled in last time, kept on the project. */
  values: Record<string, string | number | SlipItem[]>;
};
export type ProjectField = {
  key: string; label: string; type: ProjectFieldType; group: string;
  max?: number; upper?: boolean; placeholder?: string;
  /** Saving the form without it is refused by the server (e.g. the sales job's email). */
  required?: boolean;
};
export type ProjectTemplate = {
  key: string; label: string; hint: string;
  groups: Record<string, string>;
  fields: ProjectField[];
};
export type ProjectTemplates = {
  templates: ProjectTemplate[];
  limits: { customFields: number; customLabel: number; customValue: number };
};
export type ProjectDetails = {
  template: string;
  templateLabel: string;
  values: Record<string, string | number>;
  custom: { label: string; value: string }[];
  order: { id: string; number: string } | null;
  /** Quoted − advance, worked out by the server. null when nothing was quoted. */
  balance: number | null;
  updatedAt: string | null;
  updatedByName: string;
};
/** One of your own tasks in the morning reminder. */
export type ReminderItem = {
  id: string; code: string; title: string; dueOn: string | null; daysLate: number;
  project: { id: string; name: string; colour: string };
};
/** Someone with late project work: in an owner's project, or (the admin) anywhere. */
export type LatePerson = { id: string; name: string; late: number; daysLate: number; lastUpdate: string | null };
/** GET /staff/tasks/projects/reminder — the morning "please update your work" pop-up. */
export type ProjectReminder = {
  day: string;
  /** Monday: undated work is listed too. */
  weekly: boolean;
  mine: {
    overdue: ReminderItem[]; today: ReminderItem[]; soon: ReminderItem[]; noDate: ReminderItem[];
    counts: { overdue: number; today: number; soon: number; noDate: number; later: number };
  };
  /** Projects you are in (not owner) whose deadline is near or passed. */
  deadlines: { id: string; name: string; colour: string; dueOn: string; daysLate: number; open: number }[];
  /** Projects you own. */
  projects: {
    id: string; name: string; colour: string; dueOn: string | null;
    projectLate: boolean; projectDueToday: boolean;
    open: number; late: number; dueToday: number;
    lateTasks: { id: string; title: string; dueOn: string | null }[];
    dueTodayTasks: { id: string; title: string; dueOn: string | null }[];
    notUpdated: LatePerson[];
  }[];
  /** The admin: everyone with late project work. */
  team: LatePerson[];
  totals: { open: number; late: number; dueToday: number };
};
export type ProjectList = { id: string; name: string };
/** One of a project's own statuses; `type` is what it counts as everywhere else. */
export type ProjectStage = { id: string; name: string; colour: string; type: TaskStatus };
/** The kinds a project status can be, as the owner picks them. */
export const STAGE_TYPES: { value: TaskStatus; label: string }[] = [
  { value: 'todo', label: 'Not started' },
  { value: 'in_progress', label: 'Active' },
  { value: 'done', label: 'Done' },
];
/** The project status a task shows in: its own, else the first of its kind (the server's rule). */
export const stageOf = (stages: ProjectStage[], t: Pick<Task, 'stage' | 'status'>): ProjectStage | undefined =>
  stages.find((s) => s.id === t.stage)
  ?? stages.find((s) => s.type === t.status)
  ?? (t.status === 'in_progress' ? stages.find((s) => s.type === 'todo') : undefined);
/** One update on a project (services/staffProjectUpdateService.js): words, photos and videos. */
export type ProjectUpdate = {
  id: string; by: string; byId: string; mine: boolean; at: string | null; deleted: boolean;
  /** `fileName` is the stored name an edit names in `keep`. */
  text: string; files: (TaskFile & { fileName?: string })[]; canDelete: boolean;
  /** Edits so far (an edit sends the rev it started from), and whether it shows "edited". */
  rev?: number; edited?: boolean; editedAt?: string | null; editedBy?: string; canEdit?: boolean;
};
export type ProjectUpdatePage = { updates: ProjectUpdate[]; nextCursor?: string | null; nextBefore: string | null };
/** The update list's toolbar (GET …/updates query). */
export type ProjectUpdateFilters = {
  q: string; author: string; media: boolean; from: string; to: string; sort: 'newest' | 'oldest';
};
export const NO_UPDATE_FILTERS: ProjectUpdateFilters = { q: '', author: '', media: false, from: '', to: '', sort: 'newest' };
export type ProjectUpdateAuthor = { id: string; name: string; count: number; me: boolean };
export type ProjectUpdateVersion = { at: string; by: string; text: string; files: string[] };
/** Files on one project update — the same as a task comment. */
export const PROJECT_UPDATE_FILES_MAX = COMMENT_FILES_MAX;

export type ProjectPage = { projects: Project[]; nextCursor: string | null; canCreate: boolean; canPickOwner?: boolean };
export type ProjectPick = { id: string; code?: string | null; name: string; colour: string };

/** "Waiting for Rahul (GTM head)" — who a pending date request waits on (the server decides it). */
export const waitingForText = (waitingOn?: string | null) => `Waiting for ${waitingOn || 'a manager'} to approve.`;

// ── My month (GET /staff/tasks/month) ──────────────────────────────────────

export type MonthGroup = 'all' | 'completed' | 'overdue' | 'pending';
export type MonthSort = 'due' | 'completed' | 'priority' | 'title' | 'number';
export type MonthWho = 'me' | 'byMe';
export type MonthTiming = '' | 'late' | 'onTime';
/** Where a task of the month sits: its flags for that month. */
export type MonthFlags = { late: boolean; completed: boolean; overdue: boolean; pending: boolean };
export type MonthTask = Task & { month: MonthFlags };
export type MonthCounts = { all: number; completed: number; overdue: number; pending: number; finishedLate: number };
export type MonthPlaces = {
  lists: { id: string; name: string; folder: { id: string; name: string } | null }[];
  projects: { id: string; name: string }[];
  hasNone: boolean;
};
export type MonthPage = {
  month: string;
  tasks: MonthTask[];
  nextCursor: string | null;
  sort: MonthSort;
  /** First page only. */
  counts?: MonthCounts;
  places?: MonthPlaces;
};

/** 'YYYY-MM' moved by `by` months. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
/** "November 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
/** The earliest month the server accepts (tasks began in 2025). */
export const FIRST_MONTH = '2025-01';
