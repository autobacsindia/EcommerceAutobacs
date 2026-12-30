/**
 * The admin's company pages. The server lets only the admin in, and works out every figure.
 *   GET  /admin/overview[?date=YYYY-MM-DD]             one India day; no date = today, live
 *   GET  /admin/team-activity/waiting                  what each team holds now
 *   GET  /admin/team-activity/performance?days=        how long each step took, by team and person
 *   GET  /admin/team-activity/orders/:id               one order's steps
 *   GET  /admin/revenue?period=fy|all                  company revenue, month by month
 *   GET  /staff/team?team=                             one team's members
 *   PUT  /staff/members/:id { team, isHead, subRole? } a role change signs the person out
 *   POST /staff/members/:id/deactivate                 removes their login; past work stays
 * Passwords (GET /staff/members/:id/password) are never asked for here: RV web only.
 */
import { ApiError, type Http } from './http';
import type { Member, TeamList } from './people';

export type Overview = {
  generatedAt: string;
  /** `isToday: false`: queues are as of now, not that day. */
  day: { date: string; isToday: boolean; monthFrom: string; weekFrom: string };
  today: {
    paidOrders: number; paidValue: number; gtmOrders: number; websiteOrders: number;
    newConsultations: number; consultationsReceived: number; openSupportTickets: number; salesLinksWaiting: number;
  };
  money: {
    /** `pending`: foreign bills in `n` but not in `amount`. */
    awaitingApproval: { n: number; amount: number; pending?: number };
    toPay: { n: number; amount: number; pending?: number; onHold: number; onHoldAmount?: number };
    paidThisMonth: { n: number; amount: number; byTeam: { team: string; label: string; n: number; amount: number }[]; foreign?: { currency: string; amount: number }[] };
    itemRefundsToPay: number;
  };
  teams: { team: string; label: string; members: number; online: number | null; waiting: number; overdue: number; actionsThisWeek: number; actionsOnDay: number }[];
  people: { id: string; name: string; teamLabel: string; role: string | null; online: boolean | null; actionsThisWeek: number; actionsOnDay: number; lastAction: string | null }[];
  overdue: { orderId: string; orderNumber: string; customer: string; stageLabel: string; waitingFor: string; waitingHours: number }[];
  feed: { at: string; who: string; team: string; text: string; area: string; link: string | null }[];
};

export type WaitingRow = {
  orderId: string; orderNumber: string; customer: string; totalAmount: number; source: 'sales' | 'website'; seller: string | null;
  stage: string; stageLabel: string; team: string; waitingFor: string; since: string; waitingHours: number; limitHours: number | null; overdue: boolean;
};
export type WaitingBoard = { rows: WaitingRow[]; teams: { team: string; waiting: number; overdue: number }[]; truncated: boolean };
export type PerfRow = { team: string; steps: number; late: number; lateShare: number; medianHours: number | null };
export type Performance = { days: number; orders: number; truncated: boolean; teams: PerfRow[]; people: (PerfRow & { id: string; name: string })[] };
export type PerfDays = '7' | '30' | '90';
export type TimelineStep = {
  at: string; action: string; label: string; by: string | null; byTeam: string | null; item: string | null; note: string | null;
  waited: { ms: number; stage: string; stageLabel: string; team: string | null; late: boolean; limitHours: number | null } | null;
};
export type OrderTimeline = {
  orderId: string; orderNumber: string; customer: string; seller: string | null; status: string; totalAmount: number;
  steps: TimelineStep[]; waitingNow: { stage: string; stageLabel: string; team: string; waitingFor: string; since: string }[];
};

export type RevenuePeriod = 'fy' | 'all';
export type RevenueSummary = {
  period: { kind: RevenuePeriod; label: string; startDate: string | null };
  revenue: {
    total: number;
    website: { total: number; extraCharges: number; bySource: Record<'web' | 'woocommerce' | 'offline', { total: number; count: number }> };
    zoho: { total: number; exGst: number; creditNotes: number; unpaid: number; count: number };
    unbilled: { total: number; count: number; needsCheck: { count: number; total: number } };
  };
  sales: { total: number; website: { total: number; delivered: number; shipped: number; processing: number }; zoho: number; zohoCancelled: number; unbilled: number };
  zohoMatched: { linked: { count: number; total: number }; needsCheck: { count: number; total: number } };
  months: { month: string; website: number; zoho: number; unbilled: number; total: number; sales: number; needsCheck: number }[];
  lastImport: { at: string; byName: string | null } | null;
};

