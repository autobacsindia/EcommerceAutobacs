import type { CouponFollowUpState, CouponStage } from '../coupons/couponLead';

export type QrStatus = 'draft' | 'live' | 'paused' | 'off';
export type QrCampaign = {
  id: string; slug: string; name: string; headline: string; status: QrStatus;
  startsAt: string | null; endsAt: string | null; maxCoupons: number; destination: string; showOnHome?: boolean; createdAt: string;
};
export type QrBand = { id: string; from: number; below: number | null; percent: number };
export type QrRules = {
  minOrder: number; topOrder: number; highestDiscount: number; phoneRule: 'campaign' | 'ever' | 'any'; bands: QrBand[]; defaultMaxCoupons: number;
};
export type QrList = { campaigns: QrCampaign[]; sources: { key: string; label: string }[]; rules: QrRules };
export type QrCounts = { scans: number; coupons: number; purchases: number; revenue: number; discount: number };
export type QrSummary = { campaign: QrCampaign; total: QrCounts; sources: ({ key: string; label: string } & QrCounts)[] };
export type QrRegistration = {
  id: string; name: string; phone: string; email: string; code: string; createdAt: string; expiresAt: string;
  promoOptIn: boolean; source: string; sourceLabel: string; campaign: string;
  status: 'unused' | 'waiting' | 'used' | 'returned' | 'expired';
  order: { id: string; number: string; total: number; discount: number; createdAt: string } | null;
  /** All three absent from an older server. */
  stage?: CouponStage;
  followUp?: CouponFollowUpState;
  /** They replied STOP on WhatsApp. */
  noMessages?: boolean;
};
export type QrRegistrationPage = { registrations: QrRegistration[]; nextCursor: string | null; canPick?: boolean };

export const btn = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50';
export const primary = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50';
export const input = 'w-full min-h-10 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100';
export const box = 'rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5';
