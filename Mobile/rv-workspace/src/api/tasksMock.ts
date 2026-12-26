/**
 * Demo tasks and one demo job for previews (EXPO_PUBLIC_WS_MOCK=1). Sample
 * data only, in memory; nothing is sent anywhere.
 */
import { ApiError } from './http';
import { DEFAULT_TASK_RULES } from '../lib/taskDueRules';
import type { Assignee, Comment, Job, JobUpdate, Task, TaskFilter, TaskRow, TasksApi } from './tasks';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ist = (days = 0) => new Date(Date.now() + 5.5 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
const me = { id: 'u-me', name: 'Demo Staff' };
const head = { id: 'u-head', name: 'Priya (head)' };

function row(n: number, title: string, dueOn: string | null, extra: Partial<Task> = {}): Task {
  return {
    id: `t${n}`, code: `T-${n}`, title, summary: '', status: 'todo', statusLabel: 'To do', priority: 'normal', priorityLabel: 'Normal',
    dueOn, dueTime: null, overdue: !!dueOn && dueOn < ist(), dueToday: dueOn === ist(), danger: false, needsAccept: false,
    assignees: [me], createdBy: head, project: null, checklist: { done: 0, total: 0 }, commentCount: 0, bucket: 'open', rev: 1,
    can: { status: true, comment: true, checklist: true, accept: false, edit: false, follow: true, followers: false },
    followers: [],
    description: '', files: [], checklistItems: [],
    history: [{ at: new Date(Date.now() - 86_400_000).toISOString(), by: head.name, action: 'created', from: '', to: me.name }],
    ...extra,
  };
}

const PEOPLE: Assignee[] = [
  { id: 'u-me', name: 'Demo Staff', team: 'sales', teamLabel: 'GTM' },
  { id: 'u-head', name: 'Priya (head)', team: 'sales', teamLabel: 'GTM' },
  { id: 'u-ravi', name: 'Ravi', team: 'operations', teamLabel: 'Operations' },
  { id: 'u-asha', name: 'Asha', team: 'accounts', teamLabel: 'Accounts' },
];

/** The list's filters, applied to demo rows the way the server would. */
function matches(t: Task, f: TaskFilter, today: string): boolean {
  if ((f.state ?? 'open') === 'open' ? t.bucket !== 'open' : t.bucket !== 'done') return false;
  if (f.priority && t.priority !== f.priority) return false;
  if (f.q && !`${t.code} ${t.title}`.toLowerCase().includes(f.q.trim().toLowerCase())) return false;
  if (f.due === 'overdue' && !t.overdue) return false;
  if (f.due === 'today' && t.dueOn !== today) return false;
  if (f.due === 'week' && (!t.dueOn || t.dueOn > ist(7))) return false;
  if (f.dueFrom && (!t.dueOn || t.dueOn < f.dueFrom)) return false;
  if (f.dueTo && (!t.dueOn || t.dueOn > f.dueTo)) return false;
  return true;
}

export function createMockTasksApi(): TasksApi {
  const tasks: Task[] = [
    row(101, 'Call customer about delivery time', ist(-1), { misses: 1, can: { status: true, comment: true, checklist: true, accept: false, edit: false, follow: true, askNewDate: true } }),
    row(102, 'Fit seat covers — KL 07 AB 1234', ist(), {
      project: 'p1',
      checklist: { done: 1, total: 3 },
      checklistItems: [
        { id: 'c1', text: 'Remove old covers', done: true, doneAt: null, doneBy: 'Demo Staff' },
        { id: 'c2', text: 'Fit new covers', done: false, doneAt: null, doneBy: '' },
        { id: 'c3', text: 'Clean the cabin', done: false, doneAt: null, doneBy: '' },
      ],
    }),
    row(103, 'Count stock in garage 2', ist(2), { needsAccept: true, can: { status: true, comment: true, checklist: true, accept: true, edit: false, askNewDate: true } }),
    row(104, 'Tidy the fitting bay', null, { priority: 'low', priorityLabel: 'Low' }),
    row(105, 'Send GST invoice to Arjun Menon', ist(), { priority: 'urgent', priorityLabel: 'Urgent', status: 'in_progress', statusLabel: 'In progress', commentCount: 2, can: { status: true, comment: true, checklist: true, accept: false, edit: true, follow: true, followers: true }, followers: [head] }),
    row(106, 'Book courier pickup for AB-24112', ist(1), { priority: 'high', priorityLabel: 'High', createdBy: me,
      lateRequest: { status: 'pending', late: false, reasonLabel: 'Too much other work', note: 'Two pickups already today', dueOn: ist(2), dueTime: '17:00', requestedBy: { id: 'u-ravi', name: 'Ravi' }, decidedBy: null },
      can: { decideNewDate: true, status: true, comment: true, checklist: true, accept: false, edit: true, follow: true, followers: true } }),
    row(107, 'Update Hilux roof rack photos', ist(4), { status: 'waiting', statusLabel: 'Waiting' }),
    row(108, 'Call back Fatima about seat colour', ist(), { status: 'done', statusLabel: 'Done', bucket: 'done' }),
    row(109, 'Check Razorpay link for AB-24109', ist(), { status: 'done', statusLabel: 'Done', bucket: 'done' }),
  ];
  const comments: Record<string, Comment[]> = {
    t102: [
      { id: 'c1', by: { id: 'u-ravi', name: 'Ravi' }, text: 'Old covers removed, starting the fit now.', createdAt: new Date(Date.now() - 26 * 3600_000).toISOString(), deleted: false, mine: false, mentions: [], files: [] },
      { id: 'c2', by: head, text: '@Demo Staff can you send the after photo?', createdAt: new Date(Date.now() - 4 * 60_000).toISOString(), deleted: false, mine: false, mentions: [me], files: [] },
    ],
  };
  const updates: JobUpdate[] = [];
  const job: Job = {
    id: 'p1', code: 'PRJ-0001', name: 'Seat covers — Hilux', description: '', owner: head, people: [head, me],
    startOn: ist(), dueOn: ist(1), status: 'on_track', statusLabel: 'On track',
    progress: { total: 1, done: 0, overdue: 0, percent: 0 }, archivedAt: null,
    details: {
      template: 'sales', templateLabel: 'Sales job', order: null, custom: [],
      values: { customerName: 'Sample Customer', vehicleModel: 'Toyota Hilux 2024', vehicleReg: 'KL 07 AB 1234', workToDo: 'Fit leather seat covers', vehicleReceivedOn: ist() },
    },
    slips: [{ key: 'job_card', label: 'Job card', missing: [] }],
  };
  const find = (id: string) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new ApiError('Task not found.', 404);
    return t;
  };
  const open = (): TaskRow[] => tasks.filter((t) => t.bucket === 'open');
  return {
    async myTasks(_c, filter = {}) { await wait(); return { tasks: tasks.filter((t) => matches(t, filter, ist())), nextCursor: null }; },
    async create(input) {
      await wait();
      const n = 110 + tasks.length;
      const t = row(n, input.title, input.dueOn ?? null, {
        dueTime: input.dueTime ?? null, priority: input.priority ?? 'normal',
        priorityLabel: { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' }[input.priority ?? 'normal'],
        createdBy: me, assignees: PEOPLE.filter((p) => (input.assigneeIds ?? ['u-me']).includes(p.id)).map(({ id, name }) => ({ id, name })),
        followers: PEOPLE.filter((p) => (input.followerIds ?? []).includes(p.id)).map(({ id, name }) => ({ id, name })),
        checklistItems: (input.checklist ?? []).map((text, i) => ({ id: `s${n}-${i}`, text, done: false, doneAt: null, doneBy: '' })),
        checklist: { done: 0, total: input.checklist?.length ?? 0 },
        can: { status: true, comment: true, checklist: true, accept: false, edit: true, follow: true, followers: true },
      });
      tasks.unshift(t);
      return { ...t };
    },
    async update(t, changes) {
      await wait();
      const x = find(t.id);
      const { assigneeIds, ...rest } = changes;
      Object.assign(x, rest, { rev: x.rev + 1 });
      if (rest.dueOn !== undefined) Object.assign(x, { overdue: !!x.dueOn && x.dueOn < ist(), dueToday: x.dueOn === ist() });
      if (assigneeIds) x.assignees = PEOPLE.filter((p) => assigneeIds.includes(p.id)).map(({ id, name }) => ({ id, name }));
      x.history = [{ at: new Date().toISOString(), by: me.name, action: rest.dueOn !== undefined ? 'due' : assigneeIds ? 'assignee' : 'edited', from: '', to: rest.dueOn ?? '' }, ...(x.history ?? [])];
      return { ...x };
    },
    async addStep(taskId, text) {
      await wait();
      const x = find(taskId);
      x.checklistItems = [...x.checklistItems, { id: `s${Date.now()}`, text, done: false, doneAt: null, doneBy: '' }];
      x.checklist = { done: x.checklistItems.filter((c) => c.done).length, total: x.checklistItems.length };
      return { ...x };
    },
    async subtasks(taskId) {
      await wait();
      if (taskId !== 't102') return { subtasks: [], total: 0, done: 0 };
      const sub = { ...row(120, 'Order matching headrest covers', ist(1)), canOpen: false };
      return { subtasks: [sub], total: 1, done: 0 };
    },
    async people() { await wait(); return PEOPLE; },
    async rules() { await wait(); return DEFAULT_TASK_RULES; },
    async task(id) { await wait(); return { ...find(id) }; },
    async setStatus(t, status) {
      await wait();
      const x = find(t.id);
      Object.assign(x, { status, statusLabel: status === 'done' ? 'Done' : status === 'in_progress' ? 'In progress' : 'To do', bucket: status === 'done' ? 'done' : 'open', rev: x.rev + 1 });
      x.history = [{ at: new Date().toISOString(), by: me.name, action: 'status', from: '', to: x.statusLabel }, ...(x.history ?? [])];
      return { ...x };
    },
    async askNewDate(t, a) {
      await wait();
      const x = find(t.id);
      Object.assign(x, { rev: x.rev + 1, can: { ...x.can, askNewDate: false }, lateRequest: { status: 'pending', late: x.overdue, reasonLabel: 'Reason', note: a.note, dueOn: a.dueOn, dueTime: a.dueTime, waitingOn: head.name, requestedBy: me, decidedBy: null } });
      return { ...x };
    },
    async decideNewDate(t, d) {
      await wait();
      const x = find(t.id);
      const on = d.dueOn ?? x.lateRequest!.dueOn;
      Object.assign(x, { rev: x.rev + 1, can: { ...x.can, decideNewDate: false }, lateRequest: { ...x.lateRequest!, status: d.decision === 'approve' ? 'approved' : 'rejected', approvedDue: on, decisionNote: d.note, decidedBy: me }, ...(d.decision === 'approve' ? { dueOn: on } : {}) });
      return { ...x };
    },
    async decideDue(t) { await wait(); return { ...find(t.id) }; },
    async setFollowers(taskId, { add = [], remove = [] }) {
      await wait();
      const x = find(taskId);
      const kept = (x.followers ?? []).filter((f) => !f.id || !remove.includes(f.id));
      const doing = new Set(x.assignees.map((a) => a.id));
      const added = PEOPLE.filter((p) => add.includes(p.id) && !doing.has(p.id) && !kept.some((f) => f.id === p.id)).map(({ id, name }) => ({ id, name }));
      x.followers = [...kept, ...added];
      x.history = [...added.map((f) => ({ at: new Date().toISOString(), by: me.name, action: 'follower_added', from: '', to: f.name })), ...(x.history ?? [])];
      return { ...x };
    },
    async accept(t) { await wait(); const x = find(t.id); Object.assign(x, { needsAccept: false, rev: x.rev + 1 }); x.can.accept = false; return { ...x }; },
    async tickStep(taskId, itemId, done) {
      await wait();
      const x = find(taskId);
      x.checklistItems = x.checklistItems.map((c) => (c.id === itemId ? { ...c, done } : c));
      x.checklist = { done: x.checklistItems.filter((c) => c.done).length, total: x.checklistItems.length };
      return { ...x };
    },
    async comments(taskId) { await wait(); return { comments: [...(comments[taskId] || [])].reverse(), nextBefore: null }; },
    async addComment(taskId, { text, photo, mentions = [] }) {
      await wait();
      const c: Comment = {
        id: `c${Date.now()}`, by: me, text, createdAt: new Date().toISOString(), deleted: false, mine: true,
        mentions: PEOPLE.filter((p) => mentions.includes(p.id)).map(({ id, name }) => ({ id, name })),
        files: photo ? [{ url: photo.uri, name: 'photo.jpg', mime: 'image/jpeg', size: 0, kind: 'image' }] : [],
      };
      (comments[taskId] ||= []).push(c);
      return c;
    },
    async jobs() { await wait(); return { projects: [job], nextCursor: null }; },
    async job() { await wait(); return job; },
    async jobTasks() { await wait(); return { tasks: open().filter((t) => t.project === 'p1'), nextCursor: null }; },
    async jobUpdates() { await wait(); return { updates: [...updates].reverse(), nextBefore: null }; },
    async addJobUpdate(_id, { text, photo }) {
      await wait();
      const u: JobUpdate = {
        id: `u${Date.now()}`, by: me.name, at: new Date().toISOString(), deleted: false, text, mine: true,
        files: photo ? [{ url: photo.uri, name: 'photo.jpg', mime: 'image/jpeg', size: 0, kind: 'image' }] : [],
      };
      updates.push(u);
      return u;
    },
    async jobCardPdf() { throw new ApiError('The job card PDF is not in the demo.', 404, 'NOT_AVAILABLE'); },
    async fileSource(url) { return { uri: url, headers: {} }; },
  };
}
