/**
 * GTM gift coupons (backend services/salesCouponService.js; RV web
 * components/staff/sales/{SalesCoupons,couponMessages,CouponShare}): one code, for ONE
 * customer's mobile number, with a minimum order and a short life. The SERVER checks
 * every limit, makes the code, and decides the discount at checkout. This file never
 * works out a price: it pre-checks the form and words the message, as RV web does.
 * Tested in tests/salesCoupons.test.ts.
 */
import type { CouponFollowUp } from './couponFollowUp';
import { rupees, whatsappNumber } from './format';
import { formatTime, formatWhen, istDate } from './dates';
import { mobileProblem, normalizeMobile } from './sales';
import type { Tone } from '../ui';

export type SalesCouponStatus = 'unused' | 'waiting' | 'used' | 'expired' | 'stopped';
export type ShareChannel = 'whatsapp' | 'email' | 'download' | 'copy';
export type SalesCoupon = {
  id: string;
  code: string;
  /** '' on coupons made before gift coupons. */
  name: string;
  customer: { phone: string; name: string } | null;
  type: 'percentage' | 'fixed';
  value: number;
  minOrder: number;
  maxDiscount: number | null;
  expiresAt: string | null;
  createdAt: string;
  status: SalesCouponStatus;
  order: { id: string; number: string; total: number; paymentStatus: string } | null;
  shares: { channel: ShareChannel; at: string }[];
  products: { id: string; name: string; slug: string }[];
  /** Who is following up the customer. Absent from an older server. */
  followUp?: CouponFollowUp | null;
};
export type CouponRules = {
  maxPercent: number; maxDiscountRupees: number; approvalPercent: number; defaultMinOrder: number; lowestMinOrder: number;
  defaultExpiryMinutes: number; shortestExpiryMinutes: number; longestExpiryMinutes: number; perDay: number; nameMax: number;
};
/** GET /staff/sales-coupons?cursor= */
export type SalesCouponPage = { coupons: SalesCoupon[]; nextCursor: string | null; rules: CouponRules; sellerName: string };
/** POST /staff/sales-coupons */
export type NewSalesCoupon = {
  name: string; customerPhone: string; customerName: string; type: 'percentage' | 'fixed'; value: number; minOrder: number; expiresInMinutes: number;
};

/** Used until the server's own rules arrive with the first page (the same defaults as RV web). */
export const DEFAULT_RULES: CouponRules = {
  maxPercent: 5, maxDiscountRupees: 2500, approvalPercent: 10, defaultMinOrder: 25000, lowestMinOrder: 10000,
  defaultExpiryMinutes: 30, shortestExpiryMinutes: 15, longestExpiryMinutes: 1440, perDay: 10, nameMax: 40,
};

