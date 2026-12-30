/**
 * The rest of RV web's task tools, on the same endpoints (/staff/tasks,
 * routes/staffTasks.js): links between tasks, time, the month, changes to many
 * tasks at once, a team's folders and lists, and projects. The server decides
 * every right and every number; the app shows its answer.
 */
import type { Http } from './http';
import { withQuery } from './query';
import type { FieldType, Job, JobStatus, SlipItem, StageType, TaskRow, TaskStatus } from './tasks';

export type LinkKind = 'waiting_on' | 'blocking' | 'related';
export type LinkOption = { id: string; code: string; title: string; status: TaskStatus; statusLabel: string; bucket: string };
export type LinkRow = { linkId: string; task: LinkOption; canRemove: boolean };
/** `hidden`: links to tasks you may not open (a count, never a name). */
export type TaskLinks = { waitingOn: LinkRow[]; blocking: LinkRow[]; related: LinkRow[]; hidden: number; hiddenWaiting: number; canAdd: boolean };

export type Timer = { id: string; task: { id: string; code: string; title: string }; startedAt: string; seconds: number; limitSeconds: number };
export type TimeEntry = {
  id: string; by: { id: string; name: string }; source: 'timer' | 'manual'; day: string; startedAt: string; endedAt: string | null;
  seconds: number; running: boolean; autoStopped: boolean; edited: boolean; note: string; can: { edit: boolean; delete: boolean };
  task?: { id: string; code: string };
};
export type TimePage = {
  entries: TimeEntry[]; nextCursor: string | null;
  total: { seconds: number; people: { id: string; name: string; seconds: number }[] };
  can: { track: boolean };
};
export type TimeInput = { minutes: number; on: string; note: string };

export type MonthGroup = 'all' | 'completed' | 'overdue' | 'pending';
export type MonthFilter = {
  month: string; group?: MonthGroup; who?: 'me' | 'byMe'; priority?: string; timing?: string; place?: string; sort?: string;
};
export type MonthTask = TaskRow & { month: { late: boolean; completed: boolean; overdue: boolean; pending: boolean } };
export type MonthPage = {
  month: string; tasks: MonthTask[]; nextCursor: string | null;
  counts?: { all: number; completed: number; overdue: number; pending: number; finishedLate: number };
  places?: { lists: { id: string; name: string; folder: { id: string; name: string } | null }[]; projects: { id: string; name: string }[]; hasNone: boolean };
};

export type BulkChange = Partial<{
  status: StageType; priority: TaskRow['priority']; dueOn: string | null; assigneeId: string; archived: boolean; addTags: string[]; removeTags: string[];
}>;
export type BulkResult = {
  results: { id: string; ok: boolean; changed?: boolean; status?: number; error?: string }[];
  changed: number; unchanged: number; failed: number;
};

export type SpaceItem = { id: string; kind: 'folder' | 'list'; name: string; colour: string; folderId: string | null; rev: number; open: number };
export type Space = {
  team: string; teamLabel: string; canManage: boolean;
  folders: (SpaceItem & { lists: SpaceItem[] })[]; lists: SpaceItem[]; other: number; colours: string[];
};

export type ProjectPick = { id: string; code?: string | null; name: string; colour: string };
export type OrderPick = { id: string; code: string; customer: string };
export type JobTemplate = { id: string; name: string };
export type ProjectInput = {
  name: string; description: string; colour: string; startOn: string | null; dueOn: string | null;
  /** Left out when you may not change the owner. */
  ownerId?: string; memberIds: string[];
  lists?: { id?: string; name: string }[];
  statuses?: { id?: string; name: string; colour: string; type: StageType }[];
};
export type FromTemplate = { name: string; tasks: number; failed: { title: string }[]; movedEarlier: number };
export type FormField = { key: string; label: string; type: FieldType; group: string; max?: number; upper?: boolean; placeholder?: string; required?: boolean };
export type FormTemplate = { key: string; label: string; hint: string; groups: Record<string, string>; fields: FormField[] };
export type FormTemplates = { templates: FormTemplate[]; limits: { customFields: number; customLabel: number; customValue: number } };
export type DetailsInput = { template: string; values: Record<string, string>; custom: { label: string; value: string }[]; orderId?: string | null };

