/**
 * RV Workspace notifications (/staff/workspace, routes/staffWorkspace.js):
 * this phone's push token, the notification centre (read / unread, keyset
 * pages), the unread badge and per-group mute settings. Everything is the
 * caller's own; the server decides what each line says and where it opens.
 */
import type { Http } from './http';

export type NotifyGroup = 'assigned' | 'mentions' | 'comments' | 'updates' | 'due' | 'approvals' | 'followups' | 'calendar' | 'soup';

export type Notice = {
  id: string;
  kind: string;
  group: NotifyGroup | string;
  title: string;
  body: string;
  /** The app screen it opens, e.g. "/tasks/<id>" (src/push/routes.ts checks it). */
  path: string;
  by: string;
  read: boolean;
  at: string;
};
export type NoticePage = { items: Notice[]; nextCursor: string | null; unread: number };
export type NotifySetting = { key: NotifyGroup; label: string; hint: string; muted: boolean };

/** One queue of mine and how many wait in it (RV web's bell, "What is waiting"). `quiet` is never added to the total. */
export type WaitingItem = { key: string; label: string; count: number; href: string; quiet?: boolean };

export interface NotifyApi {
  /** GET /notifications/summary: the queues the SERVER says are this person's. */
  waiting(): Promise<WaitingItem[]>;
  list(o: { unread?: boolean; cursor?: string | null }): Promise<NoticePage>;
  unread(): Promise<number>;
  setRead(id: string, read: boolean): Promise<{ unread: number }>;
  readAll(upTo: string): Promise<{ unread: number }>;
  settings(): Promise<NotifySetting[]>;
  saveSettings(muted: NotifyGroup[]): Promise<NotifySetting[]>;
  registerToken(token: string, platform: 'ios' | 'android'): Promise<void>;
  unregisterToken(token: string): Promise<void>;
}

const BASE = '/staff/workspace';
const enc = encodeURIComponent;

export function createNotifyApi(http: Http): NotifyApi {
  return {
    waiting: async () => (await http.get<{ items?: WaitingItem[] }>('/notifications/summary')).items ?? [],
    list: ({ unread, cursor }) =>
      http.get<NoticePage>(`${BASE}/notifications?state=${unread ? 'unread' : 'all'}${cursor ? `&cursor=${enc(cursor)}` : ''}`),
    unread: async () => (await http.get<{ unread: number }>(`${BASE}/notifications/unread`)).unread,
    setRead: (id, read) => http.patch<{ unread: number }>(`${BASE}/notifications/${enc(id)}`, { read }),
    readAll: (upTo) => http.post<{ unread: number }>(`${BASE}/notifications/read-all`, { upTo }),
    settings: async () => (await http.get<{ groups: NotifySetting[] }>(`${BASE}/notification-settings`)).groups,
    saveSettings: async (muted) => (await http.put<{ groups: NotifySetting[] }>(`${BASE}/notification-settings`, { muted })).groups,
    registerToken: async (token, platform) => { await http.put(`${BASE}/push-token`, { token, platform }); },
    unregisterToken: async (token) => { await http.del(`${BASE}/push-token`, { token }); },
  };
}

// ── demo data (EXPO_PUBLIC_WS_MOCK=1) ───────────────────────────────────────

const GROUPS: Omit<NotifySetting, 'muted'>[] = [
  { key: 'assigned', label: 'New work for me', hint: 'A task, job or comment given to you' },
  { key: 'mentions', label: '@Mentions', hint: 'Someone mentions you in a task' },
  { key: 'comments', label: 'Comments', hint: 'New comments on tasks you are on or follow' },
  { key: 'updates', label: 'Status changes', hint: 'A task moved, or got a sub-task' },
  { key: 'due', label: 'Due soon and late', hint: 'Reminders before and after a due date' },
  { key: 'approvals', label: 'Date approvals', hint: 'Due dates asked for and decided' },
  { key: 'followups', label: 'Order follow-ups', hint: 'A step on an order you own is due or late' },
  { key: 'calendar', label: 'Sales calendar', hint: 'Reminders, and events someone adds you to' },
  { key: 'soup', label: 'Hot soup summary', hint: 'The 5:30 pm list of what you still hold' },
];

export function createMockNotifyApi(): NotifyApi {
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const items: Notice[] = [
    { id: 'n6', kind: 'mention', group: 'mentions', title: 'Priya (head) mentioned you', body: 'T-102 · Fit seat covers — KL 07 AB 1234: “can you send the after photo?”', path: '/tasks/t102', by: 'Priya (head)', read: false, at: ago(4) },
    { id: 'n5', kind: 'assigned', group: 'assigned', title: 'Priya (head) gave you a task', body: 'T-103 · Count stock in garage 2 · due in 2 days', path: '/tasks/t103', by: 'Priya (head)', read: false, at: ago(38) },
    { id: 'n4', kind: 'due_late', group: 'due', title: 'Task is late', body: 'T-101 · Call customer about delivery time — Late — was due yesterday. Say why and give a new date.', path: '/tasks/t101', by: '', read: false, at: ago(95) },
    { id: 'n3', kind: 'followup_due', group: 'followups', title: '#AB-24117 · Ordered from supplier is due', body: 'Confirm the supplier dispatch date with the customer.', path: '/delays', by: '', read: true, at: ago(60 * 5) },
    { id: 'n2', kind: 'comment', group: 'comments', title: 'Ravi commented on T-102', body: 'Old covers removed, starting the fit now.', path: '/tasks/t102', by: 'Ravi', read: true, at: ago(60 * 26) },
    { id: 'n1', kind: 'soup_summary', group: 'soup', title: 'Your hot soup: 3 open', body: '1 burning · 2 hot — give a reason or the next step before you leave.', path: '/hot-soup', by: '', read: true, at: ago(60 * 30) },
  ];
  let muted = new Set<NotifyGroup>(['updates']);
  const unread = () => items.filter((i) => !i.read).length;
  const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
  return {
    async waiting() {
      await wait();
      return [
        { key: 'training_waiting', label: 'Training waiting on you', count: 1, href: '/team/training?view=team' },
        { key: 'returns_review', label: 'Returns to check', count: 2, href: '/team/returns?tab=review' },
        { key: 'returns_pickup', label: 'Return pickups', count: 0, href: '/team/returns?tab=pickup' },
      ];
    },
    async list({ unread: only }) { await wait(); return { items: items.filter((i) => !only || !i.read).map((i) => ({ ...i })), nextCursor: null, unread: unread() }; },
    async unread() { await wait(50); return unread(); },
    async setRead(id, read) { await wait(); const i = items.find((x) => x.id === id); if (i) i.read = read; return { unread: unread() }; },
    async readAll(upTo) {
      await wait();
      const at = items.findIndex((x) => x.id === upTo);
      items.forEach((x, n) => { if (n >= at) x.read = true; });
      return { unread: unread() };
    },
    async settings() { await wait(); return GROUPS.map((g) => ({ ...g, muted: muted.has(g.key) })); },
    async saveSettings(next) { await wait(); muted = new Set(next); return GROUPS.map((g) => ({ ...g, muted: muted.has(g.key) })); },
    async registerToken() {},
    async unregisterToken() {},
  };
}