const EXPIRY_CHOICES = [15, 30, 60, 120, 240, 720, 1440];
export const expiryChoices = (r: CouponRules) => EXPIRY_CHOICES.filter((m) => m >= r.shortestExpiryMinutes && m <= r.longestExpiryMinutes);
export const expiryLabel = (m: number) => (m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`);

export const COUPON_STATUS: Record<SalesCouponStatus, { label: string; tone: Tone }> = {
  unused: { label: 'Ready to use', tone: 'info' },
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
/** "4:30 pm, 22 Dec 2026" in India time; '' when it has no end. */
export const validTill = (iso: string | null) => (dateText(iso) ? `${formatTime(iso)}, ${dateText(iso)}` : '');

/** "₹2,000 off" / "5% off (up to ₹2,500)" */
export function offText(c: Pick<SalesCoupon, 'type' | 'value' | 'maxDiscount'>): string {
  if (c.type === 'fixed') return `${rupees(c.value)} off`;
  return c.maxDiscount ? `${c.value}% off (up to ${rupees(c.maxDiscount)})` : `${c.value}% off`;
}

const SHOP = 'https://autobacsindia.com';

/** The WhatsApp message, in RV web's words (WhatsApp shows *text* in bold). */
export function whatsappMessage(c: SalesCoupon, seller: string): string {
  return [
    `${c.customer?.name ? `Hi ${c.customer.name}!` : 'Hi!'} 🎁 Here is your Autobacs India gift coupon: *${c.name}*`,
    '',
    `*${offText(c)}* on your order of ${rupees(c.minOrder)} or more.`,
    `Code: *${c.code}*`,
    `${c.expiresAt ? `Valid till ${validTill(c.expiresAt)}. ` : ''}One use, for your mobile number only.`,
    '',
    `Shop at ${SHOP} and enter the code at checkout.`,
    `— ${seller ? `${seller}, ` : ''}Autobacs India`,
  ].join('\n');
}

export function emailMessage(c: SalesCoupon, seller: string): { subject: string; body: string } {
  return {
    subject: `Your Autobacs India gift coupon: ${offText(c)}`,
    body: [
      c.customer?.name ? `Dear ${c.customer.name},` : 'Hello,',
      '',
      'Thank you for speaking with us. Here is the gift coupon we promised.',
      '',
      c.name,
      `${offText(c)} on your order of ${rupees(c.minOrder)} or more`,
      `Coupon code: ${c.code}`,
      ...(c.expiresAt ? [`Valid till: ${validTill(c.expiresAt)}`] : []),
      '',
      `How to use it: add your products at ${SHOP}, enter the code at checkout and pay online.`,
      'The coupon works once, on an order placed with your mobile number.',
      '',
      'Warm regards,',
      ...(seller ? [seller] : []),
      'Autobacs India',
    ].join('\n'),
  };
}

/** The customer's own chat with the message filled in; no number → WhatsApp asks who to send it to. */
export const whatsappLink = (c: SalesCoupon, seller: string) =>
  `https://wa.me/${(c.customer && whatsappNumber(c.customer.phone)) || ''}?text=${encodeURIComponent(whatsappMessage(c, seller))}`;
/** Opens the salesperson's own mail app; they type the customer's address. */
export function emailLink(c: SalesCoupon, seller: string): string {
  const { subject, body } = emailMessage(c, seller);
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

const SHARE_LABEL: Record<ShareChannel, string> = { whatsapp: 'WhatsApp', email: 'email', download: 'download', copy: 'copied' };
/** Where a coupon has been sent. */
export function sharedText(shares: SalesCoupon['shares'] | undefined): string {
  if (!shares?.length) return 'Not shared yet';
  return `Shared (${[...new Set(shares.map((s) => SHARE_LABEL[s.channel]))].join(', ')}) · last ${formatWhen(shares[shares.length - 1].at)}`;
}

/** Only digits and one dot, as typed into the discount box. */
export function cleanAmount(text: string): string {
  const only = text.replace(/[^\d.]/g, '');
  const dot = only.indexOf('.');
  return dot < 0 ? only : `${only.slice(0, dot + 1)}${only.slice(dot + 1).replace(/\./g, '')}`;
}

export type CouponDraft = { name: string; phone: string; customerName: string; type: 'percentage' | 'fixed'; value: string; minOrder: string; minutes: number };
export const blankDraft = (r: CouponRules): CouponDraft => ({
  name: '', phone: '', customerName: '', type: 'fixed', value: '', minOrder: String(r.defaultMinOrder), minutes: r.defaultExpiryMinutes,
});

/** Largest flat ₹ for a minimum order (mirrors the server, which decides). */
export const maxFlat = (r: CouponRules, minOrder: number) => Math.min(r.maxDiscountRupees, Math.floor((minOrder * r.approvalPercent) / 100));

/** What stops the form, in RV web's words; '' when it can be sent. The server checks it all again. */
export function couponProblem(d: CouponDraft, r: CouponRules): string {
  const name = d.name.trim();
  if (name.length < 3) return 'Give the coupon a name the customer will see.';
  if (name.length > r.nameMax) return `Keep the name to ${r.nameMax} characters.`;
  const phone = mobileProblem(d.phone);
  if (phone) return phone;
  const min = Number(d.minOrder);
  if (!Number.isInteger(min) || min <= 0) return 'Enter the minimum order in whole rupees.';
  if (min < r.lowestMinOrder) return `The minimum order cannot be below ${rupees(r.lowestMinOrder)}.`;
  const v = Number(d.value);
  if (!d.value || !Number.isFinite(v) || v <= 0) return 'Enter the discount.';
  if (d.type === 'percentage') return v > r.maxPercent ? `At most ${r.maxPercent}% off (and never more than ${rupees(r.maxDiscountRupees)}).` : '';
  if (!Number.isInteger(v)) return 'Enter the discount in whole rupees.';
  const cap = maxFlat(r, min);
  return v > cap ? `At most ${rupees(cap)} off on a ${rupees(min)} minimum order.` : '';
}

/** The body for POST /staff/sales-coupons (only once couponProblem() is ''). */
export const couponBody = (d: CouponDraft): NewSalesCoupon => ({
  name: d.name.trim(), customerPhone: normalizeMobile(d.phone), customerName: d.customerName.trim(),
  type: d.type, value: Number(d.value), minOrder: Number(d.minOrder), expiresInMinutes: d.minutes,
});
