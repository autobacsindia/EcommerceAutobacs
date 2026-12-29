/**
 * Order claims (RV web /team/order-claims): a GTM seller says "I handled this website
 * order"; the marketing head approves or rejects it. Every rule and every point is the
 * server's (services/orderClaimService.js). Pure, tested.
 */
export type ClaimStatus = 'waiting' | 'approved' | 'rejected';
export type ClaimFilter = ClaimStatus | 'all';
export type ClaimOrder = {
  id: string; orderNumber: string; date: string; totalAmount: number; customer: string; city: string; items: string[];
  /** Why it cannot be credited right now; null when it can. */
  block: { code: string; text: string } | null;
};
export type ClaimOrderOption = ClaimOrder & { phoneMatches: boolean; estimate: { points: number; paymentChecked: boolean } | null };
export type OrderClaim = {
  id: string; status: ClaimStatus; submittedBy: { id: string; name: string };
  customerName: string; customerPhone: string; customerEmail: string; orderRef: string; note: string;
  reason: string; decidedByName: string; createdAt: string; order: ClaimOrder | null;
  /** Points now, after any refund. null = not counted yet. */
  points: number | null;
  /** Approved, then "Sold by" was changed to this person. */
  movedTo: string | null;
  alsoClaimedBy?: string[];
};
export type ClaimPage = { claims: OrderClaim[]; nextCursor: string | null; waitingCount?: number };
export type ClaimForm = { customerName: string; customerPhone: string; customerEmail: string; orderRef: string; note: string };

export const EMPTY_CLAIM: ClaimForm = { customerName: '', customerPhone: '', customerEmail: '', orderRef: '', note: '' };
/** Every field is optional; only a completely empty form is stopped. */
export const isEmptyClaim = (f: ClaimForm) => Object.values(f).every((v) => !v.trim());

/** One per form (24 characters, the time first), so a retry on a weak signal is the same claim. */
export function newClaimId(now = Date.now()): string {
  const rest = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return Math.floor(now / 1000).toString(16).padStart(8, '0') + rest;
}

const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
export const pointsText = (n: number) => `${num.format(n)} points`;

/** What approving this order would give, in words. */
export function estimateText(o: ClaimOrderOption): string {
  if (!o.estimate) return '';
  if (!o.estimate.paymentChecked) return 'No points yet: the payment records do not cover this order.';
  return o.estimate.points > 0 ? `Gives ${pointsText(o.estimate.points)}` : 'Gives no points under the current rules.';
}

/** The order to approve: the one tapped, or the only one there is. Never a blocked one. */
export function pickedOrder(list: ClaimOrderOption[], chosen: string | null): ClaimOrderOption | null {
  const open = list.filter((o) => !o.block);
  return open.find((o) => o.id === chosen) ?? (open.length === 1 && list.length === 1 ? open[0] : null);
}
