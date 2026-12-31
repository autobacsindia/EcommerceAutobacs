/**
 * Tasks and jobs in the app. NOT a second task system: these are the staff
 * panel's own endpoints (/staff/tasks, routes/staffTasks.js), called with the
 * app's Bearer login. The server decides who may see or change what — the same
 * rules as the panel — and the app only shows what it answers.
 *
 * Jobs are the panel's projects: a fitting/service job is a project with the
 * "Sales job" Details (customer, vehicle, work to do), its tasks are the work,
 * its updates carry the before/after photos, and its printable Job card is the
 * project's `job_card` slip.
 */
import type { TaskRules } from '../lib/taskDueRules';
import type { Http } from './http';
import { withQuery } from './query';
import { uploadName, uploadType } from '../lib/attachments';
import { storedName, uploadTimeout } from '../lib/taskFiles';
import type { Frame } from './types';

export type TaskStatus = 'todo' | 'in_progress' | 'waiting' | 'done';
/** What a person may pick; `waiting` is set by the server (blocked by another task). */
export const PICKABLE_STATUSES: { value: Exclude<TaskStatus, 'waiting'>; label: string }[] = [
  { value: 'todo', label: 'To do' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'done', label: 'Done' },
];

/** `left`: no longer works here (sent for the people on an open task; absent on older servers). */
export type Person = { id: string | null; name: string; left?: boolean };
export type TaskFile = { url: string; name: string; mime: string; size: number; kind: string; /** Task files only: the server says whether you may remove it. */ canRemove?: boolean };

type DateAsk = { status: 'pending' | 'approved' | 'rejected'; dueOn: string; waitingOn?: string | null; requestedBy: Person; decidedBy: Person | null };
export type DueApproval = DateAsk & { note: string };
export type LateRequest = DateAsk & {
  late: boolean; atStart?: boolean; reasonLabel: string; note: string; dueTime: string | null;
  approvedDue?: string | null; decisionNote?: string;
};

export type TaskRow = {
  id: string;
  code: string;
  title: string;
  summary?: string;
  status: TaskStatus;
  statusLabel: string;
  priority: 'urgent' | 'high' | 'normal' | 'low';
  priorityLabel: string;
  dueOn: string | null;
  dueTime: string | null;
  overdue: boolean;
  dueToday: boolean;
  danger: boolean;
  needsAccept: boolean;
  assignees: Person[];
  /** Everyone on it has left: its team may finish it, take it over or pass it on. */
  orphaned?: boolean;
  createdBy: Person;
  project: string | null;
  /** Which list of its project, and which list of its team's space. */
  projectList?: string | null;
  list?: string | null;
  /** The project's own status (its id), when the project has its own. */
  stage?: string | null;
  team?: string | null;
  teamLabel?: string;
  startOn?: string | null;
  tags?: string[];
  estimateMinutes?: number | null;
  order?: { id: string; code: string } | null;
  parent?: { id: string; code: string; title: string } | null;
  subtasks?: { total: number; done: number };
  /** In its maker's private list: nobody else sees it. */
  personal?: boolean;
  /** Late, yours, and no new date asked for yet. */
  needsReason?: boolean;
  /** Lists only: unfinished tasks it waits on. */
  waitingOn?: number;
  timeSeconds?: number;
  archivedAt?: string | null;
  /** Set when the task repeats (then it must keep a due date). Absent on older servers. */
  repeat?: { unit: string; every: number; day?: number | null; label?: string } | null;
  checklist: { done: number; total: number };
  commentCount: number;
  bucket: 'open' | 'done' | 'archived';
  rev: number;
  can: {
    status: boolean; comment: boolean; checklist: boolean; accept: boolean; edit: boolean;
    /** May change who does it (absent on older servers: whoever may edit it). */
    reassign?: boolean;
    /** May follow / unfollow it themselves (absent on older servers). */
    follow?: boolean;
    /** May choose who else follows it: whoever gave it, the team head, the admin. */
    followers?: boolean;
    /** Doing it: may ask for a new date. */
    askNewDate?: boolean;
    /** Gave it, heads the team, or admin: answers a new-date request. Never whoever asked. */
    decideNewDate?: boolean;
    /** Answers a due date that needs a manager's yes. */
    approveDue?: boolean;
    /** Move to Trash / bring back. */
    archive?: boolean;
    restore?: boolean;
    files?: boolean;
    /** Add sub-tasks (never on a sub-task). */
    subtask?: boolean;
    repeat?: boolean;
    time?: boolean;
    /** May open its team's folders and lists. */
    lists?: boolean;
  };
  misses?: number;
  dueApproval?: DueApproval | null;
  lateRequest?: LateRequest | null;
  /** People kept in the loop: they hear about its updates and comments without doing it. */
  followers?: Person[];
};

