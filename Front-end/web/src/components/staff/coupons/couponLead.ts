import { formatDateTimeIST } from '@/lib/datetime';

/*
  Coupon follow-ups (backend: services/couponFollowUp). A person who took a coupon and did
  not buy is picked by a salesperson and becomes an ordinary lead of theirs.
*/

/** Who is following up one coupon customer. `state` is the server's, never worked out here. */
export type CouponFollowUpState = {
  state: 'free' | 'held' | 'closed' | 'bought';
  kind: 'lead' | 'meta';
  mine: boolean;
  leadId: string | null;
  name: string | null;
  result: string | null;
  noBuyReason: string | null;
  nextAt: string | null;
  overdue: boolean;
  closedReason: string | null;
};
export type CouponStage = { key: 'took' | 'cart' | 'checkout'; at: string | null };
export type PickAnswer = { success: boolean; outcome: string; message?: string; followUp: CouponFollowUpState };

/** The coupon on a lead (teamLeadService rowOf). */
export type LeadCoupon = {
  kind: 'qr' | 'gift';
  code: string;
  status: 'unused' | 'waiting' | 'used' | 'returned' | 'expired' | 'stopped';
  expiresAt: string | null;
  minOrder: number;
  stage: CouponStage;
  order: { id: string; number: string; total: number } | null;
  noBuyReason: { key: string; label: string } | null;
  reasons: { key: string; label: string; needsNote: boolean }[];
};

/** How far they got, in words that claim no more than we record: a cart shows only what is in it now. */
export function stageText(s: CouponStage): string {
  if (s.key === 'cart') return 'Coupon is in their cart now, no order yet';
  if (s.key === 'checkout') return `Placed an order with it${s.at ? ` on ${formatDateTimeIST(s.at)}` : ''}`;
  return 'Took the coupon, no order with it';
}

export const followUpHref = (f: CouponFollowUpState) =>
  `${f.kind === 'meta' ? '/team/meta-leads' : '/team/leads'}?open=${encodeURIComponent(f.leadId ?? '')}`;
