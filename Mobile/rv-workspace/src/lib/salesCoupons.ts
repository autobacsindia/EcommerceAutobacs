/**
 * GTM one-time coupons (backend services/salesCouponService.js; RV web
 * components/staff/sales/SalesCoupons.tsx). The SERVER checks the % rule, the
 * products and the expiry, and makes the code; what the customer pays is worked
 * out at checkout like any coupon. This file never works out a price — it only
 * words the coupon and pre-checks the form the way RV web does, so the seller sees
 * a mistake before sending. Tested in tests/salesCoupons.test.ts.
 */
import { rupees } from './format';
import { istDate, isRealDate } from './dates';
import type { Tone } from '../ui';

export type SalesCouponStatus = 'unused' | 'waiting' | 'used' | 'expired' | 'stopped';
export type SalesCoupon = {
  id: string;
  code: string;
  type: 'percentage' | 'fixed';
  value: number;
  expiresAt: string | null;
  createdAt: string;
  status: SalesCouponStatus;
  order: { id: string; number: string; total: number; paymentStatus: string } | null;
  products: { id: string; name: string; slug: string }[];
};
export type CouponRules = { maxPercent: number; maxProducts: number; maxExpiryDays: number };
/** GET /staff/sales-coupons?cursor= */
export type SalesCouponPage = { coupons: SalesCoupon[]; nextCursor: string | null; rules: CouponRules };
/** POST /staff/sales-coupons */
export type NewSalesCoupon = { productIds: string[]; type: 'percentage' | 'fixed'; value: number; expiresAt?: string };

/** Used until the server's own rules arrive with the first page (the same defaults as RV web). */
export const DEFAULT_RULES: CouponRules = { maxPercent: 10, maxProducts: 20, maxExpiryDays: 180 };

export const COUPON_STATUS: Record<SalesCouponStatus, { label: string; tone: Tone }> = {
  unused: { label: 'Not used yet', tone: 'info' },
  waiting: { label: 'Order placed, waiting for payment', tone: 'warn' },
  used: { label: 'Used', tone: 'ok' },
  expired: { label: 'Expired', tone: 'grey' },
  stopped: { label: 'Switched off', tone: 'grey' },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '20 Dec 2026' (India day) from an ISO instant; '' when missing. */
export function dateText(iso: string | null | undefined): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  const [y, m, d] = istDate(new Date(iso)).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export const discountText = (c: { type: 'percentage' | 'fixed'; value: number }): string =>
  (c.type === 'percentage' ? `${c.value}% off` : `${rupees(c.value)} off`);

/** The message the seller sends the customer (WhatsApp / SMS) — the same words as RV web. */
export function customerMessage(c: Pick<SalesCoupon, 'code' | 'type' | 'value' | 'expiresAt' | 'products'>): string {
  const names = c.products.map((p) => p.name).join(', ');
  const until = c.expiresAt ? ` Valid till ${dateText(c.expiresAt)}.` : '';
  return `Your Autobacs coupon: ${c.code} — ${discountText(c)} on ${names}. `
    + `Add ${c.products.length > 1 ? 'them' : 'it'} to your cart on autobacsindia.com and enter the code at checkout. One-time use.${until}`;
}

/** "2026-12-20" → end of that day in India, as the server expects. */
export const endOfDayIST = (ymd: string): string => `${ymd}T23:59:59+05:30`;

/** Only digits and one dot, as typed into the discount box. */
export function cleanAmount(text: string): string {
  const only = text.replace(/[^\d.]/g, '');
  const dot = only.indexOf('.');
  return dot < 0 ? only : `${only.slice(0, dot + 1)}${only.slice(dot + 1).replace(/\./g, '')}`;
}

export type CouponDraft = { productIds: string[]; type: 'percentage' | 'fixed'; value: string; expiry: string };

/** What stops the form, in RV web's words; '' when it can be sent. The server checks it all again. */
export function couponProblem(d: CouponDraft, rules: CouponRules, today: string = istDate()): string {
  if (d.productIds.length === 0) return 'Pick at least one product.';
  if (d.productIds.length > rules.maxProducts) return `${rules.maxProducts} products is the most one coupon can name.`;
  const n = Number(d.value);
  if (!d.value || !Number.isFinite(n) || n <= 0) return 'Enter the discount.';
  if (d.type === 'percentage' && n > rules.maxPercent) return `At most ${rules.maxPercent}% off. Above that needs approval — make a quotation instead.`;
  if (d.expiry) {
    if (!isRealDate(d.expiry)) return 'Pick a real expiry date (YYYY-MM-DD).';
    if (d.expiry < today) return 'The expiry date has already passed.';
  }
  return '';
}

/** The body for POST /staff/sales-coupons (only once couponProblem() is ''). */
export function couponBody(d: CouponDraft): NewSalesCoupon {
  return {
    productIds: d.productIds,
    type: d.type,
    value: Number(d.value),
    ...(d.expiry ? { expiresAt: endOfDayIST(d.expiry) } : {}),
  };
}