export type StaffMember = Omit<Member, 'canViewPassword'>;
export type StaffTeamList = Omit<TeamList, 'members'> & { members: StaffMember[] };
export type RoleBody = { team: string; isHead: boolean; subRole?: string };

export interface AdminCompanyApi {
  overview(date?: string): Promise<Overview>;
  waiting(): Promise<WaitingBoard>;
  performance(days: PerfDays): Promise<Performance>;
  timeline(orderId: string): Promise<OrderTimeline>;
  revenue(period: RevenuePeriod): Promise<RevenueSummary>;
  staffTeam(team: string): Promise<StaffTeamList>;
  setRole(memberId: string, body: RoleBody): Promise<void>;
  removeStaff(memberId: string): Promise<void>;
}

const enc = encodeURIComponent;

export function createAdminCompanyApi(http: Http): AdminCompanyApi {
  return {
    overview: (date) => http.get<Overview>(`/admin/overview${date ? `?date=${enc(date)}` : ''}`),
    waiting: () => http.get<WaitingBoard>('/admin/team-activity/waiting'),
    performance: (days) => http.get<Performance>(`/admin/team-activity/performance?days=${days}`),
    timeline: (orderId) => http.get<OrderTimeline>(`/admin/team-activity/orders/${enc(orderId)}`),
    revenue: async (period) => (await http.get<{ summary: RevenueSummary }>(`/admin/revenue?period=${period}`)).summary,
    async staffTeam(team) {
      const t = await http.get<TeamList>(`/staff/team?team=${enc(team)}`);
      return { ...t, members: t.members.map(({ canViewPassword: _unused, ...m }) => m) };
    },
    async setRole(memberId, body) { await http.put(`/staff/members/${enc(memberId)}`, body); },
    async removeStaff(memberId) { await http.post(`/staff/members/${enc(memberId)}/deactivate`, {}); },
  };
}

