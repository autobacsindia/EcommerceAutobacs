/**
 * Roav Points (sales incentives) — types and small helpers shared by the admin
 * screen, the champion banner and the sales board. All figures are computed
 * by the server (backend services/incentives/); nothing here does money maths.
 */
export interface Slab { name: string; minPoints: number; ratePerPoint: number }
export interface NextSlab { name: string; minPoints: number; pointsToGo: number }

export interface Statement {
  earnerKey: string;
  name: string;
  orders: number;
  returnedOrders: number;
  ratingCount: number;
  ratingAvg: number | null;
  ledgerPoints: number;
  returnRate: number;
  returnFactor: number;
  ratingFactor: number;
  finalPoints: number;
  slab: string | null;
  ratePerPoint: number;
  payoutPaise: number;
  payout: number;
  multipliersDropped?: boolean;
  next?: NextSlab | null;
}

export interface MonthHistory { action: 'locked' | 'approved' | 'reopened'; at: string; byName: string; reason?: string }

export interface MonthView {
  month: string;
  status: 'open' | 'locked' | 'approved';
  rulesVersion: number;
  statements: Statement[];
  champion: Champion | null;
  history: MonthHistory[];
  totalPayout: number;
  lockedAt?: string;
  approvedAt?: string;
}

export interface Champion {
  month: string;
  name: string;
  finalPoints: number;
  payout: number;
  slab: string | null;
  ratingAvg: number | null;
  showBanner: boolean;
}

export interface LedgerRow {
  _id: string;
  type: 'earn' | 'reverse';
  orderNumber: string;
  component: string;
  points: number;
  reason: string | null;
  eventAt: string;
  month?: string;
  earnerName?: string;
  inputs?: {
    valueExGst?: number; discountPercent?: number; discountKeep?: number; specialSourcing?: boolean;
    isB2B?: boolean; label?: string; quantity?: number; landedLate?: boolean;
  };
}

/** GET /incentives/me — my month (snapshot once the month is closed). */
export interface MyMonth {
  month: string;
  status: 'open' | 'locked' | 'approved';
  rulesVersion: number;
  statement: Statement | null;
  points: number;
  slab: string | null;
  payout: number;
  next: NextSlab | null;
  slabs: Slab[];
  policy: {
    rating: Rules['rating'];
    returnRateThresholdPercent: number;
    returnPenaltyMultiplier: number;
    perOrderBonus: number;
    perOrderBonusMinValue: number;
    /** Absent while an older API is still live. */
    discountKeep?: Rules['discountKeep'];
    returnWindowDays?: number;
  };
  bonusOrders: number;
  ratingsExcluded: number;
}

/** Sales that reach a level: one more order, or more orders like the one entered. `null` = not reachable. */
export interface SalesNeeded { oneOrder: number | null; sameOrders: { count: number; total: number } | null }

export interface Standing {
  points: number;
  ledgerPoints: number;
  slab: string | null;
  ratePerPoint: number;
  payout: number;
  returnRate: number;
  returnFactor: number;
  ratingFactor: number;
  next: (NextSlab & { sales: SalesNeeded }) | null;
}

/** GET /incentives/me/calculator — an estimate; amounts are with or without GST, as asked. */
export interface PointsEstimate {
  month: string;
  /** What every "sales needed" amount assumes: GST basis, and whether a discount or other detail is in it. */
  includesGst: boolean;
  usesDetails: boolean;
  current: Standing;
  calculation: {
    amount: number; includesGst: boolean; billed: number; gst: number; valueExGst: number; pointsPerRupee: number;
    portions: { from: number; to: number; multiplier: number; points: number }[];
    valuePoints: number; discountPercent: number; discountKeep: number; specialSourcing: boolean; sourcingKeep: number; isB2B: boolean;
    corePoints: number; orderBonus: number; priorityPoints: number; total: number;
  } | null;
  after: Standing | null;
  levels: (Slab & { pointsToGo: number; sales: SalesNeeded | null })[];
  options: {
    gstRate: number; maxAmount: number; discountKeep: Rules['discountKeep']; specialSourcingKeep: number;
    perOrderBonus: number; perOrderBonusMinValue: number; b2bDealerDiscountPercent: number;
    priority: { key: string; label: string; b2c: number; b2b: number }[];
  };
  policy: { rating: Rules['rating']; returnRateThresholdPercent: number; returnPenaltyMultiplier: number; returnWindowDays: number };
}

