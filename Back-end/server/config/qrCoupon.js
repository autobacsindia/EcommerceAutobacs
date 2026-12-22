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
 * How the owner's table is applied. Changing this one line changes the rule.
 *
 *   'exact'      the table as written: one rate per band, on the whole order. The rupee
 *                discount DROPS at each band edge (₹49,999 → ₹2,500, ₹50,000 → ₹2,000).
 *   'never_less' a bigger order never gets a smaller discount: each band's rupee discount
 *                is a floor for the bands above it (₹50,000 → ₹2,500).
 *
 * The owner has been asked (2026-12-22). 'exact' until they answer, because it is what
 * they wrote.
 */
export const QR_DISCOUNT_MODES = Object.freeze({ EXACT: 'exact', NEVER_LESS: 'never_less' });
export const QR_DISCOUNT_MODE = QR_DISCOUNT_MODES.EXACT;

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

/** The bands as a ladder for utils/campaignTiers.js resolveTier(). Pure. */
export function qrLadder(mode = QR_DISCOUNT_MODE) {
  const best = mode === QR_DISCOUNT_MODES.NEVER_LESS;
  return {
    resolution: best ? TIER_RESOLUTION.BEST : TIER_RESOLUTION.WINDOW,
    tiers: QR_BANDS.map((b) => ({
      id: b.id,
      minCartValue: b.from,
      maxCartValue: best || b.below == null ? null : b.below - 0.01,
      percent: b.percent,
      // The most this band can give: its rate at its top. Only bites past the band.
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
