/**
 * Affiliate programme: the customer's own affiliate status and earnings
 * (GET /affiliates/me), and the application (POST /affiliates/apply).
 * Signed in, the server links the application to the account itself.
 */
import { api } from './client';
import { toAffiliateView, toCommission, type AffiliateView, type Commission } from '../account/affiliateRules';
import { affiliateBody, type AffiliateForm } from '../account/formRules';

export async function fetchMyAffiliate(signal?: AbortSignal): Promise<AffiliateView> {
  return toAffiliateView(await api.get<Record<string, unknown>>('/affiliates/me', signal));
}

/** Referred orders, newest first, a page at a time. */
export async function fetchMyCommissions(before: string | null, signal?: AbortSignal): Promise<{ commissions: Commission[]; nextCursor: string | null }> {
  const qs = `limit=20${before ? `&before=${encodeURIComponent(before)}` : ''}`;
  const res = await api.get<{ commissions?: unknown[]; nextCursor?: string | null }>(`/affiliates/me/commissions?${qs}`, signal);
  return {
    commissions: (res.commissions ?? []).map(toCommission).filter((c): c is Commission => !!c),
    nextCursor: res.nextCursor ?? null,
  };
}

/** Ask our team for the transfer. No amount is sent: the server reads the balance itself. */
export async function requestPayout(): Promise<string> {
  const res = await api.post<{ message?: string }>('/affiliates/me/payout-request', {});
  return res.message || 'Payout requested. We will transfer it to your registered account.';
}

export async function applyAsAffiliate(form: AffiliateForm): Promise<string> {
  const res = await api.post<{ message?: string }>('/affiliates/apply', affiliateBody(form));
  return res.message || 'Thanks for applying. We review every application by hand and will email you.';
}