type ReminderItem = { id: string; code: string; title: string; dueOn: string | null; daysLate: number; project: { id: string; name: string } };
export type LatePerson = { id: string; name: string; late: number; daysLate: number; lastUpdate: string | null };
export type ProjectReminder = {
  day: string; weekly: boolean;
  mine: { overdue: ReminderItem[]; today: ReminderItem[]; soon: ReminderItem[]; noDate: ReminderItem[]; counts: { overdue: number; today: number; soon: number; noDate: number; later: number } };
  deadlines: { id: string; name: string; dueOn: string; daysLate: number; open: number }[];
  projects: { id: string; name: string; open: number; late: number; dueToday: number; projectLate: boolean; projectDueToday: boolean; lateTasks: { id: string; title: string }[]; dueTodayTasks: { id: string; title: string }[]; notUpdated: LatePerson[] }[];
  team: LatePerson[];
};

/** A payment linked to a task or project. `canOpen`: whether you may open the payment itself. */
export type LinkedPayment = {
  id: string; number: string; status: string; categoryLabel: string; purpose: string; amount: number; currency: string; foreignAmount: number | null;
  payee: string; createdAt: string; canOpen: boolean; requestedBy?: string; claim?: string;
};
/** `totals` come with the first page only. */
export type LinkedMoneyPage = {
  totals?: { paid: { count: number; amount: number }; waiting: { count: number; amount: number }; closed: { count: number } };
  payments: { items: LinkedPayment[]; nextCursor: string | null };
};

export interface TaskToolsApi {
  linkedMoney(kind: 'task' | 'project', id: string, cursor?: string | null): Promise<LinkedMoneyPage>;

  links(taskId: string): Promise<TaskLinks>;
  linkOptions(taskId: string, q: string): Promise<LinkOption[]>;
  addLink(taskId: string, kind: LinkKind, otherId: string): Promise<void>;
  removeLink(taskId: string, linkId: string): Promise<void>;

  timer(): Promise<{ timer: Timer | null; autoStopped: TimeEntry | null }>;
  startTimer(taskId: string): Promise<void>;
  stopTimer(): Promise<void>;
  time(taskId: string, cursor?: string | null): Promise<TimePage>;
  addTime(taskId: string, input: TimeInput, clientId: string): Promise<void>;
  editTime(taskId: string, entryId: string, input: TimeInput): Promise<void>;
  deleteTime(taskId: string, entryId: string): Promise<void>;

  month(filter: MonthFilter, cursor?: string | null): Promise<MonthPage>;
  bulk(items: { id: string; rev: number }[], changes: BulkChange): Promise<BulkResult>;

  space(team: string): Promise<Space>;
  addSpaceItem(input: { team: string; kind: 'folder' | 'list'; name: string; colour: string; folderId: string | null }): Promise<SpaceItem>;
  editSpaceItem(item: Pick<SpaceItem, 'id' | 'rev'>, changes: { name?: string; colour?: string; folderId?: string | null }): Promise<SpaceItem>;
  deleteSpaceItem(id: string): Promise<{ tasksMoved: number }>;

  projectPick(): Promise<ProjectPick[]>;
  findOrders(q: string): Promise<OrderPick[]>;
  jobTemplates(): Promise<JobTemplate[]>;
  createProject(input: ProjectInput & { templateId?: string }, clientId: string): Promise<{ project: Job; fromTemplate?: FromTemplate }>;
  updateProject(p: Pick<Job, 'id' | 'rev'>, changes: Partial<ProjectInput> & { statusOverride?: JobStatus | 'auto'; archived?: boolean }): Promise<Job>;
  formTemplates(): Promise<FormTemplates>;
  detailsFromOrder(projectId: string, q: string): Promise<{ order: { id: string; number: string }; values: Record<string, string> }>;
  saveDetails(p: Pick<Job, 'id' | 'rev'>, input: DetailsInput): Promise<Job>;
  saveSlip(p: Pick<Job, 'id' | 'rev'>, key: string, values: Record<string, string | SlipItem[]>): Promise<Job>;

