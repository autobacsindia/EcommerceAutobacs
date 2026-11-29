/**
 * The "daily" screens' API: HR notices, birthdays + work anniversaries, and the
 * colleague directory. Its own small interface (real + demo) beside hr.ts.
 *
 * Nothing here is optimistic: the "read" tick and the birthday switch show what
 * the SERVER answered.
 */
import type { Http } from './http';
import type { Page } from './types';

export type Notice = {
  id: string;
  title: string;
  body: string;
  attachment: { kind: 'image' | 'pdf'; fileName: string; mimeType: string; sizeBytes: number } | null;
  audience: { all: boolean; teams: string[]; label: string };
  pinned: boolean;
  publishedAt: string;
  createdByName: string;
  read: boolean;
  readAt: string | null;
};
export type NoticeFeed = Page<Notice> & { pinned: Notice[] };
export type NoticeSummary = { unread: number; latest: { id: string; title: string; publishedAt: string; read: boolean } | null };

export type Celebration = {
  id: string;
  name: string;
  team: string;
  teamLabel: string;
  designation: string;
  photoUrl: string;
  kind: 'birthday' | 'anniversary';
  /** This year's date (YYYY-MM-DD) — never the year of birth. */
  date: string;
  years?: number;
  isToday: boolean;
};
export type Celebrations = { date: string; today: Celebration[]; upcoming: Celebration[]; optOut: boolean };

export type Colleague = {
  id: string;
  name: string;
  team: string;
  teamLabel: string;
  designation: string;
  workPhone: string;
  photoUrl: string;
};

export interface DailyApi {
  notices(cursor?: string | null): Promise<NoticeFeed>;
  noticeSummary(): Promise<NoticeSummary>;
  markNoticeRead(id: string): Promise<{ read: true; readAt: string }>;
  noticeAttachmentUrl(id: string): Promise<{ url: string; fileName: string; mimeType: string }>;
  celebrations(days?: number): Promise<Celebrations>;
  setCelebrationsOptOut(optOut: boolean): Promise<boolean>;
  directory(params: { q?: string; team?: string; cursor?: string | null }): Promise<Page<Colleague>>;
}

const enc = encodeURIComponent;
export const queryString = (params: Record<string, string | number | null | undefined>): string => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => `${enc(k)}=${enc(String(v).trim())}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export function createDailyApi(http: Http): DailyApi {
  return {
    notices: (cursor) => http.get<NoticeFeed>(`/hr/me/announcements${queryString({ cursor })}`),
    noticeSummary: () => http.get<NoticeSummary>('/hr/me/announcements/summary'),
    markNoticeRead: (id) => http.post<{ read: true; readAt: string }>(`/hr/me/announcements/${enc(id)}/read`),
    noticeAttachmentUrl: (id) => http.get<{ url: string; fileName: string; mimeType: string }>(`/hr/me/announcements/${enc(id)}/attachment`),
    celebrations: (days = 7) => http.get<Celebrations>(`/hr/me/celebrations${queryString({ days })}`),
    setCelebrationsOptOut: async (optOut) => (await http.put<{ optOut: boolean }>('/hr/me/celebrations', { optOut })).optOut,
    directory: ({ q, team, cursor }) => http.get<Page<Colleague>>(`/hr/me/directory${queryString({ q, team, cursor })}`),
  };
}

// ── demo data (EXPO_PUBLIC_TEAM_MOCK=1): sample people only ─────────────────

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const isoDay = (offset: number) => new Date(Date.now() + 5.5 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

export function createMockDailyApi(): DailyApi {
  const now = Date.now();
  const notices: Notice[] = [
    {
      id: 'n1', title: 'Office closed on Friday', body: 'The office and the fitting bay are closed this Friday for Diwali. Enjoy the long weekend!',
      attachment: null, audience: { all: true, teams: [], label: 'Everyone' }, pinned: true,
      publishedAt: new Date(now - 2 * 3600_000).toISOString(), createdByName: 'HR', read: false, readAt: null,
    },
    {
      id: 'n2', title: 'New leave policy', body: 'Please read the updated leave policy (PDF attached).',
      attachment: { kind: 'pdf', fileName: 'leave-policy.pdf', mimeType: 'application/pdf', sizeBytes: 120_000 },
      audience: { all: true, teams: [], label: 'Everyone' }, pinned: false,
      publishedAt: new Date(now - 26 * 3600_000).toISOString(), createdByName: 'HR', read: false, readAt: null,
    },
    {
      id: 'n3', title: 'GTM monthly review', body: 'Monthly review on Monday at 10 am in the meeting room.',
      attachment: null, audience: { all: false, teams: ['sales'], label: 'GTM' }, pinned: false,
      publishedAt: new Date(now - 4 * 86_400_000).toISOString(), createdByName: 'HR', read: true, readAt: new Date(now - 3 * 86_400_000).toISOString(),
    },
  ];
  let optOut = false;
  const people: Colleague[] = [
    { id: 'p1', name: 'Asha Menon', team: 'sales', teamLabel: 'GTM', designation: 'Sales advisor', workPhone: '+919800000001', photoUrl: '' },
    { id: 'p2', name: 'Bala Krishnan', team: 'operations', teamLabel: 'Operations', designation: 'Fitting lead', workPhone: '+919800000002', photoUrl: '' },
    { id: 'p3', name: 'Chitra Nair', team: 'accounts', teamLabel: 'Accounts', designation: 'Accountant', workPhone: '', photoUrl: '' },
    { id: 'p4', name: 'Dev Pillai', team: 'hr', teamLabel: 'HR', designation: 'HR executive', workPhone: '+919800000004', photoUrl: '' },
  ];
  const cel = (p: Colleague, kind: Celebration['kind'], offset: number, years?: number): Celebration => ({
    id: p.id, name: p.name, team: p.team, teamLabel: p.teamLabel, designation: p.designation, photoUrl: '',
    kind, date: isoDay(offset), isToday: offset === 0, ...(years ? { years } : {}),
  });
  return {
    async notices() {
      await wait();
      return { pinned: notices.filter((n) => n.pinned), items: notices.filter((n) => !n.pinned), nextCursor: null };
    },
    async noticeSummary() {
      await wait(100);
      const latest = [...notices].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0];
      return { unread: notices.filter((n) => !n.read).length, latest: latest ? { id: latest.id, title: latest.title, publishedAt: latest.publishedAt, read: latest.read } : null };
    },
    async markNoticeRead(id) {
      await wait(100);
      const n = notices.find((x) => x.id === id);
      if (n && !n.read) { n.read = true; n.readAt = new Date().toISOString(); }
      return { read: true, readAt: n?.readAt ?? new Date().toISOString() };
    },
    async noticeAttachmentUrl() {
      await wait();
      return { url: 'https://example.com/demo.pdf', fileName: 'leave-policy.pdf', mimeType: 'application/pdf' };
    },
    async celebrations() {
      await wait();
      const all = [cel(people[0], 'birthday', 0), cel(people[1], 'anniversary', 0, 3), cel(people[2], 'birthday', 3)];
      return { date: isoDay(0), today: all.filter((c) => c.isToday), upcoming: all.filter((c) => !c.isToday), optOut };
    },
    async setCelebrationsOptOut(v) {
      await wait();
      optOut = v;
      return optOut;
    },
    async directory({ q, team }) {
      await wait();
      const words = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const items = people.filter((p) => (!team || p.team === team)
        && words.every((w) => `${p.name} ${p.designation} ${p.teamLabel}`.toLowerCase().includes(w)));
      return { items, nextCursor: null };
    },
  };
}
