/**
 * Demo tasks and one demo job for previews (EXPO_PUBLIC_WS_MOCK=1). Sample
 * data only, in memory; nothing is sent anywhere.
 */
import { ApiError } from './http';
import { DEFAULT_TASK_RULES } from '../lib/taskDueRules';
import type { Frame } from './types';
import type { Assignee, Comment, TaskFile, Job, JobUpdate, Task, TaskFilter, TasksApi } from './tasks';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ist = (days = 0) => new Date(Date.now() + 5.5 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
const me = { id: 'u-me', name: 'Demo Staff' };
const head = { id: 'u-head', name: 'Priya (head)' };

const asFiles = (files: Frame[] = []): TaskFile[] => files.map((f) => {
  const mime = f.mimeType;
  return { url: f.uri, name: f.name ?? 'photo.jpg', mime, size: f.size ?? 0, kind: mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'file' };
});

function row(n: number, title: string, dueOn: string | null, extra: Partial<Task> = {}): Task {
  return {
    id: `t${n}`, code: `T-${n}`, title, summary: '', status: 'todo', statusLabel: 'To do', priority: 'normal', priorityLabel: 'Normal',
    dueOn, dueTime: null, overdue: !!dueOn && dueOn < ist(), dueToday: dueOn === ist(), danger: false, needsAccept: false,
    assignees: [me], createdBy: head, project: null, checklist: { done: 0, total: 0 }, commentCount: 0, bucket: 'open', rev: 1,
    can: { status: true, comment: true, checklist: true, accept: false, edit: false, follow: true, followers: false, files: true, subtask: true, time: true },
    followers: [], tags: [], startOn: null, estimateMinutes: null, order: null, parent: null, personal: false, team: 'sales', teamLabel: 'GTM',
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
  if (t.bucket !== (f.state ?? 'open')) return false;
  if (!!t.personal !== (f.view === 'personal')) return false;
  if (f.view === 'approvals' && !t.can.decideNewDate && !t.can.approveDue) return false;
  if (f.tag && !t.tags?.includes(f.tag)) return false;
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
    progress: { total: 1, done: 0, overdue: 0, percent: 0 }, archivedAt: null, rev: 1, lists: [], statuses: [],
    can: { edit: true, archive: true, restore: false, editDetails: true, fillFromOrder: true },
    details: {
      template: 'sales', templateLabel: 'Sales job', order: null, custom: [],
      values: { customerName: 'Sample Customer', vehicleModel: 'Toyota Hilux 2024', vehicleReg: 'KL 07 AB 1234', workToDo: 'Fit leather seat covers', vehicleReceivedOn: ist() },
    },
    slips: [
      { key: 'job_card', label: 'Job card', missing: [] },
      { key: 'purchase', label: 'Purchase slip', missing: ['Bought by', 'Shop phone'], values: {}, fields: [{ key: 'buyer', label: 'Bought by', type: 'text' }, { key: 'items', label: 'Items', type: 'items' }] },
    ],
  };
  const find = (id: string) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new ApiError('Task not found.', 404);
    return t;
  };
  const note = (taskId: string, cid: string) => {
    const c = comments[taskId]?.find((x) => x.id === cid);
    if (!c) throw new ApiError('That comment is no longer there.', 404);
    return c;
  };
  return {
    async myTasks(_c, filter = {}) {
      await wait();
      const found = tasks.filter((t) => matches(t, filter, ist()));
      return { tasks: found, nextCursor: null, summary: { count: found.length, capped: false } };
    },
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
        description: input.description ?? '', startOn: input.startOn ?? null, tags: input.tags ?? [], estimateMinutes: input.estimateMinutes ?? null,
        personal: !!input.personal, project: input.projectId ?? null, repeat: input.repeat ?? null,
        parent: input.parentId ? (({ id, code, title }) => ({ id, code, title }))(find(input.parentId)) : null,
        can: { status: true, comment: true, checklist: true, accept: false, edit: true, follow: true, followers: true, files: true, subtask: !input.parentId, repeat: !input.parentId, archive: true, time: true },
      });
      tasks.unshift(t);
      return { ...t };
    },
    async update(t, changes) {
      await wait();
      const x = find(t.id);
      if (t.rev !== x.rev) throw new ApiError('Someone changed this task. Please check it again.', 409);
      const { assigneeIds, repeat, orderId, projectId, listId, projectListId, stageId, archived, ...rest } = changes;
      if (repeat !== undefined) x.repeat = repeat === 'never' ? null : repeat;
      if (orderId !== undefined) x.order = orderId ? { id: orderId, code: 'AB-24112' } : null;
      if (projectId !== undefined) x.project = projectId;
      if (listId !== undefined) x.list = listId;
      if (projectListId !== undefined) x.projectList = projectListId;
      if (stageId !== undefined) x.stage = stageId;
      if (archived !== undefined) { x.bucket = archived ? 'archived' : 'open'; x.can = { ...x.can, archive: !archived, restore: archived }; }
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
    async renameStep(taskId, itemId, text) {
      await wait();
      const x = find(taskId);
      x.checklistItems = x.checklistItems.map((c) => (c.id === itemId ? { ...c, text } : c));
      return { ...x };
    },
    async removeStep(taskId, itemId) {
      await wait();
      const x = find(taskId);
      x.checklistItems = x.checklistItems.filter((c) => c.id !== itemId);
      x.checklist = { done: x.checklistItems.filter((c) => c.done).length, total: x.checklistItems.length };
      return { ...x };
    },
    async stepToSubtask(taskId, itemId, clientId) {
      const step = find(taskId).checklistItems.find((c) => c.id === itemId);
      if (!step) throw new ApiError('That step is no longer there.', 404);
      await this.create({ title: step.text, parentId: taskId, clientId });
      return this.removeStep(taskId, itemId);
    },
    async addFiles(taskId, files) {
      await wait();
      const x = find(taskId);
      x.files = [...x.files, ...asFiles(files).map((f) => ({ ...f, canRemove: true, by: me.name, at: new Date().toISOString() }))];
      return { ...x };
    },
    async removeFile(taskId, url) { await wait(); const x = find(taskId); x.files = x.files.filter((f) => f.url !== url); return { ...x }; },
    async subtasks(taskId) {
      await wait();
      const made = tasks.filter((t) => t.parent?.id === taskId).map((t) => ({ ...t, canOpen: true }));
      const subs = taskId === 't102' ? [{ ...row(120, 'Order matching headrest covers', ist(1)), canOpen: false }, ...made] : made;
      return { subtasks: subs, total: subs.length, done: subs.filter((x) => x.status === 'done').length };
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
    async addComment(taskId, { text, files, mentions = [] }) {
      await wait();
      const c: Comment = {
        id: `c${Date.now()}`, by: me, text, createdAt: new Date().toISOString(), deleted: false, mine: true,
        mentions: PEOPLE.filter((p) => mentions.includes(p.id)).map(({ id, name }) => ({ id, name })),
        files: asFiles(files), reactions: [], assignment: null, editableUntil: new Date(Date.now() + 15 * 60_000).toISOString(),
      };
      (comments[taskId] ||= []).push(c);
      return c;
    },
    async editComment(taskId, cid, text) { await wait(); return Object.assign(note(taskId, cid), { text, editedAt: new Date().toISOString() }); },
    async deleteComment(taskId, cid) { await wait(); return Object.assign(note(taskId, cid), { text: '', deleted: true, files: [] }); },
    async react(taskId, cid, emoji, on) {
      await wait();
      const c = note(taskId, cid);
      const rest = (c.reactions ?? []).filter((x) => x.emoji !== emoji);
      return Object.assign(c, { reactions: on ? [...rest, { emoji, count: 1, mine: true, names: [me.name] }] : rest });
    },
    async assignComment(taskId, cid, userId) {
      await wait();
      const to = PEOPLE.find((p) => p.id === userId);
      return Object.assign(note(taskId, cid), { assignment: to ? { to: { id: to.id, name: to.name }, by: me, at: new Date().toISOString(), resolvedAt: null, resolvedBy: '', canChange: true } : null });
    },
    async resolveComment(taskId, cid, resolved) {
      await wait();
      const c = note(taskId, cid);
      if (c.assignment) c.assignment = { ...c.assignment, resolvedAt: resolved ? new Date().toISOString() : null, resolvedBy: resolved ? me.name : '' };
      return c;
    },
    async mentionable() { await wait(); return { people: PEOPLE.map(({ id, name }) => ({ id, name })), me }; },
    async assignedComments(state) {
      await wait();
      const all = Object.entries(comments).flatMap(([taskId, list]) => list.filter((c) => c.assignment?.to.id === me.id && !!c.assignment.resolvedAt === (state === 'resolved')).map((c) => {
        const t = find(taskId);
        return { id: c.id, task: { id: t.id, code: t.code, title: t.title }, canOpen: true, text: c.text, by: c.by, assignedBy: c.assignment!.by.name, at: c.assignment!.at, resolvedAt: c.assignment!.resolvedAt };
      }));
      return { comments: all, nextBefore: null };
    },
    async jobs(_c, state = 'active') { await wait(); return { projects: !!job.archivedAt === (state === 'archived') ? [{ ...job }] : [], nextCursor: null, canCreate: true, canPickOwner: false }; },
    async job() { await wait(); return { ...job }; },
    async jobTasks(_id, _c, f = {}) { await wait(); return { tasks: tasks.filter((t) => t.project === 'p1' && t.bucket === (f.state ?? 'open')), nextCursor: null }; },
    async jobUpdates(_id, _b, f = {}) { await wait(); return { updates: [...updates].reverse().filter((u) => !f.q || u.text.toLowerCase().includes(f.q.toLowerCase())), nextBefore: null }; },
    async jobUpdateAuthors() { await wait(); return updates.length ? [me] : []; },
    async editJobUpdate(_id, u, { text, keep }) {
      await wait();
      const x = updates.find((y) => y.id === u.id);
      if (!x) throw new ApiError('That update is no longer there.', 404);
      return Object.assign(x, { text, files: x.files.filter((f) => keep.some((k) => f.url.endsWith(k))), edited: true, rev: (x.rev ?? 0) + 1 });
    },
    async deleteJobUpdate(_id, uid) { await wait(); updates.splice(updates.findIndex((u) => u.id === uid), 1); },
    async jobUpdateHistory() { await wait(); return []; },
    async downloadFile(url) { return url; },
    async addJobUpdate(_id, { text, files }) {
      await wait();
      const u: JobUpdate = {
        id: `u${Date.now()}`, by: me.name, at: new Date().toISOString(), deleted: false, text, mine: true, rev: 0, canEdit: true, canDelete: true,
        files: asFiles(files),
      };
      updates.push(u);
      return u;
    },
    async jobCardPdf() { throw new ApiError('The job card PDF is not in the demo.', 404, 'NOT_AVAILABLE'); },
    async fileSource(url) { return { uri: url, headers: {} }; },
  };
}