export interface MyOrderLine {
  _id: string;
  type: 'earn' | 'reverse';
  component: string;
  points: number;
  reason: string | null;
  eventAt: string;
  rev?: number;
  label?: string;
  quantity?: number;
  fraction?: number;
  earnMonth?: string;
  landedLate?: boolean;
}

export type MyOrderStatus = 'counted' | 'partly_reversed' | 'reversed' | 'pending';

export interface MyOrder {
  order: string;
  orderNumber: string;
  date: string | null;
  customerName: string;
  valueExGst: number | null;
  discountPercent: number | null;
  discountKeep: number | null;
  portions: { from: number; to: number; multiplier: number }[];
  specialSourcing: boolean;
  sourcingKeep: number | null;
  isB2B: boolean;
  basePoints: number;
  bonusPoints: number;
  points: number;
  status: MyOrderStatus;
  rating: { stars: number; comment: string; counted: boolean } | null;
  lines: MyOrderLine[];
}

export interface MyPendingOrder { order: string; orderNumber: string; date: string; customerName: string; status: 'pending' }

export interface MyOrdersPage { orders: MyOrder[]; nextCursor: string | null; pending: MyPendingOrder[]; ratingDetails: boolean }

/**
 * GET /incentives/me/totals — my month's totals over ALL my orders (every page),
 * summed by the server. `points` is before the return/rating multipliers.
 */
export interface MyTotals {
  points: number;
  bonusPoints: number;
  reviewPoints: number;
  reversedPoints: number;
  /** Orders still counted (net points above zero). */
  orders: number;
  reversedOrders: number;
  /** Value ex-GST of the counted orders, each order once. */
  orderValue: number;
  /** Paid orders waiting for the payment check (no points yet). */
  pendingOrders: number;
  pendingCapped: boolean;
}

/** GET /incentives/team/points — each active GTM member's points; no rupees, no orders. */
export interface TeamPoints {
  month: string;
  status: 'open' | 'locked' | 'approved';
  /** level … salesValue: absent from an older server. level null = below the first level. */
  people: { name: string; role: string; points: number; isMe: boolean; level?: string | null; sales?: number; salesValue?: number }[];
  totalPoints: number;
  totalSales?: number;
  totalSalesValue?: number;
}

/** Admin + Accounts: the all-entries list filters (dates are IST days, `to` inclusive). */
export interface EntryFilters { from: string; to: string; person: string; status: '' | 'earned' | 'reversed' }

/** GET /incentives/entries — one ledger entry, anyone's. */
export interface IncentiveEntry {
  _id: string;
  type: 'earn' | 'reverse';
  status: 'earned' | 'reversed';
  month: string;
  monthStatus: 'open' | 'locked' | 'approved';
  person: { earnerKey: string; name: string };
  order: string | null;
  orderNumber: string;
  component: string;
  points: number;
  reason: string | null;
  eventAt: string;
  inputs?: LedgerRow['inputs'] & { earnMonth?: string; customerName?: string; stars?: number };
}

export interface EntriesPage { entries: IncentiveEntry[]; nextCursor: string | null }

/** GET /incentives/entries/totals — over the whole filter, not one page. */
export interface EntriesTotals {
  from: string;
  to: string;
  totals: { entries: number; points: number; earnedPoints: number; reversedPoints: number; orders: number; orderValue: number };
  byPerson: { earnerKey: string; name: string; points: number; earnedPoints: number; reversedPoints: number; entries: number; orders: number }[];
  /** Everyone with entries in the date range (the person picker). */
  people: { earnerKey: string; name: string }[];
}

/** Query string for the all-entries endpoints (empty filters left out). */
export function entryQuery(f: EntryFilters, cursor: string | null = null): string {
  const q = new URLSearchParams({ from: f.from, to: f.to });
  if (f.person) q.set('person', f.person);
  if (f.status) q.set('status', f.status);
  if (cursor) q.set('cursor', cursor);
  return q.toString();
}

