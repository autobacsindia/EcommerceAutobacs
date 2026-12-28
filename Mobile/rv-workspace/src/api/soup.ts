/**
 * My hot soup (/staff/hot-soup/me, routes/hotSoup.js): the work I hold that is
 * running late, hottest first, and "why is it late / what is next" on one item.
 * Staff only — the admin oversees and never holds soup (lib/roles.ts hotSoup).
 * The server owns heat, deadlines and who holds what; the phone only shows it.
 */
import type { Http } from './http';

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
  delayId: string | null;
  pausedUntil: string | null;
  lastReason: { code: string; note: string; nextAt: string | null; at: string; by: string } | null;
};
export type MySoup = { items: SoupItem[]; counts: Record<Heat, number>; summaryAt: string; reasons: SoupReason[] };

export interface SoupApi {
  mine(): Promise<MySoup>;
  giveReason(delayId: string, input: { code: string; note?: string; nextAt?: string | null }): Promise<void>;
}

export function createSoupApi(http: Http): SoupApi {
  return {
    mine: () => http.get<MySoup>('/staff/hot-soup/me'),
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
  return {
    async mine() {
      await new Promise((r) => setTimeout(r, 200));
      const counts = { cool: 0, warm: 0, hot: 0, burning: 0 };
      items.forEach((i) => { counts[i.heat] += 1; });
      return { items: items.map((i) => ({ ...i })), counts, summaryAt: '17:30', reasons };
    },
    async giveReason(delayId, { code, note = '', nextAt = null }) {
      await new Promise((r) => setTimeout(r, 200));
      const i = items.find((x) => x.delayId === delayId);
      if (i) i.lastReason = { code, note, nextAt, at: new Date().toISOString(), by: 'Demo Staff' };
    },
  };
}