export type ChecklistItem = { id: string; text: string; done: boolean; doneAt: string | null; doneBy: string };

export type HistoryLine = { at: string; by: string; action: string; from: string; to: string };

export type Task = TaskRow & {
  description: string;
  files: (TaskFile & { by: string; at: string | null })[];
  checklistItems: ChecklistItem[];
  /** Newest first (the server reverses it). Absent on older servers. */
  history?: HistoryLine[];
};

/** Someone the caller may give a task to or @mention (GET /staff/tasks/assignees). */
export type Assignee = { id: string; name: string; team: string; teamLabel: string };

export type SubtaskRow = TaskRow & { canOpen: boolean };
export type SubtaskList = { subtasks: SubtaskRow[]; total: number; done: number };

/** Filters the panel's list takes (routes/staffTasks.js validateTaskList). */
export type TaskFilter = {
  state?: 'open' | 'done' | 'archived';
  due?: 'overdue' | 'today' | 'week';
  priority?: TaskRow['priority'];
  q?: string;
  /** Calendar days 'YYYY-MM-DD' (the server checks the span). */
  dueFrom?: string;
  dueTo?: string;
  /** Whose tasks. Mine unless said otherwise; `team` = my team's (an admin: every team's). */
  view?: TaskView;
  /** One person, in the team view only. */
  assignee?: string;
  sort?: 'newest' | 'oldest' | 'updated';
  tag?: string;
  /** The admin only: one team's tasks. */
  team?: string;
  /** The team view only: one list of the space (its id), or 'none'. */
  list?: string;
  /** The admin's "Dates to approve" only: every pending date, not just the ones for the admin. */
  scope?: 'all';
};
/** `personal` = your private list; `approvals` = dates waiting for your yes. */
export type TaskView = 'mine' | 'created' | 'following' | 'team' | 'personal' | 'approvals';
export type Repeat = { unit: 'day' | 'week' | 'month'; every: number; day?: number | null };
/** What a task may carry besides its title, dates and people. */
export type TaskExtras = {
  description?: string;
  startOn?: string | null;
  tags?: string[];
  estimateMinutes?: number | null;
  orderId?: string | null;
  listId?: string | null;
  projectId?: string | null;
  projectListId?: string | null;
  stageId?: string | null;
};

export type NewTask = TaskExtras & {
  title: string;
  dueOn?: string | null;
  dueTime?: string | null;
  priority?: TaskRow['priority'];
  assigneeIds?: string[];
  /** People who hear about it without doing it. */
  followerIds?: string[];
  checklist?: string[];
  status?: 'todo' | 'in_progress';
  /** Several people: one task together (true), or a copy each (false). */
  shared?: boolean;
  /** Your private list; it goes to nobody. */
  personal?: boolean;
  repeat?: Repeat;
  /** Makes it a sub-task of this one. */
  parentId?: string;
  /** Makes a retry the same task (the server answers duplicate). */
  clientId: string;
};

export type TaskChanges = Partial<Pick<Task, 'title' | 'priority' | 'dueOn' | 'dueTime'>> & TaskExtras & {
  assigneeIds?: string[]; status?: Exclude<TaskStatus, 'waiting'>; archived?: boolean; repeat?: Repeat | 'never';
};

