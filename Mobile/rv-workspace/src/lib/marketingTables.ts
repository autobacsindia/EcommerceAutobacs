/**
 * The marketing panel's two tables on the phone — Leads and Orders —
 * in RV web's words (lib/leads.ts labels, admin/orders/page.tsx row). Pure,
 * tested in tests/marketingTables.test.ts. Every amount printed is the server's
 * own figure; nothing is added up here.
 */
import { rupees } from './format';

export type LeadAssignment = 'unassigned' | 'all';
export type LeadBucket = 'active' | 'nurture' | 'all';

export type SiteLeadRow = {
  _id: string;
  name?: string;
  phone?: string | null;
  email?: string | null;
  sources?: { type: string }[];
  primarySource?: string;
  status: string;
  assignedRep?: { _id: string; name?: string } | null;
  lastContactedAt?: string | null;
  nextFollowUpAt?: string | null;
  leadScore?: number;
  hasPurchased?: boolean;
  reopenCount?: number;
  createdAt: string;
};

export type SiteOrderRow = {
  _id: string;
  orderNumber: string;
  createdAt: string;
  paidAt?: string | null;
  status: string;
  paymentStatus?: string;
  source?: string;
  salesUser?: { _id: string; name?: string } | null;
  cancelledBy?: string;
  totalAmount: number;
  gatewayOffer?: { discount?: number; amountPaid?: number } | null;
  extras?: { added: number; totalToCollect: number; balanceDue: number } | null;
  user?: { name?: string; email?: string } | null;
  items?: { _id?: string; quantity?: number }[];
  refundDetails?: { status?: string } | null;
  cancellations?: { lines?: { itemId: string; quantity: number }[]; refund?: { status?: string } | null }[];
  buyer?: { type?: string; gstin?: string };
};

/** RV web lib/leads.ts LEAD_STATUS_LABELS. */
export const LEAD_STATUS_LABELS: Record<string, string> = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', won: 'Won', lost: 'Lost' };
export const LEAD_STATUS_TONE: Record<string, 'info' | 'warn' | 'ok' | 'grey'> = { new: 'info', contacted: 'warn', qualified: 'info', won: 'ok', lost: 'grey' };

/** RV web lib/leads.ts LEAD_SOURCE_LABELS. */
export const LEAD_SOURCE_LABELS: Record<string, string> = {
  consultation: 'Consultancy',
  payment_pending: 'Left at checkout',
  payment_failed: 'Payment failed',
  payment_cancelled: 'Payment cancelled',
  order_cancelled: 'Order cancelled',
  cart_abandoned: 'Abandoned cart',
  backorder_waitlist: 'Backorder waitlist',
  whatsapp_chat: 'WhatsApp chat',
  partner_application: 'Partner application',
  instagram_comment: 'Instagram comment',
  instagram_dm: 'Instagram message',
  phone_call: 'Phone call',
  qr_coupon: 'QR coupon',
  gift_coupon: 'Gift coupon',
  dormant_user: 'Never purchased',
};

/** Each different source once, in the order they were captured. */
export function leadSources(l: Pick<SiteLeadRow, 'sources' | 'primarySource'>): string[] {
  const types = (l.sources ?? []).map((s) => s.type);
  if (!types.length && l.primarySource) types.push(l.primarySource);
  return [...new Set(types)].map((t) => LEAD_SOURCE_LABELS[t] ?? t);
}

/** RV web scoreBadge: the server's 0–100 score, hot from 60, warm from 30. */
export function leadScore(score: number | undefined): { label: string; tone: 'bad' | 'warn' | 'grey' } {
  const s = Math.max(0, Math.round(score ?? 0));
  return { label: `Score ${s}`, tone: s >= 60 ? 'bad' : s >= 30 ? 'warn' : 'grey' };
}

/** Where an order came from, as RV web's table shows it. */
export function orderSource(o: Pick<SiteOrderRow, 'source' | 'salesUser'>): string {
  if (o.salesUser?.name) return `Sold by ${o.salesUser.name}`;
  if (o.source === 'offline') return 'GTM panel';
  if (o.source === 'woocommerce') return 'Old shop';
  return 'Website';
}

/**
 * The amount lines of one order row, as RV web prints them (RowAmount + the
 * notes under it). All four figures are the server's.
 */
export function orderAmount(o: Pick<SiteOrderRow, 'totalAmount' | 'gatewayOffer' | 'extras'>): { amount: string; notes: string[] } {
  const extra = o.extras && o.extras.added > 0 ? o.extras : null;
  const notes: string[] = [];
  if (o.gatewayOffer?.discount) notes.push(`paid ${rupees(o.gatewayOffer.amountPaid)} (offer −${rupees(o.gatewayOffer.discount)})`);
  if (extra) notes.push(`+ ${rupees(extra.added)} extra = ${rupees(extra.totalToCollect)}${extra.balanceDue > 0 ? ` · ${rupees(extra.balanceDue)} due` : ''}`);
  return { amount: rupees(extra ? extra.totalToCollect : o.totalAmount), notes };
}

export const PAYMENT_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'grey'> = { paid: 'ok', pending: 'warn', failed: 'bad', refunded: 'grey', partially_refunded: 'grey' };