/** Today in IST as 'YYYY-MM-DD'. */
export function todayIST(now = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export interface MyRatings {
  visible: boolean;
  ratings: { orderNumber: string; customerName: string; stars: number; comment: string; at: string; counted: boolean }[];
}

export interface Rules {
  basePointsPerRupee: number;
  gstRate: number;
  brackets: { upTo: number | null; multiplier: number }[];
  discountKeep: { maxPercent: number | null; keep: number }[];
  discountTolerancePercent: number;
  b2bDealerDiscountPercent: number;
  specialSourcingKeep: number;
  perOrderBonus: number;
  perOrderBonusMinValue: number;
  priorityProducts: { key: string; label: string; productIds: string[]; b2c: number; b2b: number }[];
  returnWindowDays: number;
  returnRateThresholdPercent: number;
  returnPenaltyMultiplier: number;
  rating: { minCount: number; highAvg: number; highMultiplier: number; lowAvg: number; lowMultiplier: number };
  slabs: Slab[];
  multiplierSlabCap: string | null;
  championBannerDays: number;
  /** Google review bonus. Absent on rule versions saved before it existed (the server then uses the defaults). */
  googleReview?: { maxPoints: number; suggestedByStars: number[] };
}

export const GOOGLE_REVIEW_DEFAULTS = { maxPoints: 100, suggestedByStars: [0, 0, 0, 30, 50] };

export interface RuleVersion { version: number; effectiveFrom: string; note: string; createdByName: string; createdAt: string; rules: Rules }

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
/** The current IST month, 'YYYY-MM'. */
export function currentMonthIST(now = new Date()): string {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
/** How far `points` is from the level it is in (`from`) to the next one (`to`), 0–100. */
export const levelProgress = (points: number, from: number, to: number | null) =>
  (to === null ? 100 : Math.max(0, Math.min(100, ((points - from) / (to - from)) * 100)));

export const points = (n: number) => Math.round(n).toLocaleString('en-IN');
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** ₹4,58,849 — a sales total, no paise. */
export const wholeRupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
/** "5 sales · ₹4,58,849" */
export const salesText = (count: number, value: number) => `${count} ${count === 1 ? 'sale' : 'sales'} · ${wholeRupees(value)}`;

/** What a ledger row was for, in plain words. */
export function describeRow(r: LedgerRow): string {
  const what = r.component === 'core' ? 'Order value'
    : r.component === 'order' ? 'Paid order bonus'
      : r.component === 'extra' ? 'Extra money received'
      : r.component === 'review' ? 'Google review bonus'
        : r.component.startsWith('bonus:') ? (r.inputs?.label || 'Priority product') : r.component;
  if (r.type === 'earn') return what;
  const why = {
    return: 'returned', refund: 'refunded', cancel: 'cancelled', recompute: 'recalculated',
    extra_void: 'entry voided', extra_edit: 'entry edited', extra_before_start: 'paid before Roav Points started', extra_refund: 'money going back to the customer', product_changed: 'changed to a cheaper product',
    review_adjust: 'points lowered', review_unverified: 'unverified',
  }[r.reason || ''] || 'reversed';
  return `${what} — ${why}`;
}

/** What a line on "My Roav Points" was for, in plain words. */
export function describeMyLine(l: MyOrderLine, month?: string): string {
  const what = l.component === 'core' ? 'Order value'
    : l.component === 'order' ? 'Paid order bonus'
      : l.component === 'extra' ? 'Extra money received'
      : l.component.startsWith('bonus:') ? (l.label || 'Priority product') : l.component;
  if (l.type === 'earn') return l.rev ? `${what} (recalculated)` : what;
  const why: Record<string, string> = {
    return: 'returned', refund: 'refunded', cancel: 'cancelled', recompute: 'recalculated (seller or sourcing changed)',
    extra_void: 'entry voided', extra_edit: 'entry edited', extra_before_start: 'paid before Roav Points started', extra_refund: 'money going back to the customer', product_changed: 'changed to a cheaper product',
  };
  // A reversal landing in a later month says which month the points were earned in.
  const late = l.earnMonth && l.earnMonth !== month ? ` — from ${monthLabel(l.earnMonth)}` : '';
  return `${what} — ${why[l.reason || ''] || 'reversed'}${late}`;
}

/** The rating multiplier, in plain words, from the month's counted ratings. */
export function ratingStatus(count: number, avg: number | null, rule: Rules['rating']): { label: string; factor: number } {
  if (count < rule.minCount) {
    return { label: `${count} of ${rule.minCount} ratings needed — no change yet`, factor: 1 };
  }
  if (avg != null && avg >= rule.highAvg) return { label: `Average ${avg}★ — bonus ×${rule.highMultiplier}`, factor: rule.highMultiplier };
  if (avg != null && avg < rule.lowAvg) return { label: `Average ${avg}★ — reduced ×${rule.lowMultiplier}`, factor: rule.lowMultiplier };
  return { label: `Average ${avg ?? '—'}★ — no change`, factor: 1 };
}
