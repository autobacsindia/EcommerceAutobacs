/**
 * My hot soup (/staff/hot-soup/me, routes/hotSoup.js): the work I hold that is
 * running late, hottest first, and "why is it late / what is next" on one item.
 * Staff only — the admin oversees and never holds soup (lib/roles.ts hotSoup).
 * The server owns heat, deadlines and who holds what; the phone only shows it.
 */
import type { ListQuery } from '../lib/listFilters';
import { ApiError, type Http } from './http';

export type Heat = 'cool' | 'warm' | 'hot' | 'burning';
export type SoupReason = { code: string; label: string; control: string; noteRequired: boolean };
export type SoupItem = {
  key: string;
  subject: string;
  sourceLabel: string;
  stageLabel: string;
  title: string;
  ref: string;
  /** This item's screen in the app (services/workspacePush/subjectPaths.js). Missing from an older server. */
  appPath?: string;
  dueAt: string;
  heldMin: number;
  pct: number;
  heat: Heat;
  late: boolean;
  /** Board rows: who holds it. */
  owner?: { id: string | null; name: string; team: string; source: string };
  delayId?: string | null;
  pausedUntil?: string | null;
  lastReason?: { code: string; note: string; nextAt: string | null; at: string; by: string } | null;
};
export type MySoup = { items: SoupItem[]; counts: Record<Heat, number>; summaryAt: number; reasons: SoupReason[] };

export type HeatCounts = Record<Heat, number>;
/** Every team for the admin, their own team for a head: the server decides (GET /staff/hot-soup/board). */
export type SoupBoard = {
  scope: { team: string | null; admin: boolean };
  totals: HeatCounts;
  byTeam: Record<string, HeatCounts>;
  hottestHolders: { id: string; name: string; team: string; counts: HeatCounts; total: number; longestMin: number }[];
  items: SoupItem[];
  nextCursor: string | null;
  /** Sources that had too much to read at once, or could not be read. */
  truncated: string[];
  failed: string[];
  /** Items nobody holds. */
  unassigned?: number;
  /** The admin only: who an item can be given to (active staff, never an admin). */
  assignable?: { id: string; name: string; team: string }[];
};
export type SoupTrend = { days: number; rows: { day: string; subject: string; late: number; stillOpen: number }[] };
export type TrendDays = '7' | '30';

export interface SoupApi {
  mine(): Promise<MySoup>;
  board(filters: ListQuery, cursor?: string | null): Promise<SoupBoard>;
  trend(days: TrendDays, team?: string): Promise<SoupTrend>;
  /** The admin only. The server refuses an item someone already holds (409). */
  assign(key: string, userId: string): Promise<void>;
  giveReason(delayId: string, input: { code: string; note?: string; nextAt?: string | null }): Promise<void>;
}

export function createSoupApi(http: Http): SoupApi {
  return {
    mine: () => http.get<MySoup>('/staff/hot-soup/me'),
    board: (filters, cursor) => http.get<SoupBoard>(`/staff/hot-soup/board?${new URLSearchParams({ ...filters, limit: '60', ...(cursor ? { cursor } : {}) })}`),
    trend: (days, team) => http.get<SoupTrend>(`/staff/hot-soup/trend?${new URLSearchParams({ days, ...(team ? { team } : {}) })}`),
    assign: async (key, user) => { await http.post('/staff/hot-soup/assign', { key, user }); },
    giveReason: async (delayId, input) => {
      await http.post(`/staff/hot-soup/${encodeURIComponent(delayId)}/reason`, input);
    },
  };
}

export function createMockSoupApi(): SoupApi {
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const items: SoupItem[] = [
    { key: 'k1', subject: 'order', sourceLabel: 'Orders', stageLabel: 'Ordered from supplier', title: 'Pioneer SPH-10BT stereo', ref: 'AB-24117', dueAt: ago(20), heldMin: 1260, pct: 240, heat: 'burning', late: true, delayId: 'd1', pausedUntil: null, lastReason: null },
    { key: 'k2', subject: 'order', sourceLabel: 'Orders', stageLabel: 'Packing', title: 'Seat cover set — Hilux', ref: 'AB-24112', dueAt: ago(3), heldMin: 420, pct: 130, heat: 'hot', late: true, delayId: 'd2', pausedUntil: null, lastReason: { code: 'supplier_delay', note: 'Supplier ships Friday', nextAt: null, at: ago(2), by: 'Demo Staff' } },
    { key: 'k3', subject: 'return', sourceLabel: 'Returns', stageLabel: 'Pickup', title: 'Roof rack — Thar', ref: 'RT-0042', dueAt: ago(-4), heldMin: 200, pct: 70, heat: 'warm', late: false, delayId: 'd3', pausedUntil: null, lastReason: null },
  ];
  const reasons: SoupReason[] = [
    { code: 'supplier_delay', label: 'Waiting on the supplier', control: 'outside', noteRequired: false },
    { code: 'customer_delay', label: 'Waiting on the customer', control: 'outside', noteRequired: false },
    { code: 'courier_delay', label: 'Courier delay', control: 'outside', noteRequired: false },
    { code: 'other', label: 'Something else', control: 'ours', noteRequired: true },
  ];
  let given = false;
  return {
    async assign(key) {
      await new Promise((r) => setTimeout(r, 200));
      if (key !== 'k1' || given) throw new ApiError('Demo Staff already holds this. Only unassigned or team-held items can be assigned.', 409);
      given = true;
    },
    async mine() {
      await new Promise((r) => setTimeout(r, 200));
      const counts = { cool: 0, warm: 0, hot: 0, burning: 0 };
      items.forEach((i) => { counts[i.heat] += 1; });
      return { items: items.map((i) => ({ ...i })), counts, summaryAt: 1050, reasons };
    },
    async board(filters) {
      await new Promise((r) => setTimeout(r, 200));
      const loose = (i: SoupItem) => i.key === 'k1' && !given;
      const held = items.map((i) => ({ ...i, owner: loose(i) ? { id: null, name: '', team: '', source: 'unassigned' } : { id: 'a'.repeat(24), name: 'Demo Staff', team: 'operations', source: 'moved' } }));
      return {
        scope: { team: null, admin: true }, totals: { cool: 4, warm: 1, hot: 1, burning: 1 },
        byTeam: { operations: { cool: 3, warm: 1, hot: 1, burning: 0 }, procurement: { cool: 1, warm: 0, hot: 0, burning: 1 } },
        hottestHolders: [{ id: 'a'.repeat(24), name: 'Demo Staff', team: 'operations', counts: { cool: 0, warm: 1, hot: 1, burning: 0 }, total: 2, longestMin: 420 }],
        items: held.filter((i) => (!filters.heat || i.heat === filters.heat) && (filters.holder !== 'unassigned' || !i.owner.id)), nextCursor: null, truncated: [], failed: [],
        unassigned: given ? 0 : 1, assignable: [{ id: 'a'.repeat(24), name: 'Demo Staff', team: 'operations' }],
      };
    },
    async trend(days) {
      await new Promise((r) => setTimeout(r, 200));
      return { days: Number(days), rows: [48, 24, 0].map((h, n) => ({ day: ago(h).slice(0, 10), subject: 'order', late: 4 - n, stillOpen: n })) };
    },
    async giveReason(delayId, { code, note = '', nextAt = null }) {
      await new Promise((r) => setTimeout(r, 200));
      const i = items.find((x) => x.delayId === delayId);
      if (i) i.lastReason = { code, note, nextAt, at: new Date().toISOString(), by: 'Demo Staff' };
    },
  };
}
