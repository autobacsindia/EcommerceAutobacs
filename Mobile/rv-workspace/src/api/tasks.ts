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
import { uploadName, uploadType } from '../lib/attachments';
import type { Frame } from './types';

export type TaskStatus = 'todo' | 'in_progress' | 'waiting' | 'done';
/** What a person may pick; `waiting` is set by the server (blocked by another task). */
export const PICKABLE_STATUSES: { value: Exclude<TaskStatus, 'waiting'>; label: string }[] = [
  { value: 'todo', label: 'To do' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'done', label: 'Done' },
];

export type Person = { id: string | null; name: string };
export type TaskFile = { url: string; name: string; mime: string; size: number; kind: string };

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
  createdBy: Person;
  project: string | null;
  /** Set when the task repeats (then it must keep a due date). Absent on older servers. */
  repeat?: { unit: string; every: number; day?: number } | null;
  checklist: { done: number; total: number };
  commentCount: number;
  bucket: 'open' | 'done' | 'archived';
  rev: number;
  can: {
    status: boolean; comment: boolean; checklist: boolean; accept: boolean; edit: boolean;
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
  state?: 'open' | 'done';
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
};
export type TaskView = 'mine' | 'created' | 'following' | 'team';

export type NewTask = {
  title: string;
  dueOn?: string | null;
  dueTime?: string | null;
  priority?: TaskRow['priority'];
  assigneeIds?: string[];
  /** People who hear about it without doing it. */
  followerIds?: string[];
  checklist?: string[];
  /** Makes a retry the same task (the server answers duplicate). */
  clientId: string;
};

export type TaskChanges = Partial<Pick<Task, 'title' | 'priority' | 'dueOn' | 'dueTime'>> & { assigneeIds?: string[] };

export type Comment = {
  id: string;
  by: Person;
  text: string;
  createdAt: string;
  deleted: boolean;
  mine: boolean;
  mentions: Person[];
  files: TaskFile[];
};

export type TaskPage = { tasks: TaskRow[]; nextCursor: string | null };
export type CommentPage = { comments: Comment[]; nextBefore: string | null };

export type JobDetails = {
  template: string;
  templateLabel: string;
  values: Record<string, string | number | null>;
  custom: { label: string; value: string }[];
  order: { id: string; number: string } | null;
};

export type Job = {
  id: string;
  code: string;
  name: string;
  description: string;
  owner: Person;
  people: Person[];
  startOn: string | null;
  dueOn: string | null;
  status: string;
  statusLabel: string;
  progress: { total: number; done: number; overdue: number; percent: number };
  details: JobDetails | null;
  archivedAt: string | null;
  slips?: { key: string; label: string; missing: string[] }[];
};
export type JobPage = { projects: Job[]; nextCursor: string | null };

export type JobUpdate = {
  id: string;
  by: string;
  at: string | null;
  deleted: boolean;
  text: string;
  files: TaskFile[];
  mine: boolean;
};
export type JobUpdatePage = { updates: JobUpdate[]; nextBefore: string | null };

export interface TasksApi {
  myTasks(cursor?: string | null, filter?: TaskFilter): Promise<TaskPage>;
  create(input: NewTask): Promise<Task>;
  update(task: Pick<Task, 'id' | 'rev'>, changes: TaskChanges): Promise<Task>;
  addStep(taskId: string, text: string): Promise<Task>;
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
  addComment(taskId: string, input: { text: string; clientId: string; photo?: Frame | null; mentions?: string[] }): Promise<Comment>;

  jobs(cursor?: string | null): Promise<JobPage>;
  job(id: string): Promise<Job>;
  jobTasks(jobId: string, cursor?: string | null): Promise<TaskPage>;
  jobUpdates(jobId: string, before?: string | null): Promise<JobUpdatePage>;
  addJobUpdate(jobId: string, input: { text: string; clientId: string; photo?: Frame | null }): Promise<JobUpdate>;
  /** Downloads the job card PDF; returns its local uri. */
  jobCardPdf(jobId: string, slipKey?: string): Promise<string>;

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
  for (const k of ['due', 'priority', 'q', 'dueFrom', 'dueTo', 'sort', ...(f.view === 'team' ? ['assignee' as const] : [])] as const) {
    const v = f[k]?.toString().trim();
    if (v) parts.push(`${k}=${enc(v)}`);
  }
  return `&${parts.join('&')}`;
}

export function createTasksApi({ http, isWeb, baseUrl, downloadPdf }: Deps): TasksApi {
  const cursorQ = (c?: string | null) => (c ? `&cursor=${enc(c)}` : '');
  return {
    myTasks: (cursor, filter = {}) => http.get<TaskPage>(`${BASE}?view=${filter.view ?? 'mine'}${filterQ(filter)}${cursorQ(cursor)}`),
    create: async (input) => (await http.post<{ task: Task }>(BASE, input)).task,
    update: async (t, changes) => (await http.patch<{ task: Task }>(`${BASE}/${enc(t.id)}`, { rev: t.rev, ...changes })).task,
    addStep: async (taskId, text) => (await http.post<{ task: Task }>(`${BASE}/${enc(taskId)}/checklist`, { text })).task,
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
    async addComment(taskId, { text, clientId, photo, mentions }) {
      const form = new FormData();
      if (text.trim()) form.append('text', text.trim());
      form.append('clientId', clientId);
      // Multipart: the server reads `mentions` as a JSON string.
      if (mentions?.length) form.append('mentions', JSON.stringify(mentions));
      await withPhoto(form, photo, isWeb);
      return (await http.upload<{ comment: Comment }>(`${BASE}/${enc(taskId)}/comments`, form)).comment;
    },

    jobs: (cursor) => http.get<JobPage>(`${BASE}/projects?state=active${cursorQ(cursor)}`),
    job: async (id) => (await http.get<{ project: Job }>(`${BASE}/projects/${enc(id)}`)).project,
    jobTasks: (jobId, cursor) => http.get<TaskPage>(`${BASE}?view=project&project=${enc(jobId)}&state=open${cursorQ(cursor)}`),
    jobUpdates: (jobId, before) =>
      http.get<JobUpdatePage>(`${BASE}/projects/${enc(jobId)}/updates${before ? `?before=${enc(before)}` : ''}`),
    async addJobUpdate(jobId, { text, clientId, photo }) {
      const form = new FormData();
      if (text.trim()) form.append('text', text.trim());
      form.append('clientId', clientId);
      await withPhoto(form, photo, isWeb);
      return (await http.upload<{ update: JobUpdate }>(`${BASE}/projects/${enc(jobId)}/updates`, form)).update;
    },
    async jobCardPdf(jobId, slipKey = 'job_card') {
      return downloadPdf(
        `${baseUrl}${BASE}/projects/${enc(jobId)}/slip/${enc(slipKey)}`,
        await http.authHeader(),
        `job-card-${jobId}.pdf`,
      );
    },
    fileSource: async (url) => ({ uri: fileUrl(baseUrl, url), headers: await http.authHeader() }),
  };
}
