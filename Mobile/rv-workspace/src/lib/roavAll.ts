/**
 * Everyone's Roav Points (RV web: /team/roav-points/all — components/incentives
 * RoavPointsEntries + RoavPointsMonth readOnly), in the web's words. Pure,
 * tested in tests/roavAll.test.ts. Every figure printed is the server's: the
 * totals are over the whole filter and are never added up from the rows on screen.
 */
import { istDate, istMonth } from './dates';

export type EntryFilters = { from: string; to: string; person: string; status: '' | 'earned' | 'reversed' };

type RowInputs = {
  valueExGst?: number; discountPercent?: number; discountKeep?: number; specialSourcing?: boolean;
  isB2B?: boolean; label?: string; quantity?: number; landedLate?: boolean; earnMonth?: string; customerName?: string; stars?: number;
};
export type LedgerRow = {
  _id: string;
  type: 'earn' | 'reverse';
  orderNumber: string;
  component: string;
  points: number;
  reason: string | null;
  eventAt: string;
  month?: string;
  inputs?: RowInputs;
};
export type IncentiveEntry = LedgerRow & {
  status: 'earned' | 'reversed';
  month: string;
  monthStatus: 'open' | 'locked' | 'approved';
  person: { earnerKey: string; name: string };
  order: string | null;
};
export type EntriesTotals = {
  from: string;
  to: string;
  totals: { entries: number; points: number; earnedPoints: number; reversedPoints: number; orders: number; orderValue: number };
  byPerson: { earnerKey: string; name: string; points: number; earnedPoints: number; reversedPoints: number; entries: number; orders: number }[];
  people: { earnerKey: string; name: string }[];
};
export type Statement = {
  earnerKey: string;
  name: string;
  orders: number;
  returnedOrders: number;
  ratingCount: number;
  ratingAvg: number | null;
  ledgerPoints: number;
  returnFactor: number;
  ratingFactor: number;
  finalPoints: number;
  slab: string | null;
  payout: number;
  next?: { name: string; minPoints?: number; pointsToGo: number } | null;
};
export type MonthView = {
  month: string;
  status: 'open' | 'locked' | 'approved';
  rulesVersion: number;
  statements: Statement[];
  champion: { name: string; finalPoints: number; payout: number } | null;
  history: { action: string; at: string; byName: string; reason?: string }[];
  totalPayout: number;
};

/** RV web defaultEntryFilters: the 1st of this month (IST) to today, everyone, every status. */
export function defaultEntryFilters(now: Date | number = Date.now()): EntryFilters {
  return { from: `${istMonth(now)}-01`, to: istDate(now), person: '', status: '' };
}

/** RV web entryQuery: the query string for the all-entries endpoints (empty filters left out). */
export function entryQuery(f: EntryFilters, cursor: string | null = null): string {
  const enc = encodeURIComponent;
  let q = `from=${enc(f.from)}&to=${enc(f.to)}`;
  if (f.person) q += `&person=${enc(f.person)}`;
  if (f.status) q += `&status=${f.status}`;
  if (cursor) q += `&cursor=${enc(cursor)}`;
  return q;
}

const REVERSED: Record<string, string> = {
  return: 'returned', refund: 'refunded', cancel: 'cancelled', recompute: 'recalculated',
  extra_void: 'entry voided', extra_edit: 'entry edited', extra_refund: 'money going back to the customer',
  review_adjust: 'points lowered', review_unverified: 'unverified',
};

/** RV web describeRow: what a ledger row was for, in plain words. */
export function describeRow(r: Pick<LedgerRow, 'type' | 'component' | 'reason' | 'inputs'>): string {
  const what = r.component === 'core' ? 'Order value'
    : r.component === 'order' ? 'Paid order bonus'
      : r.component === 'extra' ? 'Extra money received'
        : r.component === 'review' ? 'Google review bonus'
          : r.component.startsWith('bonus:') ? (r.inputs?.label || 'Priority product') : r.component;
  if (r.type === 'earn') return what;
  return `${what} — ${REVERSED[r.reason || ''] || 'reversed'}`;
}

const two = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
/** Points with up to 2 decimals (the entries list). */
export const pts2 = (n: number) => two.format(n);
/** Whole points (the month statements — RV web `points`). */
export const pts = (n: number) => whole.format(Math.round(n));
export const signedPts = (n: number) => `${n > 0 ? '+' : ''}${pts2(n)} pts`;

/** The word beside an entry's month. */
export const ENTRY_MONTH_STATUS: Record<string, string> = { open: 'estimate', locked: 'locked', approved: 'approved' };

/** RV web STATUS_TEXT, read-only wording for a locked month. */
export const MONTH_STATUS_TEXT: Record<string, string> = {
  open: 'Open — points still coming in',
  locked: 'Locked — waiting for admin approval',
  approved: 'Approved — ready for payroll',
};

/** "returns ×0.9, rating ×1.1" or "—". */
export function factorsText(s: Pick<Statement, 'returnFactor' | 'ratingFactor'>): string {
  return [s.returnFactor !== 1 ? `returns ×${s.returnFactor}` : null, s.ratingFactor !== 1 ? `rating ×${s.ratingFactor}` : null].filter(Boolean).join(', ') || '—';
}

/** The small notes on a statement's order row. */
export function rowNotes(r: Pick<LedgerRow, 'inputs'>): string {
  const i = r.inputs;
  return [
    i?.discountPercent != null ? `discount ${i.discountPercent.toFixed(2)}% (keeps ${Math.round((i.discountKeep ?? 1) * 100)}%)` : null,
    i?.isB2B ? 'B2B' : null,
    i?.specialSourcing ? 'special sourcing 75%' : null,
    i?.landedLate ? 'paid after month lock' : null,
  ].filter(Boolean).join(', ');
}
