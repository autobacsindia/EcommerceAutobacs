/**
 * Affiliate programme: the customer's own affiliate status and earnings
 * (GET /affiliates/me), and the application (POST /affiliates/apply).
 * Signed in, the server links the application to the account itself.
 */
import { api } from './client';
import { toAffiliateView, type AffiliateView } from '../account/affiliateRules';
import { affiliateBody, type AffiliateForm } from '../account/formRules';

export async function fetchMyAffiliate(signal?: AbortSignal): Promise<AffiliateView> {
  return toAffiliateView(await api.get<Record<string, unknown>>('/affiliates/me', signal));
}

export async function applyAsAffiliate(form: AffiliateForm): Promise<string> {
  const res = await api.post<{ message?: string }>('/affiliates/apply', affiliateBody(form));
  return res.message || 'Thanks for applying. We review every application by hand and will email you.';
}