export type Comment = {
  id: string;
  by: Person;
  text: string;
  createdAt: string;
  deleted: boolean;
  mine: boolean;
  mentions: Person[];
  files: TaskFile[];
  editedAt?: string | null;
  /** Yours to edit or delete until then (the server's window). */
  editableUntil?: string | null;
  reactions?: { emoji: string; count: number; mine: boolean; names: string[] }[];
  /** Given to someone to act on. */
  assignment?: { to: Person; by: Person; at: string; resolvedAt: string | null; resolvedBy: string; canChange: boolean } | null;
};
/** Someone who may be @mentioned here. `onTask: false` = a mention makes them a follower. */
export type Mentionable = { id: string; name: string; onTask?: boolean };
export type AssignedComment = {
  id: string; task: { id: string; code: string; title: string }; canOpen: boolean; text: string;
  by: Person | null; assignedBy: string; at: string; resolvedAt: string | null;
};
export type AssignedCommentPage = { comments: AssignedComment[]; nextBefore: string | null };

export type TaskPage = { tasks: TaskRow[]; nextCursor: string | null; summary?: { count: number; capped: boolean } };
export type CommentPage = { comments: Comment[]; nextBefore: string | null };

export type JobDetails = {
  template: string;
  templateLabel: string;
  values: Record<string, string | number | null>;
  custom: { label: string; value: string }[];
  order: { id: string; number: string } | null;
  /** Quoted less advance, worked out by the server; null when nothing was quoted. */
  balance?: number | null;
  updatedByName?: string;
};

export type JobStatus = 'on_track' | 'at_risk' | 'late' | 'done';
export type StageType = 'todo' | 'in_progress' | 'done';
/** One of a project's own statuses; `type` is what it counts as everywhere else. */
export type Stage = { id: string; name: string; colour: string; type: StageType };
export type SlipItem = { name: string; qty: number | string; rate: number | string };
export type SlipField = { key: string; label: string; type: FieldType | 'items'; max?: number; upper?: boolean; placeholder?: string };
export type FieldType = 'text' | 'textarea' | 'phone' | 'date' | 'number' | 'money' | 'email';
export type Slip = {
  key: string; label: string;
  /** What will print blank. */
  missing: string[];
  /** The slip's own boxes, asked before it is made; none = it opens at once. */
  fields?: SlipField[];
  /** Last time's answers, kept on the project. */
  values?: Record<string, string | number | SlipItem[]>;
};

export type Job = {
  id: string;
  code: string;
  name: string;
  description: string;
  colour?: string;
  owner: Person;
  people: Person[];
  teams?: { value: string; label: string }[];
  startOn: string | null;
  dueOn: string | null;
  lists?: { id: string; name: string }[];
  /** Its own statuses in order; none = To do / In progress / Done. */
  statuses?: Stage[];
  status: string;
  statusLabel: string;
  /** Set when the owner chose the status by hand; null = the tasks decide. */
  statusOverride?: JobStatus | null;
  progress: { total: number; done: number; overdue: number; percent: number };
  details: JobDetails | null;
  archivedAt: string | null;
  rev?: number;
  slips?: Slip[];
  can?: { edit: boolean; archive: boolean; restore: boolean; editDetails?: boolean; fillFromOrder?: boolean };
};
export type JobPage = { projects: Job[]; nextCursor: string | null; canCreate?: boolean; canPickOwner?: boolean };

export type JobUpdate = {
  id: string;
  by: string;
  at: string | null;
  deleted: boolean;
  text: string;
  files: TaskFile[];
  mine: boolean;
  rev?: number;
  edited?: boolean;
  editedAt?: string | null;
  editedBy?: string;
  canEdit?: boolean;
  canDelete?: boolean;
};
/** One earlier version of an update, as it was before an edit. */
export type JobUpdateVersion = { at: string; by: string; text: string; files: string[] };
export type JobUpdateFilter = { author?: string; q?: string; media?: boolean };
export type JobUpdatePage = { updates: JobUpdate[]; nextBefore: string | null };

