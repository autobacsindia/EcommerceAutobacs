/**
 * QR coupons — the one place their rules live (services/qrCouponService.js issues them,
 * services/pricingService.js prices them).
 *
 * A customer scans a campaign QR, gives name + phone + email, and gets a personal code
 * (VYSH14128). It works once, for 24 hours, on the account whose VERIFIED email is the
 * one typed on the form.
 *
 * ⚠️ The percentages are never sent to a customer: no public endpoint, quote, message or
 * browser bundle carries them (owner, 2026-12-22). Staff read them from the staff API.
 */
import { TIER_RESOLUTION } from '../utils/campaignTiers.js';

/**
 * One coupon per EMAIL, ever, across every campaign (owner, 2026-12-22): that is a unique
 * index and not a setting. How often one PHONE number can get a coupon is still the
 * owner's to decide; this is the one line that changes it:
 *
 *   'campaign'  once in each campaign (the default until they answer)
 *   'ever'      once, like the email
 *   'any'       no phone limit
 *
 * It is stored in QrRegistration.phoneKey, so no index changes with it. Rows already
 * saved keep the key they were made with: decide before the first campaign goes live.
 */
export const QR_PHONE_RULE = 'campaign';
export const phoneKeyOf = ({ phone, campaignId, requestId }, rule = QR_PHONE_RULE) => ({
  ever: phone,
  campaign: `${campaignId}:${phone}`,
  any: `${campaignId}:${phone}:${requestId}`,
})[rule];

export const QR_RULES = Object.freeze({
  minOrder: 25000,
  validHours: 24,
  // Orders above this get the discount of an order of exactly this amount.
  topOrder: 500000,
  // Like every other campaign percentage: not combined with ROAV points on one order.
  allowPoints: false,
  defaultMaxCoupons: 1000,
  highestMaxCoupons: 10000,
  codeAttempts: 8,
  pageSize: 25,
});

/** The owner's table (rupees). `to` is inclusive of paise: 49,999.50 is still band one. */
export const QR_BANDS = Object.freeze([
  Object.freeze({ id: 'b1', from: 25000, below: 50000, percent: 5 }),
  Object.freeze({ id: 'b2', from: 50000, below: 100000, percent: 4 }),
  Object.freeze({ id: 'b3', from: 100000, below: 200000, percent: 3 }),
  Object.freeze({ id: 'b4', from: 200000, below: null, percent: 2 }),
]);

/**
 * The bands as a ladder for utils/campaignTiers.js resolveTier(). Pure.
 *
 * A bigger order never gets a smaller discount, and none gets more than ₹10,000 (owner,
 * 2026-12-22). Each band is capped at its own rate at its top (5% of ₹50,000 = ₹2,500)
 * and the best band the order has reached wins, so that cap is the floor of the next one:
 * ₹50,000 → ₹2,500, ₹1,00,000 → ₹4,000, ₹2,00,000 → ₹6,000, ₹5,00,000 and up → ₹10,000.
 */
export function qrLadder() {
  return {
    resolution: TIER_RESOLUTION.BEST,
    tiers: QR_BANDS.map((b) => ({
      id: b.id,
      minCartValue: b.from,
      maxCartValue: null,
      percent: b.percent,
      maxDiscount: ((b.below ?? QR_RULES.topOrder) * b.percent) / 100,
    })),
  };
}

/**
 * Lifecycle.
 *   draft  — being set up; the page says the offer is not open.
 *   live   — gives coupons.
 *   paused — no NEW coupons; ones already given keep working.
 *   off    — kill switch: no new coupons and given ones stop working.
 */
export const QR_STATUS = Object.freeze({ DRAFT: 'draft', LIVE: 'live', PAUSED: 'paused', OFF: 'off' });
export const QR_STATUSES = Object.freeze(Object.values(QR_STATUS));

/** Where a QR / link was posted. Anything else in the link is counted as 'other'. */
export const QR_SOURCES = Object.freeze({
  instagram: 'Instagram',
  facebook: 'Facebook',
  whatsapp: 'WhatsApp',
  youtube: 'YouTube',
  poster: 'Poster / print',
  other: 'Other',
});
export const qrSource = (v) => (typeof v === 'string' && Object.hasOwn(QR_SOURCES, v) ? v : 'other');

/** Why a QR coupon is refused (buyer-facing; whitelisted in errorMiddleware). */
export const QR_REASON = Object.freeze({
  LOGIN: 'Please log in with the same email you used to get this coupon',
  WRONG_EMAIL: 'This coupon belongs to a different email. Please log in with the email you used to get it',
  UNVERIFIED: 'Please confirm your email address to use this coupon',
});
