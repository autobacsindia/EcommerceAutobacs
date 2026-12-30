/**
 * Affiliate programme — what the app shows from GET /affiliates/me (the
 * website's /account/affiliate page). Commissions are earned, approved and paid by
 * the server and our team; the app never computes an amount.
 * Money arrives in paise and is shown in rupees.
 */

export type AffiliateStatus = 'pending' | 'active' | 'suspended' | 'rejected';

export interface AffiliateEarnings {
  pendingPaise: number;
  approvedPaise: number;
  paidPaise: number;
  payablePaise: number;
  minPayoutPaise: number;
  /** When a payout was asked for; null when none is waiting. */
  payoutRequestedAt: string | null;
  /** The balance at that moment. */
  payoutRequestedBalancePaise: number | null;
}

/** One referred order, as the server's ledger has it. A refund is its own negative row. */
export interface Commission {
  id: string;
  createdAt: string;
  /** Rupees; null when the order is not readable. */
  orderTotal: number | null;
  amountPaise: number;
  status: string;
  /** When a pending commission is confirmed. */
  maturesAt: string | null;
}

export interface AffiliateView {
  /** null = not an affiliate (yet). */
  affiliate: {
    code: string | null;
    name: string;
    status: AffiliateStatus | string;
    commissionPercent: number | null;
    /** Rate for people who bought before; null = same rate. */
    repeatCommissionPercent: number | null;
    discountPercent: number;
  } | null;
  /** Applied while signed out with this email, which is not verified yet. */
  needsEmailVerification: boolean;
  earnings: AffiliateEarnings;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const bucket = (summary: unknown, key: string): number => {
  const s = summary && typeof summary === 'object' ? (summary as Record<string, { netPaise?: unknown }>) : {};
  return num(s[key]?.netPaise);
};

export function toAffiliateView(res: Record<string, unknown> | null | undefined): AffiliateView {
  const a = res?.affiliate && typeof res.affiliate === 'object' ? (res.affiliate as Record<string, unknown>) : null;
  return {
    affiliate: a
      ? {
          code: typeof a.code === 'string' && a.code ? a.code : null,
          name: typeof a.name === 'string' ? a.name : '',
          status: typeof a.status === 'string' ? a.status : 'pending',
          commissionPercent: typeof a.commissionPercent === 'number' ? a.commissionPercent : null,
          repeatCommissionPercent: typeof a.repeatCommissionPercent === 'number' ? a.repeatCommissionPercent : null,
          discountPercent: num(a.discountPercent),
        }
      : null,
    needsEmailVerification: res?.needsEmailVerification === true,
    earnings: {
      pendingPaise: bucket(res?.summary, 'pending'),
      approvedPaise: bucket(res?.summary, 'approved'),
      paidPaise: bucket(res?.summary, 'paid'),
      payablePaise: num(res?.payableBalancePaise),
      minPayoutPaise: num(res?.minPayoutPaise),
      payoutRequestedAt: typeof res?.payoutRequestedAt === 'string' ? res.payoutRequestedAt : null,
      payoutRequestedBalancePaise: typeof res?.payoutRequestedBalancePaise === 'number' ? res.payoutRequestedBalancePaise : null,
    },
  };
}

export function toCommission(raw: unknown): Commission | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r._id !== 'string' || !r._id) return null;
  const order = r.order && typeof r.order === 'object' ? (r.order as { totalAmount?: unknown }) : null;
  return {
    id: r._id,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
    orderTotal: typeof order?.totalAmount === 'number' ? order.totalAmount : null,
    amountPaise: num(r.amountPaise),
    status: typeof r.status === 'string' ? r.status : 'pending',
    maturesAt: typeof r.maturesAt === 'string' ? r.maturesAt : null,
  };
}

const COMMISSION_STATUS: Record<string, { label: string; tone: 'gold' | 'green' | 'grey'; hint: string }> = {
  pending: { label: 'Pending', tone: 'gold', hint: 'Confirmed once the order has been delivered and the return window has closed.' },
  approved: { label: 'Ready to pay', tone: 'green', hint: 'Included in your next payout.' },
  paid: { label: 'Paid', tone: 'green', hint: 'Transferred to your account.' },
  reversed: { label: 'Reversed', tone: 'grey', hint: 'The order was cancelled or returned.' },
  void: { label: 'Void', tone: 'grey', hint: 'Cancelled by our team.' },
};
export const commissionStatus = (status: string) => COMMISSION_STATUS[status] ?? COMMISSION_STATUS.pending;

/**
 * What to say about a payout. The button is offered only when the server would
 * accept it; `stale` = asked, then a refund took the balance back under the minimum.
 */
export type PayoutState = 'none' | 'below' | 'can-request' | 'requested' | 'stale';
export function payoutState(e: Pick<AffiliateEarnings, 'payablePaise' | 'minPayoutPaise' | 'payoutRequestedAt'>): PayoutState {
  if (e.minPayoutPaise <= 0) return 'none';
  const enough = e.payablePaise >= e.minPayoutPaise;
  if (e.payoutRequestedAt) return enough ? 'requested' : 'stale';
  return enough ? 'can-request' : 'below';
}

/** Paise → whole rupees for display (floored: never show more than is owed). */
export const rupeesFromPaise = (paise: number): number => Math.floor(Math.max(0, paise) / 100);

/** The share link, same as the website: the shop's home page with ?ref=CODE. */
export function affiliateLink(site: string, code: string | null): string {
  if (!code) return '';
  return `${site.replace(/\/+$/, '')}/?ref=${encodeURIComponent(code)}`;
}

/** The heading and sentence for an account that is not active yet. */
export function affiliateStatusCopy(status: string): { title: string; body: string } {
  if (status === 'pending') {
    return { title: 'Application under review', body: 'We review every application by hand. You will get an email once a decision is made.' };
  }
  if (status === 'rejected') {
    return { title: 'Application not approved', body: 'Your application was not approved this time. Please contact support if you have questions.' };
  }
  return { title: 'Your account is paused', body: 'Your affiliate account is currently suspended. Please contact support if you think this is a mistake.' };
}