export interface TasksApi {
  myTasks(cursor?: string | null, filter?: TaskFilter): Promise<TaskPage>;
  create(input: NewTask): Promise<Task>;
  update(task: Pick<Task, 'id' | 'rev'>, changes: TaskChanges): Promise<Task>;
  addStep(taskId: string, text: string, clientId: string): Promise<Task>;
  renameStep(taskId: string, itemId: string, text: string): Promise<Task>;
  removeStep(taskId: string, itemId: string): Promise<Task>;
  /** The step becomes a sub-task and leaves the checklist. */
  stepToSubtask(taskId: string, itemId: string, clientId: string): Promise<Task>;
  addFiles(taskId: string, files: Frame[]): Promise<Task>;
  removeFile(taskId: string, url: string): Promise<Task>;
  subtasks(taskId: string): Promise<SubtaskList>;
  people(): Promise<Assignee[]>;
  /** The due-date limits per priority (GET /staff/tasks/rules). */
  rules(): Promise<TaskRules>;
  task(id: string): Promise<Task>;
  setStatus(task: Pick<Task, 'id' | 'rev'>, status: Exclude<TaskStatus, 'waiting'>): Promise<Task>;
  accept(task: Pick<Task, 'id' | 'rev'>): Promise<Task>;
  /** Nothing moves until whoever gave it approves. */
  askNewDate(task: Pick<Task, 'id' | 'rev'>, ask: { reason: string; note: string; dueOn: string; dueTime: string | null }): Promise<Task>;
  /** With a date: approves that one instead. */
  decideNewDate(task: Pick<Task, 'id' | 'rev'>, d: { decision: 'approve' | 'reject'; note?: string; dueOn?: string; dueTime?: string | null }): Promise<Task>;
  decideDue(task: Pick<Task, 'id' | 'rev'>, d: { decision: 'approve' | 'reject'; note?: string }): Promise<Task>;
  /** Add / remove followers (person ids). null = you unfollowed a task you can no longer see. */
  setFollowers(taskId: string, change: { add?: string[]; remove?: string[] }): Promise<Task | null>;
  tickStep(taskId: string, itemId: string, done: boolean): Promise<Task>;
  comments(taskId: string, before?: string | null): Promise<CommentPage>;
  /** `clientId` makes a retry the same comment (the server answers duplicate). */
  addComment(taskId: string, input: { text: string; clientId: string; files?: Frame[]; mentions?: string[] }): Promise<Comment>;
  editComment(taskId: string, commentId: string, text: string): Promise<Comment>;
  deleteComment(taskId: string, commentId: string): Promise<Comment>;
  react(taskId: string, commentId: string, emoji: string, on: boolean): Promise<Comment>;
  /** Give a comment to someone to act on; null takes it back. */
  assignComment(taskId: string, commentId: string, userId: string | null): Promise<Comment>;
  resolveComment(taskId: string, commentId: string, resolved: boolean): Promise<Comment>;
  mentionable(taskId: string): Promise<{ people: Mentionable[]; me?: Person }>;
  /** Comments given to me. */
  assignedComments(state: 'open' | 'resolved', before?: string | null): Promise<AssignedCommentPage>;

  jobs(cursor?: string | null, state?: 'active' | 'archived'): Promise<JobPage>;
  job(id: string): Promise<Job>;
  jobTasks(jobId: string, cursor?: string | null, filter?: { state?: 'open' | 'done'; projectList?: string }): Promise<TaskPage>;
  jobUpdates(jobId: string, before?: string | null, filter?: JobUpdateFilter): Promise<JobUpdatePage>;
  jobUpdateAuthors(jobId: string): Promise<Person[]>;
  addJobUpdate(jobId: string, input: { text: string; clientId: string; files?: Frame[] }): Promise<JobUpdate>;
  /** `keep` = the stored names of the files that stay; the others are removed for good. */
  editJobUpdate(jobId: string, update: Pick<JobUpdate, 'id' | 'rev'>, input: { text: string; keep: string[] }): Promise<JobUpdate>;
  deleteJobUpdate(jobId: string, updateId: string): Promise<void>;
  jobUpdateHistory(jobId: string, updateId: string): Promise<JobUpdateVersion[]>;
  /** Downloads the job card PDF; returns its local uri. */
  jobCardPdf(jobId: string, slipKey?: string): Promise<string>;

