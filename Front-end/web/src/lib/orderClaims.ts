/**
 * Order claims — a GTM seller says "I handled this website order". Shared types and
 * plain words for the seller's screen and the marketing head / admin queue. Every rule
 * and every point is the server's (services/orderClaimService.js).
 */
export type ClaimStatus = 'waiting' | 'approved' | 'rejected';
export type ClaimFilter = ClaimStatus | 'all';

export interface ClaimOrder {
  id: string;
  orderNumber: string;
  date: string;
  totalAmount: number;
  status: string;
  paymentStatus: string;
  customer: string;
  city: string;
  items: string[];
  /** Why it cannot be credited right now; null when it can. */
  block: { code: string; text: string } | null;
}
/** An order the decider may link, with the points it would give. */
export interface ClaimOrderOption extends ClaimOrder {
  phoneMatches: boolean;
  estimate: { points: number; paymentChecked: boolean } | null;
}

export interface OrderClaim {
  id: string;
  status: ClaimStatus;
  submittedBy: { id: string; name: string };
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  orderRef: string;
  note: string;
  reason: string;
  decidedByName: string;
  decidedAt: string | null;
  createdAt: string;
  order: ClaimOrder | null;
  /** Points now, after any refund. null = not counted yet. */
  points: number | null;
  /** Approved, then "Sold by" was changed to this person. */
  movedTo: string | null;
  alsoClaimedBy?: string[];
}
export interface ClaimPage { claims: OrderClaim[]; nextCursor: string | null; waitingCount?: number }
export interface ClaimMatch { by: 'order' | 'phone' | null; orders: ClaimOrder[] }

export interface ClaimForm { customerName: string; customerPhone: string; customerEmail: string; orderRef: string; note: string }
export const EMPTY_CLAIM: ClaimForm = { customerName: '', customerPhone: '', customerEmail: '', orderRef: '', note: '' };
/** Every field is optional; only a completely empty form is stopped. */
export const isEmptyClaim = (f: ClaimForm) => Object.values(f).every((v) => !v.trim());

/** Made once per form (a 24-character id with the time first), so a retry is the same claim. */
export function newClaimId(now = Date.now()): string {
  const rest = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  return Math.floor(now / 1000).toString(16).padStart(8, '0') + rest;
}

export const CLAIM_STATUS: Record<ClaimStatus, { text: string; cls: string }> = {
  waiting: { text: 'Waiting for approval', cls: 'bg-amber-50 text-amber-800' },
  approved: { text: 'Approved', cls: 'bg-green-50 text-green-700' },
  rejected: { text: 'Rejected', cls: 'bg-red-50 text-red-700' },
};

export const rupees = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const pointsText = (n: number) => `${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} points`;