/** Demo data, in memory. */
export function createMockAdminCompanyApi(): AdminCompanyApi {
  const wait = () => new Promise((r) => setTimeout(r, 250));
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const today = ago(-5.5).slice(0, 10);
  const teams: Record<string, StaffMember[]> = {
    sales: [
      { id: 's1', name: 'Demo Head', email: '', phone: '9800000001', isHead: true, addedAt: ago(9000), username: 'demo.head', companyAccount: true, roleLabel: 'GTM head' },
      { id: 's2', name: 'Asha Pillai', email: '', phone: '9800000011', isHead: false, addedAt: ago(2000), username: 'asha.gtm', companyAccount: true, subRole: 'lead', roleLabel: 'GTM lead' },
    ],
    operations: [{ id: 's3', name: 'Imran Sheikh', email: 'imran@example.test', phone: '9800000012', isHead: true, addedAt: ago(5000), roleLabel: 'Operations head' }],
  };
  const LABEL: Record<string, string> = { sales: 'GTM', accounts: 'Accounts', procurement: 'Procurement', operations: 'Operations', marketing: 'Marketing', hr: 'HR', developer: 'Developer' };
  const find = (id: string) => {
    for (const [team, rows] of Object.entries(teams)) {
      const m = rows.find((x) => x.id === id);
      if (m) return { team, m };
    }
    throw new ApiError('Staff member not found.', 404);
  };
  return {
    async overview(date) {
      await wait();
      const day = date ?? today;
      const isToday = day === today;
      return {
        generatedAt: new Date().toISOString(), day: { date: day, isToday, monthFrom: `${day.slice(0, 7)}-01`, weekFrom: day },
        today: { paidOrders: 6, paidValue: 48200, gtmOrders: 4, websiteOrders: 2, newConsultations: 1, consultationsReceived: 2, openSupportTickets: 2, salesLinksWaiting: 3 },
        money: {
          awaitingApproval: { n: 2, amount: 12400, pending: 1 }, toPay: { n: 1, amount: 8600, onHold: 1, onHoldAmount: 2100 },
          paidThisMonth: { n: 9, amount: 154000, byTeam: [{ team: 'procurement', label: 'Procurement', n: 7, amount: 140000 }, { team: 'operations', label: 'Operations', n: 2, amount: 14000 }], foreign: [{ currency: 'USD', amount: 220 }] },
          itemRefundsToPay: 1,
        },
        teams: [
          { team: 'sales', label: 'GTM', members: 2, online: isToday ? 1 : null, waiting: 3, overdue: 0, actionsThisWeek: 41, actionsOnDay: 6 },
          { team: 'operations', label: 'Operations', members: 1, online: isToday ? 0 : null, waiting: 2, overdue: 1, actionsThisWeek: 18, actionsOnDay: 2 },
        ],
        people: [
          { id: 's2', name: 'Asha Pillai', teamLabel: 'GTM', role: 'GTM lead', online: isToday ? true : null, actionsThisWeek: 30, actionsOnDay: 5, lastAction: ago(1) },
          { id: 's3', name: 'Imran Sheikh', teamLabel: 'Operations', role: 'Operations head', online: isToday ? false : null, actionsThisWeek: 0, actionsOnDay: 0, lastAction: null },
        ],
        overdue: isToday ? [{ orderId: 'o1', orderNumber: 'AB-24112', customer: 'Kiran', stageLabel: 'Packing', waitingFor: 'Operations', waitingHours: 30 }] : [],
        feed: [{ at: ago(1), who: 'Asha Pillai', team: 'GTM', text: 'Made a quotation', area: 'Sales', link: null }],
      };
    },
    async waiting() {
      await wait();
      return {
        truncated: false, teams: [{ team: 'operations', waiting: 1, overdue: 1 }],
        rows: [{ orderId: 'o1', orderNumber: 'AB-24112', customer: 'Kiran', totalAmount: 6200, source: 'website', seller: null, stage: 'packing', stageLabel: 'Packing', team: 'operations', waitingFor: 'Operations', since: ago(30), waitingHours: 30, limitHours: 24, overdue: true }],
      };
    },
    async performance(days) {
      await wait();
      return {
        days: Number(days), orders: 24, truncated: false, teams: [{ team: 'operations', steps: 20, late: 3, lateShare: 15, medianHours: 6 }],
        people: [{ id: 's3', name: 'Imran Sheikh', team: 'operations', steps: 20, late: 3, lateShare: 15, medianHours: 6 }],
      };
    },
    async timeline(orderId) {
      await wait();
      return {
        orderId, orderNumber: 'AB-24112', customer: 'Kiran', seller: null, status: 'processing', totalAmount: 6200,
        steps: [{ at: ago(30), action: 'stock', label: 'Stock checked', by: 'Demo Staff', byTeam: 'procurement', item: 'Seat cover set', note: null, waited: { ms: 5 * 3_600_000, stage: 'stock', stageLabel: 'Stock check', team: 'procurement', late: false, limitHours: 24 } }],
        waitingNow: [{ stage: 'packing', stageLabel: 'Packing', team: 'operations', waitingFor: 'Operations', since: ago(30) }],
      };
    },
    async revenue(period) {
      await wait();
      return {
        period: { kind: period, label: period === 'fy' ? 'This financial year' : 'All time', startDate: null },
        revenue: {
          total: 1250000, website: { total: 300000, extraCharges: 0, bySource: { web: { total: 200000, count: 40 }, woocommerce: { total: 0, count: 0 }, offline: { total: 100000, count: 12 } } },
          zoho: { total: 900000, exGst: 762700, creditNotes: 12000, unpaid: 40000, count: 110 }, unbilled: { total: 50000, count: 3, needsCheck: { count: 1, total: 4000 } },
        },
        sales: { total: 165, website: { total: 52, delivered: 40, shipped: 8, processing: 4 }, zoho: 110, zohoCancelled: 1, unbilled: 3 },
        zohoMatched: { linked: { count: 20, total: 160000 }, needsCheck: { count: 2, total: 9000 } },
        months: [{ month: today.slice(0, 7), website: 300000, zoho: 900000, unbilled: 50000, total: 1250000, sales: 165, needsCheck: 3 }],
        lastImport: { at: ago(80), byName: 'Demo Admin' },
      };
    },
    async staffTeam(team) {
      await wait();
      return { team: team as StaffTeamList['team'], teamLabel: LABEL[team] ?? team, canManage: true, members: (teams[team] ?? []).map((m) => ({ ...m })), invites: [] };
    },
    async setRole(id, b) {
      await wait();
      const { team, m } = find(id);
      teams[team] = teams[team].filter((x) => x.id !== id);
      const label = LABEL[b.team] ?? b.team;
      teams[b.team] = [...(teams[b.team] ?? []), { ...m, isHead: b.isHead, subRole: b.subRole ?? null, roleLabel: b.isHead ? `${label} head` : b.subRole ? `GTM ${b.subRole}` : 'Member' }];
    },
    async removeStaff(id) { await wait(); const { team } = find(id); teams[team] = teams[team].filter((x) => x.id !== id); },
  };
}