  reminder(): Promise<ProjectReminder | null>;
  dismissReminder(day: string): Promise<void>;
}

const enc = encodeURIComponent;
const BASE = '/staff/tasks';

export function createTaskToolsApi(http: Http): TaskToolsApi {
  const task = (id: string) => `${BASE}/${enc(id)}`;
  const project = (id: string) => `${BASE}/projects/${enc(id)}`;
  return {
    linkedMoney: (kind, id, cursor) => http.get<LinkedMoneyPage>(withQuery(`${kind === 'task' ? task(id) : project(id)}/payments`, { cursor })),
    links: (id) => http.get<TaskLinks>(`${task(id)}/links`),
    linkOptions: async (id, q) => (await http.get<{ tasks: LinkOption[] }>(withQuery(`${task(id)}/links/options`, { q }))).tasks,
    addLink: async (id, kind, taskId) => { await http.post(`${task(id)}/links`, { kind, taskId }); },
    removeLink: async (id, linkId) => { await http.del(`${task(id)}/links/${enc(linkId)}`); },

    timer: () => http.get(`${BASE}/time/current`),
    startTimer: async (id) => { await http.post(`${task(id)}/time/start`); },
    stopTimer: async () => { await http.post(`${BASE}/time/stop`); },
    time: (id, cursor) => http.get<TimePage>(withQuery(`${task(id)}/time`, { cursor })),
    addTime: async (id, input, clientId) => { await http.post(`${task(id)}/time`, { ...input, clientId }); },
    editTime: async (id, entryId, input) => { await http.patch(`${task(id)}/time/${enc(entryId)}`, input); },
    deleteTime: async (id, entryId) => { await http.del(`${task(id)}/time/${enc(entryId)}`); },

    month: (f, cursor) => http.get<MonthPage>(withQuery(`${BASE}/month`, { ...f, cursor })),
    bulk: (items, changes) => http.post<BulkResult>(`${BASE}/bulk`, { items, changes }),

    space: async (team) => (await http.get<{ space: Space }>(withQuery(`${BASE}/space`, { team }))).space,
    addSpaceItem: async (input) => (await http.post<{ item: SpaceItem }>(`${BASE}/space/items`, input)).item,
    editSpaceItem: async (item, changes) => (await http.patch<{ item: SpaceItem }>(`${BASE}/space/items/${enc(item.id)}`, { rev: item.rev, ...changes })).item,
    deleteSpaceItem: (id) => http.del<{ tasksMoved: number }>(`${BASE}/space/items/${enc(id)}`),

    projectPick: async () => (await http.get<{ projects: ProjectPick[] }>(`${BASE}/projects/pick`)).projects,
    findOrders: async (q) => (await http.get<{ orders: OrderPick[] }>(withQuery('/chat/orders/recent', { q: q.trim() }))).orders,
    jobTemplates: async () => (await http.get<{ templates: JobTemplate[] }>(`${BASE}/projects/job-templates`)).templates,
    createProject: (input, clientId) => http.post(`${BASE}/projects`, { ...input, clientId }),
    updateProject: async (p, changes) => (await http.patch<{ project: Job }>(project(p.id), { rev: p.rev, ...changes })).project,
    formTemplates: () => http.get<FormTemplates>(`${BASE}/projects/templates`),
    detailsFromOrder: (id, q) => http.get(withQuery(`${project(id)}/details/from-order`, { q: q.trim() })),
    saveDetails: async (p, input) => (await http.put<{ project: Job }>(`${project(p.id)}/details`, { rev: p.rev, ...input })).project,
    saveSlip: async (p, key, values) => (await http.put<{ project: Job }>(`${project(p.id)}/slips/${enc(key)}`, { rev: p.rev, values })).project,

    reminder: async () => (await http.get<{ reminder: ProjectReminder | null }>(`${BASE}/projects/reminder`)).reminder,
    dismissReminder: async (day) => { await http.post(`${BASE}/projects/reminder/dismiss`, { day }); },
  };
}
