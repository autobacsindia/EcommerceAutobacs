/**
 * Coupon follow-ups (server services/couponFollowUp): someone who took a coupon and did not
 * buy is picked by a salesperson and becomes an ordinary lead of theirs. The same words as
 * RV web (components/staff/coupons). Pure, tested; every state comes from the server.
 */
import { formatWhen } from './dates';
import { rupees } from './format';

export type CouponFollowUp = {
  state: 'free' | 'held' | 'closed' | 'bought'; kind: 'lead' | 'meta'; mine: boolean; leadId: string | null;
  name: string | null; result: string | null; noBuyReason: string | null; nextAt: string | null; overdue: boolean; closedReason: string | null;
};
/** `message` is set when the pick did not land (someone was quicker, closed, bought). */
export type CouponPick = { outcome: string; message?: string; followUp: CouponFollowUp };
export type CouponStage = { key: 'took' | 'cart' | 'checkout'; at: string | null };
export type NoBuyReason = { key: string; label: string; needsNote: boolean };
export type LeadCoupon = {
  kind: 'qr' | 'gift'; code: string; status: 'unused' | 'waiting' | 'used' | 'returned' | 'expired' | 'stopped';
  expiresAt: string | null; minOrder: number; stage: CouponStage; order: { id: string; number: string; total: number } | null;
  noBuyReason: { key: string; label: string } | null; reasons: NoBuyReason[];
};

export const PEOPLE_SHOWS = [
  { value: 'to_follow_up', label: 'Not bought, nobody following up', empty: 'Nobody is waiting for a follow-up' },
  { value: 'following', label: 'Being followed up', empty: 'Nobody is being followed up yet' },
  { value: 'bought', label: 'Bought', empty: 'Nobody has bought yet' },
  { value: '', label: 'Everyone', empty: 'Nobody has registered yet' },
] as const;

/** Says no more than we record: a cart shows only what is in it now. */
export function stageText(s: CouponStage): string {
  if (s.key === 'cart') return 'Coupon is in their cart now, no order yet';
  if (s.key === 'checkout') return `Placed an order with it${s.at ? ` on ${formatWhen(s.at)}` : ''}`;
  return 'Took the coupon, no order with it';
}

export function whoText(f: CouponFollowUp): string {
  if (f.state === 'held') return f.mine ? 'You are following up' : `${f.name || 'Someone'} is following up`;
  if (f.state === 'closed') return `Follow-up closed${f.closedReason ? `: ${f.closedReason}` : ''}`;
  return f.state === 'bought' ? 'Bought' : 'Nobody is following up yet';
}

export const lastText = (f: CouponFollowUp) =>
  (f.state === 'bought' ? '' : [f.result && `Last result: ${f.result}`, f.noBuyReason && `Why not bought: ${f.noBuyReason}`].filter(Boolean).join(' · '));

/** Someone else is on it: show the number to read, not a button to ring over them. */
export const heldByOther = (f: CouponFollowUp | null | undefined) => f?.state === 'held' && !f.mine;

export function couponLines(c: LeadCoupon): string[] {
  const state = c.status === 'used' ? 'Bought with it' : c.status === 'returned' ? 'Bought with it, then cancelled or refunded'
    : c.status === 'waiting' ? 'Order placed, not paid' : stageText(c.stage);
  const valid = c.status === 'stopped' ? 'Switched off' : c.expiresAt ? `${c.status === 'expired' ? 'Expired' : 'Valid until'} ${formatWhen(c.expiresAt)}` : 'No expiry';
  return [
    `${state}${c.order ? ` · ${c.order.number} · ${rupees(c.order.total)}` : ''}`,
    `${valid}${c.minOrder > 0 ? ` · for orders of ${rupees(c.minOrder)} or more` : ''}`,
    ...(c.noBuyReason ? [`Why not bought: ${c.noBuyReason.label}`] : []),
  ];
}
