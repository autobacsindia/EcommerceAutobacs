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
import type { Http } from './http';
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
  checklist: { done: number; total: number };
  commentCount: number;
  bucket: 'open' | 'done' | 'archived';
  rev: number;
  can: { status: boolean; comment: boolean; checklist: boolean; accept: boolean; edit: boolean };
};

export type ChecklistItem = { id: string; text: string; done: boolean; doneAt: string | null; doneBy: string };

export type Task = TaskRow & {
  description: string;
  files: (TaskFile & { by: string; at: string | null })[];
  checklistItems: ChecklistItem[];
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
  myTasks(cursor?: string | null): Promise<TaskPage>;
  task(id: string): Promise<Task>;
  setStatus(task: Pick<Task, 'id' | 'rev'>, status: Exclude<TaskStatus, 'waiting'>): Promise<Task>;
  accept(task: Pick<Task, 'id' | 'rev'>): Promise<Task>;
  tickStep(taskId: string, itemId: string, done: boolean): Promise<Task>;
  comments(taskId: string, before?: string | null): Promise<CommentPage>;
  /** `clientId` makes a retry the same comment (the server answers duplicate). */
  addComment(taskId: string, input: { text: string; clientId: string; photo?: Frame | null }): Promise<Comment>;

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

export async function withPhoto(form: FormData, photo: Frame | null | undefined, isWeb: boolean): Promise<void> {
  if (!photo) return;
  const name = `photo-${Date.now()}.jpg`;
  if (isWeb) {
    form.append('files', await (await fetch(photo.uri)).blob(), name);
  } else {
    form.append('files', { uri: photo.uri, name, type: photo.mimeType || 'image/jpeg' } as unknown as Blob);
  }
}

export function createTasksApi({ http, isWeb, baseUrl, downloadPdf }: Deps): TasksApi {
  const cursorQ = (c?: string | null) => (c ? `&cursor=${enc(c)}` : '');
  return {
    myTasks: (cursor) => http.get<TaskPage>(`${BASE}?view=mine&state=open${cursorQ(cursor)}`),
    task: async (id) => (await http.get<{ task: Task }>(`${BASE}/${enc(id)}`)).task,
    setStatus: async (t, status) => (await http.patch<{ task: Task }>(`${BASE}/${enc(t.id)}`, { rev: t.rev, status })).task,
    accept: async (t) => (await http.post<{ task: Task }>(`${BASE}/${enc(t.id)}/accept`, { rev: t.rev })).task,
    tickStep: async (taskId, itemId, done) =>
      (await http.patch<{ task: Task }>(`${BASE}/${enc(taskId)}/checklist/${enc(itemId)}`, { done })).task,
    comments: (taskId, before) =>
      http.get<CommentPage>(`${BASE}/${enc(taskId)}/comments${before ? `?before=${enc(before)}` : ''}`),
    async addComment(taskId, { text, clientId, photo }) {
      const form = new FormData();
      if (text.trim()) form.append('text', text.trim());
      form.append('clientId', clientId);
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
