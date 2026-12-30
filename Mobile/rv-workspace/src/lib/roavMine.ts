/**
 * My Roav Points in words (RV web components/incentives/MyRoavPoints.tsx and
 * lib/incentives.ts). Every point, multiplier and rupee printed is the server's.
 * Pure, tested in tests/roavMine.test.ts.
 */
import type { PointsPolicy, RoavLine, RoavOrder, RoavOrderPage, RoavPoints, RoavReviewRow, RoavTotals } from '../api/teams';
import type { Tone } from '../ui';
import { formatMonth } from './dates';
import { rupees } from './format';

export const ORDER_STATUS: Record<string, { label: string; tone: Tone }> = {
  counted: { label: 'Counted', tone: 'ok' },
  partly_reversed: { label: 'Partly reversed', tone: 'warn' },
  reversed: { label: 'Reversed', tone: 'bad' },
  pending: { label: 'Waiting for payment check', tone: 'grey' },
};

const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
export const pts = (n: number): string => num.format(n);
export const signed = (n: number): string => (n > 0 ? `+${pts(n)}` : pts(n));
const percent = (keep: number) => `${Math.round(keep * 100)}%`;
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function returnsLine(s: RoavPoints['statement']): string {
  if (!s) return 'No orders yet';
  const rate = Math.round(s.returnRate * 10) / 10; // the server sends a percentage
  return `${s.returnedOrders} of ${many(s.orders, 'order')} returned (${rate}%): ${s.returnFactor === 1 ? 'no reduction' : `points ×${s.returnFactor}`}`;
}
export const returnsRule = (p: PointsPolicy): string => `Above ${p.returnRateThresholdPercent}% returns, points are multiplied by ×${p.returnPenaltyMultiplier}.`;

/** What this month's ratings do to the points. */
export function ratingLine(s: RoavPoints['statement'], rule: PointsPolicy['rating']): string {
  const count = s?.ratingCount ?? 0;
  const avg = s?.ratingAvg ?? null;
  const said = count < rule.minCount ? `${count} of ${rule.minCount} ratings needed, no change yet`
    : avg != null && avg >= rule.highAvg ? `Average ${avg}: bonus ×${rule.highMultiplier}`
      : avg != null && avg < rule.lowAvg ? `Average ${avg}: reduced ×${rule.lowMultiplier}`
        : `Average ${avg ?? '—'}: no change`;
  return s && s.ratingFactor !== 1 ? `${said}. Applied ×${s.ratingFactor}` : said;
}
export const ratingRule = ({ rating: r }: PointsPolicy): string =>
  `With ${r.minCount} or more ratings: average ${r.highAvg} stars or more ×${r.highMultiplier}, below ${r.lowAvg} ×${r.lowMultiplier}.`;

export const ratingsCounted = (s: RoavPoints['statement']): string =>
  (s?.ratingCount ? `${many(s.ratingCount, 'rating')}, average ${s.ratingAvg}` : 'No ratings counted yet.');

export function reviewRowText(r: RoavReviewRow, month: string): string {
  const what = r.type === 'reverse' || r.reason
    ? { review_adjust: 'points changed', review_unverified: 'unverified' }[r.reason ?? ''] ?? 'reversed' : '';
  return [
    `Google review bonus${what ? `: ${what}` : ''}`, r.customerName, r.stars ? `${r.stars} stars` : '',
    r.earnMonth && r.earnMonth !== month ? `from ${formatMonth(r.earnMonth)}` : '',
  ].filter(Boolean).join(' · ');
}

const WHY: Record<string, string> = {
  return: 'returned', refund: 'refunded', cancel: 'cancelled', recompute: 'recalculated (seller or sourcing changed)',
  extra_void: 'entry voided', extra_edit: 'entry edited', extra_before_start: 'paid before Roav Points started',
  extra_refund: 'money going back to the customer', product_changed: 'changed to a cheaper product',
};
/** What one line behind an order was for. */
export function lineText(l: RoavLine, month: string): string {
  const what = l.component === 'core' ? 'Order value'
    : l.component === 'order' ? 'Paid order bonus'
      : l.component === 'extra' ? 'Extra money received'
        : l.component.startsWith('bonus:') ? l.label || 'Priority product' : l.component;
  const late = l.landedLate ? ' · paid after month close' : '';
  if (l.type === 'earn') return `${what}${l.rev ? ' (recalculated)' : ''}${late}`;
  const from = l.earnMonth && l.earnMonth !== month ? `, from ${formatMonth(l.earnMonth)}` : '';
  return `${what}: ${WHY[l.reason ?? ''] ?? 'reversed'}${from}${late}`;
}

/** Value, discount and what it keeps, B2B, special sourcing. */
export const orderFacts = (o: RoavOrder): string => [
  o.valueExGst != null ? `${rupees(o.valueExGst)} before GST` : '',
  o.discountPercent != null ? `${o.discountPercent.toFixed(2)}% off (keeps ${percent(o.discountKeep ?? 1)})` : '',
  o.isB2B ? 'B2B' : '',
  o.specialSourcing ? `Special sourcing (keeps ${percent(o.sourcingKeep ?? 0.75)})` : '',
].filter(Boolean).join(' · ');

export const orderSplit = (o: RoavOrder): string =>
  (o.basePoints == null ? '' : `${pts(o.basePoints)} points${o.bonusPoints ? `, ${signed(o.bonusPoints)} bonus` : ''}`);

export const portionsLine = (o: RoavOrder): string =>
  (o.portions?.some((p) => p.multiplier !== 1) ? `Invoice multipliers: ${o.portions.map((p) => `${rupees(p.from)} to ${rupees(p.to)} ×${p.multiplier}`).join(', ')}` : '');

/** The month over ALL my orders, summed by the server. */
export function totalsLines(t: RoavTotals): string[] {
  return [
    `${pts(t.points)} points before multipliers · ${many(t.orders, 'order')} · ${rupees(t.orderValue)} before GST`,
    t.pendingOrders > 0 ? `${t.pendingOrders}${t.pendingCapped ? '+' : ''} order${t.pendingOrders === 1 ? '' : 's'} waiting for the payment check (no points yet)` : '',
    t.reversedOrders > 0 ? `${t.reversedOrders} reversed (${pts(t.reversedPoints)} points)` : '',
    t.reviewPoints !== 0 ? `Includes ${pts(t.reviewPoints)} points Google review bonus` : '',
  ].filter(Boolean);
}

export type OrderRow = { kind: 'pending'; o: NonNullable<RoavOrderPage['pending']>[number] } | { kind: 'order'; o: RoavOrder; showRating: boolean };
/** Orders waiting for the payment check first, then the ones with points. A waiting order that comes with several pages shows once. */
export function orderRows(pages: RoavOrderPage[]): OrderRow[] {
  const seen = new Set<string>();
  const waiting = pages.flatMap((p) => p.pending ?? []).filter((p) => !seen.has(p.order) && !!seen.add(p.order));
  return [
    ...waiting.map((o) => ({ kind: 'pending' as const, o })),
    ...pages.flatMap((p) => p.orders.map((o) => ({ kind: 'order' as const, o, showRating: !!p.ratingDetails }))),
  ];
}
