/**
 * Shapes of /staff/hot-soup/* (Back-end/server/services/hotSoup/board.js).
 * "Hot soup" = any waiting work that sits with a person or team; the longer it
 * is held, the hotter it gets (office time used ÷ its time limit).
 */
export type Heat = 'cool' | 'warm' | 'hot' | 'burning';
export const HEATS: Heat[] = ['burning', 'hot', 'warm', 'cool'];
export type HeatCounts = Record<Heat, number>;

export type SoupItem = {
  key: string;
  subject: string;
  sourceLabel: string;
  stage: string;
  stageLabel: string;
  title: string;
  ref: string;
  team: string;
  owner: { id: string | null; name: string; team: string; source: string };
  enteredAt: string;
  dueAt: string;
  heldMin: number;
  pct: number;
  heat: Heat;
  late: boolean;
  /** Office minutes past its deadline (0 while not late). */
  lateMin?: number;
  hrefAdmin: string;
  hrefTeam: string;
  delayId?: string | null;
  pausedUntil?: string | null;
  lastReason?: { code: string; note: string; nextAt: string | null; at: string; by: string } | null;
};

export type Reason = { code: string; label: string; control: 'inside' | 'outside'; noteRequired: boolean };

export type MySoup = { items: SoupItem[]; counts: HeatCounts; truncated: string[]; summaryAt: number; reasons: Reason[] };

/** A holder group: a person, a whole team (`team:<team>`), `admin_to_act`, or `unassigned`. */
export type Holder = { id: string; name: string; team: string; counts: HeatCounts; total: number; maxPct: number; longestMin: number; longestLateMin?: number };

export type StaffOption = { id: string; name: string; team: string };

export type Board = {
  scope: { team: string | null; admin: boolean };
  totals: HeatCounts;
  byTeam: Record<string, HeatCounts>;
  bySource: Record<string, HeatCounts>;
  hottestHolders: Holder[];
  items: SoupItem[];
  nextCursor: string | null;
  truncated: string[];
  failed: string[];
  /** Items nobody holds (admin: everything; a head: their team). */
  unassigned?: number;
  reasons?: Reason[];
  /** Admin only: active staff an item can be assigned to (never an admin). */
  assignable?: StaffOption[];
};

export type TrendRow = { day: string; subject: string; late: number; stillOpen: number; excused: number };
export type Trend = { days: number; team: string | null; rows: TrendRow[] };

export const SOURCES: Record<string, string> = {
  order: 'Orders',
  task: 'Tasks & job cards',
  meta_lead: 'Meta leads',
  lead: 'Website leads',
  quotation: 'Quotations',
  payment_request: 'Payments & expenses',
  bank_transfer: 'Bank transfers',
  extra_charge: 'Extra charges',
  return: 'Returns & refunds',
  supplier_return: 'Supplier returns',
  leave: 'Leave',
  enquiry: 'Procurement enquiries',
  problem: 'Problems log',
  gst_invoice: 'GST invoices',
  order_installer: 'Installers',
  life_cycle: 'Customer calls',
  order_feedback: 'Customer feedback',
};

export const TEAMS: Record<string, string> = {
  sales: 'GTM', procurement: 'Procurement', accounts: 'Accounts', marketing: 'Marketing',
  operations: 'Operations', developer: 'Developer', hr: 'HR', unassigned: 'Unassigned',
  // Admin-only steps (paying, team-clash leave): a label — admin never holds soup.
  admins: 'Admin to act',
};

/** How an item's holder is named: a person, "<Team> team", "Admin to act", or Unassigned. Never "Admins". */
export function holderLabel(owner: SoupItem['owner']): string {
  // Only an admin can do it (admin-only, or a head-only step with no head): a label, not a holder.
  if (owner.source === 'admin_to_act') return 'Admin to act';
  if (owner.source === 'team') return owner.name || `${TEAMS[owner.team] || owner.team} team`;
  if (!owner.id || owner.source === 'admins' || owner.source === 'unassigned') return 'Unassigned';
  return owner.name || 'Unassigned';
}

/** Card / chip colours per heat. */
export const HEAT_STYLE: Record<Heat, { chip: string; card: string; bar: string; label: string }> = {
  cool: { chip: 'bg-sky-100 text-sky-800', card: 'border-sky-200 bg-sky-50/60', bar: 'bg-sky-400', label: 'Cool' },
  warm: { chip: 'bg-amber-100 text-amber-800', card: 'border-amber-200 bg-amber-50/60', bar: 'bg-amber-400', label: 'Warm' },
  hot: { chip: 'bg-orange-100 text-orange-800', card: 'border-orange-300 bg-orange-50', bar: 'bg-orange-500', label: 'Hot' },
  burning: { chip: 'bg-red-100 text-red-800', card: 'border-red-300 bg-red-50', bar: 'bg-red-600', label: 'Burning' },
};

/** One office day in minutes (8 hours, before and after the 2027-01-01 change). */
const OFFICE_DAY_MIN = 8 * 60;

/** Office minutes → "3h 10m" / "2 days 4h" (one office day = 8 h). */
export function heldFor(min: number): string {
  const m = Math.max(0, Math.round(min));
  const days = Math.floor(m / OFFICE_DAY_MIN);
  const h = Math.floor((m % OFFICE_DAY_MIN) / 60);
  const mm = m % 60;
  if (days) return `${days} day${days === 1 ? '' : 's'}${h ? ` ${h}h` : ''}`;
  if (h) return `${h}h${mm ? ` ${mm}m` : ''}`;
  return `${mm}m`;
}

/** Minutes after midnight → "5:30 pm". */
export function clockLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
