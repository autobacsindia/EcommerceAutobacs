/** Demo links, time, month, lists and projects for previews (EXPO_PUBLIC_WS_MOCK=1). In memory; nothing is sent. */
import { addDays, istDate } from '../lib/dates';
import { ApiError } from './http';
import type { TasksApi } from './tasks';
import type { LinkOption, LinkRow, SpaceItem, TaskToolsApi, TimeEntry, Timer } from './taskTools';

const wait = () => new Promise((r) => setTimeout(r, 200));
const ME = { id: 'u-me', name: 'Demo Staff' };

export function createMockTaskToolsApi(tasks: TasksApi): TaskToolsApi {
  const links: Record<string, { waiting_on: LinkRow[]; blocking: LinkRow[]; related: LinkRow[] }> = {};
  const time: Record<string, TimeEntry[]> = {};
  let timer: Timer | null = null;
  let gotIt = false;
  const items: SpaceItem[] = [{ id: 'l1', kind: 'list', name: 'Follow-ups', colour: 'blue', folderId: null, rev: 1, open: 0 }];
  let n = 1;
  const all = async () => (await tasks.myTasks(null)).tasks;
  const linksOf = (id: string) => (links[id] ??= { waiting_on: [], blocking: [], related: [] });
  const entry = (taskId: string, seconds: number, day: string, note: string, source: TimeEntry['source']): TimeEntry => ({
    id: `e${n++}`, by: ME, source, day, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), seconds, running: false,
    autoStopped: false, edited: false, note, can: { edit: true, delete: true }, task: { id: taskId, code: '' },
  });
  const stop = () => {
    if (!timer) return;
    const seconds = Math.round((Date.now() - new Date(timer.startedAt).getTime()) / 1000);
    (time[timer.task.id] ??= []).unshift(entry(timer.task.id, seconds, istDate(), '', 'timer'));
    timer = null;
  };
  return {
    async linkedMoney() {
      await wait();
      const row = (id: string, number: string, status: string, claim: string, amount: number, purpose: string) => ({
        id, number, status, claim, amount, purpose, categoryLabel: 'Reimbursement', currency: 'INR', foreignAmount: null, payee: ME.name, requestedBy: ME.name,
        createdAt: new Date().toISOString(), canOpen: true,
      });
      return {
        totals: { paid: { count: 1, amount: 850 }, waiting: { count: 1, amount: 320 }, closed: { count: 0 } },
        payments: { items: [row('pr1', 'PR-101', 'paid', 'Fuel', 850, 'Pickup from Aluva'), row('pr2', 'PR-102', 'submitted', 'Food', 320, 'Team lunch at the site')], nextCursor: null },
      };
    },
    async links(id) { await wait(); const l = linksOf(id); return { waitingOn: l.waiting_on, blocking: l.blocking, related: l.related, hidden: 0, hiddenWaiting: 0, canAdd: true }; },
    async linkOptions(id, q) { return (await all()).filter((t) => t.id !== id && `${t.code} ${t.title}`.toLowerCase().includes(q.toLowerCase())); },
    async addLink(id, kind, other) { const t: LinkOption = await tasks.task(other); linksOf(id)[kind].push({ linkId: `k${n++}`, task: t, canRemove: true }); },
    async removeLink(id, linkId) { await wait(); const l = linksOf(id); for (const k of ['waiting_on', 'blocking', 'related'] as const) l[k] = l[k].filter((x) => x.linkId !== linkId); },

    async timer() { return { timer: timer ? { ...timer, seconds: Math.round((Date.now() - new Date(timer.startedAt).getTime()) / 1000) } : null, autoStopped: null }; },
    async startTimer(id) { stop(); const { code, title } = await tasks.task(id); timer = { id: `r${n++}`, task: { id, code, title }, startedAt: new Date().toISOString(), seconds: 0, limitSeconds: 28800 }; },
    async stopTimer() { await wait(); stop(); },
    async time(id) {
      await wait();
      const entries = time[id] ?? [];
      const seconds = entries.reduce((s, e) => s + e.seconds, 0);
      return { entries, nextCursor: null, total: { seconds, people: entries.length ? [{ ...ME, seconds }] : [] }, can: { track: true } };
    },
    async addTime(id, { minutes, on, note }) { await wait(); (time[id] ??= []).unshift(entry(id, minutes * 60, on, note, 'manual')); },
    async editTime(id, eid, { minutes, on, note }) { await wait(); time[id] = (time[id] ?? []).map((e) => (e.id === eid ? { ...e, seconds: minutes * 60, day: on, note, edited: true } : e)); },
    async deleteTime(id, eid) { await wait(); time[id] = (time[id] ?? []).filter((e) => e.id !== eid); },

    async month({ month, group = 'all' }) {
      const found = [...await all(), ...(await tasks.myTasks(null, { state: 'done' })).tasks].filter((t) => t.dueOn?.startsWith(month))
        .map((t) => ({ ...t, month: { late: t.overdue, completed: t.bucket === 'done', overdue: t.overdue, pending: t.bucket === 'open' && !t.overdue } }));
      const count = (k: 'completed' | 'overdue' | 'pending') => found.filter((t) => t.month[k]).length;
      return {
        month, nextCursor: null, tasks: group === 'all' ? found : found.filter((t) => t.month[group]),
        counts: { all: found.length, completed: count('completed'), overdue: count('overdue'), pending: count('pending'), finishedLate: 0 },
        places: { lists: [], projects: [{ id: 'p1', name: 'Seat covers — Hilux' }], hasNone: true },
      };
    },
    async bulk(list, { assigneeId, addTags, removeTags, ...changes }) {
      const results = [];
      for (const i of list) {
        try {
          const t = await tasks.task(i.id);
          const tags = addTags || removeTags ? { tags: [...(t.tags ?? []).filter((x) => !removeTags?.includes(x)), ...(addTags ?? [])] } : {};
          await tasks.update(i, { ...changes, ...tags, ...(assigneeId ? { assigneeIds: [assigneeId] } : {}) });
          results.push({ id: i.id, ok: true, changed: true });
        } catch (e) { results.push({ id: i.id, ok: false, error: (e as Error).message }); }
      }
      const failed = results.filter((r) => !r.ok).length;
      return { results, changed: results.length - failed, unchanged: 0, failed };
    },

    async space(team) {
      await wait();
      const lists = items.filter((i) => i.kind === 'list');
      return {
        team, teamLabel: 'GTM', canManage: true, other: 6, colours: ['gray', 'red', 'orange', 'green', 'blue'],
        folders: items.filter((i) => i.kind === 'folder').map((f) => ({ ...f, lists: lists.filter((l) => l.folderId === f.id) })), lists: lists.filter((l) => !l.folderId),
      };
    },
    async addSpaceItem({ kind, name, colour, folderId }) { await wait(); const i: SpaceItem = { id: `s${n++}`, kind, name, colour, folderId, rev: 1, open: 0 }; items.push(i); return i; },
    async editSpaceItem({ id }, changes) {
      await wait();
      const i = items.find((x) => x.id === id);
      if (!i) throw new ApiError('That list is no longer there.', 404);
      return { ...Object.assign(i, changes, { rev: i.rev + 1 }) };
    },
    async deleteSpaceItem(id) { await wait(); items.splice(items.findIndex((x) => x.id === id), 1); return { tasksMoved: 0 }; },

    async projectPick() { await wait(); return [{ id: 'p1', code: 'PRJ-0001', name: 'Seat covers — Hilux', colour: 'blue' }]; },
    async findOrders() { await wait(); return [{ id: 'o1', code: 'AB-24112', customer: 'Sample Customer' }]; },
    async jobTemplates() { await wait(); return []; },
    async createProject() { await wait(); throw new ApiError('The demo has one job only.', 400); },
    async updateProject(p, changes) {
      const j = await tasks.job(p.id);
      const { archived, lists: _l, statuses: _s, memberIds: _m, ownerId: _o, statusOverride, ...rest } = changes;
      return { ...j, ...rest, ...(statusOverride ? { statusOverride: statusOverride === 'auto' ? null : statusOverride } : {}), ...(archived === undefined ? {} : { archivedAt: archived ? new Date().toISOString() : null }), rev: (j.rev ?? 0) + 1 };
    },
    async formTemplates() {
      await wait();
      return {
        templates: [{ key: 'sales', label: 'Sales job', hint: 'A customer car.', groups: { customer: 'Customer', vehicle: 'Vehicle' }, fields: [
          { key: 'customerName', label: 'Customer name', type: 'text', group: 'customer', max: 120 },
          { key: 'vehicleModel', label: 'Vehicle model', type: 'text', group: 'vehicle', max: 120 },
          { key: 'workToDo', label: 'Work to do', type: 'textarea', group: 'vehicle', max: 1000 },
        ] }],
        limits: { customFields: 10, customLabel: 40, customValue: 300 },
      };
    },
    async detailsFromOrder() { await wait(); return { order: { id: 'o1', number: 'AB-24112' }, values: { customerName: 'Sample Customer' } }; },
    async saveDetails(p, { values, custom, template }) {
      const j = await tasks.job(p.id);
      return Object.assign(j, { rev: (j.rev ?? 0) + 1, details: { template, templateLabel: 'Sales job', values, custom, order: null } });
    },
    async saveSlip(p) { return tasks.job(p.id); },
    async reminder() {
      await wait();
      if (gotIt) return null;
      const item = (id: string, title: string, daysLate: number) => ({ id, title, code: '', dueOn: addDays(istDate(), -daysLate), daysLate, project: { id: 'p1', name: 'Seat covers — Hilux' } });
      return {
        day: istDate(), weekly: false,
        mine: { overdue: [item('t101', 'Call customer about delivery time', 1)], today: [item('t102', 'Fit seat covers — KL 07 AB 1234', 0)], soon: [], noDate: [], counts: { overdue: 1, today: 1, soon: 0, noDate: 0, later: 0 } },
        deadlines: [{ id: 'p1', name: 'Seat covers — Hilux', dueOn: addDays(istDate(), 1), daysLate: 0, open: 1 }],
        projects: [], team: [{ id: 'u-ravi', name: 'Ravi', late: 2, daysLate: 3, lastUpdate: null }],
      };
    },
    async dismissReminder() { await wait(); gotIt = true; },
  };
}