  /** Downloads a task / update file to the phone; returns its local uri. */
  downloadFile(url: string, fileName: string): Promise<string>;
  /** Absolute URL + headers for a task/job file (images need the Bearer header). */
  fileSource(url: string): Promise<{ uri: string; headers: Record<string, string> }>;
}

const enc = encodeURIComponent;
const BASE = '/staff/tasks';

/** `/api/v1/staff/…` file paths are on the API host; `baseUrl` already ends in /api/v1. */
export function fileUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const origin = baseUrl.replace(/\/api\/v\d+\/?$/, '');
  return `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
}

type Deps = {
  http: Http;
  isWeb: boolean;
  baseUrl: string;
  downloadPdf: (url: string, headers: Record<string, string>, fileName: string) => Promise<string>;
};

/**
 * Append one taken photo or chosen file as a file part. `field` is the server's
 * multer field ('files' for tasks, 'photo' for parcels, 'bill' for payments).
 * The name and type come from the file itself (a PDF stays a PDF).
 */
export async function withPhoto(
  form: FormData,
  photo: Frame | null | undefined,
  isWeb: boolean,
  field = 'files',
  index = 0,
  readFile: ReadFile = readFileBytes,
): Promise<void> {
  if (!photo) return;
  const name = uploadName(photo, index);
  const type = uploadType(photo);
  if (isWeb) {
    const blob = await (await fetch(photo.uri)).blob();
    form.append(field, blob.type === type ? blob : blob.slice(0, blob.size, type), name);
  } else {
    form.append(field, filePart(photo.uri, name, type, readFile));
  }
}

/** Reads a file on the phone's disk into memory. Injectable so tests need no device. */
export type ReadFile = (uri: string) => Promise<Uint8Array>;

/**
 * One file as a multipart part, for the phone.
 *
 * Expo's `fetch` (the global one since SDK 52) does NOT accept React Native's
 * old `{ uri, name, type }` part: it throws before anything is sent, and the
 * app showed that as "No internet". It accepts a part that carries its own
 * bytes, so that is what this builds. The bytes are read only when the request
 * is sent. Same fix as the RV Team app (PR #931).
 */
export function filePart(uri: string, name: string, type: string, readFile: ReadFile): Blob {
  return { name, type, bytes: () => readFile(uri) } as unknown as Blob;
}

/** The phone's reader (expo-file-system), loaded lazily so web and tests never need it. */
export async function readFileBytes(uri: string): Promise<Uint8Array> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { File } = require('expo-file-system') as typeof import('expo-file-system');
  const file = new File(uri);
  if (!file.exists) throw new Error('The file to send is no longer on this phone. Please try again.');
  return file.bytes();
}

/** `&state=open&due=today&q=…` — only the filters that are set; open tasks by default. */
export function filterQ(f: TaskFilter): string {
  const parts: string[] = [`state=${f.state ?? 'open'}`];
  for (const k of ['due', 'priority', 'q', 'dueFrom', 'dueTo', 'sort', 'tag', ...(f.view === 'team' ? ['assignee', 'team', 'list'] as const : []), ...(f.view === 'approvals' ? ['scope'] as const : [])] as const) {
    const v = f[k]?.toString().trim();
    if (v) parts.push(`${k}=${enc(v)}`);
  }
  return `&${parts.join('&')}`;
}

export function createTasksApi({ http, isWeb, baseUrl, downloadPdf }: Deps): TasksApi {
  const cursorQ = (c?: string | null) => (c ? `&cursor=${enc(c)}` : '');
  const step = (taskId: string, itemId: string) => `${BASE}/${enc(taskId)}/checklist/${enc(itemId)}`;
  const comment = (taskId: string, cid: string) => `${BASE}/${enc(taskId)}/comments/${enc(cid)}`;
  const updates = (jobId: string) => `${BASE}/projects/${enc(jobId)}/updates`;
  const withFiles = async (form: FormData, files: Frame[]) => {
    for (let i = 0; i < files.length; i += 1) await withPhoto(form, files[i], isWeb, 'files', i);
  };
  return {
    myTasks: (cursor, filter = {}) => http.get<TaskPage>(`${BASE}?view=${filter.view ?? 'mine'}${filterQ(filter)}${cursorQ(cursor)}`),
    create: async (input) => (await http.post<{ task: Task }>(BASE, input)).task,
    update: async (t, changes) => (await http.patch<{ task: Task }>(`${BASE}/${enc(t.id)}`, { rev: t.rev, ...changes })).task,
    addStep: async (taskId, text, clientId) => (await http.post<{ task: Task }>(`${BASE}/${enc(taskId)}/checklist`, { text, clientId })).task,
    renameStep: async (taskId, itemId, text) => (await http.patch<{ task: Task }>(step(taskId, itemId), { text })).task,
    removeStep: async (taskId, itemId) => (await http.del<{ task: Task }>(step(taskId, itemId))).task,
    stepToSubtask: async (taskId, itemId, clientId) => (await http.post<{ task: Task }>(`${step(taskId, itemId)}/subtask`, { clientId })).task,
    async addFiles(taskId, files) {
      const form = new FormData();
      await withFiles(form, files);
      return (await http.upload<{ task: Task }>(`${BASE}/${enc(taskId)}/files`, form, 'POST', uploadTimeout(files))).task;
    },
    removeFile: async (taskId, url) => (await http.del<{ task: Task }>(`${BASE}/${enc(taskId)}/files/${enc(storedName(url))}`)).task,
    subtasks: (taskId) => http.get<SubtaskList>(`${BASE}/${enc(taskId)}/subtasks`),
    people: async () => (await http.get<{ people: Assignee[] }>(`${BASE}/assignees`)).people,
    rules: async () => (await http.get<{ rules: TaskRules }>(`${BASE}/rules`)).rules,
    task: async (id) => (await http.get<{ task: Task }>(`${BASE}/${enc(id)}`)).task,
    setStatus: async (t, status) => (await http.patch<{ task: Task }>(`${BASE}/${enc(t.id)}`, { rev: t.rev, status })).task,
    accept: async (t) => (await http.post<{ task: Task }>(`${BASE}/${enc(t.id)}/accept`, { rev: t.rev })).task,
    askNewDate: async (t, { dueTime, ...ask }) => (await http.post<{ task: Task }>(`${BASE}/${enc(t.id)}/new-date`, { rev: t.rev, ...ask, ...(dueTime ? { dueTime } : {}) })).task,
    decideNewDate: async (t, { dueTime, ...d }) => (await http.post<{ task: Task }>(`${BASE}/${enc(t.id)}/new-date/decision`, { rev: t.rev, ...d, ...(dueTime ? { dueTime } : {}) })).task,
    decideDue: async (t, d) => (await http.post<{ task: Task }>(`${BASE}/${enc(t.id)}/due-approval`, { rev: t.rev, ...d })).task,
    setFollowers: async (taskId, change) => (await http.patch<{ task: Task | null }>(`${BASE}/${enc(taskId)}/followers`, change)).task,
    tickStep: async (taskId, itemId, done) =>
      (await http.patch<{ task: Task }>(`${BASE}/${enc(taskId)}/checklist/${enc(itemId)}`, { done })).task,
    comments: (taskId, before) =>
      http.get<CommentPage>(`${BASE}/${enc(taskId)}/comments${before ? `?before=${enc(before)}` : ''}`),
    async addComment(taskId, { text, clientId, files = [], mentions }) {
      const form = new FormData();
      if (text.trim()) form.append('text', text.trim());
      form.append('clientId', clientId);
      // Multipart: the server reads `mentions` as a JSON string.
      if (mentions?.length) form.append('mentions', JSON.stringify(mentions));
      await withFiles(form, files);
      return (await http.upload<{ comment: Comment }>(`${BASE}/${enc(taskId)}/comments`, form, 'POST', uploadTimeout(files))).comment;
    },
    editComment: async (taskId, cid, text) => (await http.patch<{ comment: Comment }>(comment(taskId, cid), { text })).comment,
    deleteComment: async (taskId, cid) => (await http.del<{ comment: Comment }>(comment(taskId, cid))).comment,
    react: async (taskId, cid, emoji, on) => (await http.put<{ comment: Comment }>(`${comment(taskId, cid)}/reactions`, { emoji, on })).comment,
    assignComment: async (taskId, cid, userId) => (await http.put<{ comment: Comment }>(`${comment(taskId, cid)}/assignee`, { userId })).comment,
    resolveComment: async (taskId, cid, resolved) => (await http.put<{ comment: Comment }>(`${comment(taskId, cid)}/resolved`, { resolved })).comment,
    mentionable: (taskId) => http.get<{ people: Mentionable[]; me?: Person }>(`${BASE}/${enc(taskId)}/mentionable`),
    assignedComments: (state, before) => http.get<AssignedCommentPage>(withQuery(`${BASE}/assigned-comments`, { state, before })),

    jobs: (cursor, state = 'active') => http.get<JobPage>(`${BASE}/projects?state=${state}${cursorQ(cursor)}`),
    job: async (id) => (await http.get<{ project: Job }>(`${BASE}/projects/${enc(id)}`)).project,
    jobTasks: (jobId, cursor, f = {}) => http.get<TaskPage>(withQuery(BASE, { view: 'project', project: jobId, state: f.state ?? 'open', projectList: f.projectList, cursor })),
    jobUpdates: (jobId, before, f = {}) =>
      http.get<JobUpdatePage>(withQuery(updates(jobId), { before, author: f.author, q: f.q?.trim(), media: f.media ? '1' : undefined })),
    jobUpdateAuthors: async (jobId) => (await http.get<{ authors: Person[] }>(`${updates(jobId)}/authors`)).authors,
    async addJobUpdate(jobId, { text, clientId, files = [] }) {
      const form = new FormData();
      if (text.trim()) form.append('text', text.trim());
      form.append('clientId', clientId);
      await withFiles(form, files);
      return (await http.upload<{ update: JobUpdate }>(updates(jobId), form, 'POST', uploadTimeout(files))).update;
    },
    editJobUpdate: async (jobId, u, input) =>
      (await http.patch<{ update: JobUpdate }>(`${updates(jobId)}/${enc(u.id)}`, { rev: u.rev ?? 0, ...input })).update,
    deleteJobUpdate: async (jobId, uid) => { await http.del(`${updates(jobId)}/${enc(uid)}`); },
    jobUpdateHistory: async (jobId, uid) => (await http.get<{ history: JobUpdateVersion[] }>(`${updates(jobId)}/${enc(uid)}/history`)).history,
    async jobCardPdf(jobId, slipKey = 'job_card') {
      return downloadPdf(
        `${baseUrl}${BASE}/projects/${enc(jobId)}/slip/${enc(slipKey)}`,
        await http.authHeader(),
        `${slipKey.replace(/[^\w-]+/g, '-').replace(/_/g, '-')}-${jobId}.pdf`,
      );
    },
    downloadFile: async (url, fileName) => downloadPdf(fileUrl(baseUrl, url), await http.authHeader(), fileName),
    fileSource: async (url) => ({ uri: fileUrl(baseUrl, url), headers: await http.authHeader() }),
  };
}
