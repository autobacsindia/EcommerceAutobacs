/**
 * Affiliate programme — what the app shows from GET /affiliates/me (the
 * website's /account/affiliate page). Read-only: commissions are earned, approved
 * and paid by the server and our team; the app never computes an amount.
 * Money arrives in paise and is shown in rupees.
 */

export type AffiliateStatus = 'pending' | 'active' | 'suspended' | 'rejected';

export interface AffiliateEarnings {
  pendingPaise: number;
  approvedPaise: number;
  paidPaise: number;
  payablePaise: number;
  minPayoutPaise: number;
}

export interface AffiliateView {
  /** null = not an affiliate (yet). */
  affiliate: {
    code: string | null;
    name: string;
    status: AffiliateStatus | string;
    commissionPercent: number | null;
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
    },
  };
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
