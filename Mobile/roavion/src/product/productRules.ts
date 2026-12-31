/**
 * Small product-page rules, kept pure (no React) so they are unit-tested:
 * the sale clock, the price the server charges once a sale has ended, the share
 * link, the waiting-list phone number, the recently-viewed list and the brand header.
 */

/**
 * Where to scroll so the option picker sits just under the pinned top bar. The bar covers
 * the page, so without its height the option names end up behind it.
 */
export function pickerScrollY(pickerTop: number, topBar: number, gap: number): number {
  return Math.max(0, pickerTop - topBar - gap);
}

// ── Sale ─────────────────────────────────────────────────────────────────────

/**
 * The price the server charges for a SIMPLE product: once `saleEndsAt` has passed,
 * the M.R.P. (Back-end/server/utils/productPrice.js effectivePrice). A nightly sweep
 * later rewrites the stored price, but between the end instant and that sweep the
 * stored `price` is the old sale price — showing it would quote less than checkout
 * charges.
 */
export function effectivePrice(
  p: { price: number; originalPrice?: number | null; saleEndsAt?: string | null },
  now: number = Date.now(),
): number {
  const end = p.saleEndsAt ? Date.parse(p.saleEndsAt) : NaN;
  if (!Number.isNaN(end) && now >= end && typeof p.originalPrice === 'number' && p.originalPrice > p.price) {
    return p.originalPrice;
  }
  return p.price;
}

export interface Countdown {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** Time left on a sale, or null once it is over (or there is no end date). */
export function saleCountdown(saleEndsAt: string | null | undefined, now: number = Date.now()): Countdown | null {
  const end = saleEndsAt ? Date.parse(saleEndsAt) : NaN;
  if (Number.isNaN(end) || end <= now) return null;
  const total = Math.floor((end - now) / 1000);
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "2d 04h 11m 09s" (days only when there are any) — the website's SaleCountdown. */
export function countdownText(c: Countdown): string {
  return `${c.days > 0 ? `${c.days}d ` : ''}${pad(c.hours)}h ${pad(c.minutes)}m ${pad(c.seconds)}s`;
}

// ── EMI ──────────────────────────────────────────────────────────────────────

/** Below the lenders' floor no EMI plan exists, so nothing is said (website EMI_MIN_AMOUNT). */
export const EMI_MIN_AMOUNT = 3000;

export const showEmi = (price: number | null | undefined): boolean =>
  typeof price === 'number' && Number.isFinite(price) && price >= EMI_MIN_AMOUNT;

// ── Share ────────────────────────────────────────────────────────────────────

/** The storefront's product URL shape: /products/<slug>. */
export const SHARE_SITE = 'https://autobacsindia.com';

export function productShareUrl(slug: string): string {
  return `${SHARE_SITE}/products/${encodeURIComponent(slug)}`;
}

/** "Name | Autobacs India" — no price: a shared link outlives the price it was sent with. */
export function shareTitle(name: string): string {
  return `${name.trim()} | Autobacs India`;
}

// ── Waiting list (backorder) ─────────────────────────────────────────────────

/** Indian mobile, optionally +91 / 91 / 0 in front (website isValidIndianMobile). */
export function isValidIndianMobile(phone: string): boolean {
  const digits = String(phone || '').replace(/\D/g, '');
  return /^(?:91|0)?[6-9]\d{9}$/.test(digits);
}

/** The number as sent to POST /products/:id/join-waitlist: "+91XXXXXXXXXX". */
export function waitlistPhone(phone: string): string {
  return `+91${String(phone || '').replace(/\D/g, '').slice(-10)}`;
}

// ── Recently viewed (kept on the phone, ids only) ────────────────────────────

export const RECENT_LIMIT = 12;
const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** Newest first, no repeats, only real product ids, at most RECENT_LIMIT. */
export function pushRecent(list: readonly string[], id: string, limit = RECENT_LIMIT): string[] {
  if (!OBJECT_ID.test(id)) return list.filter((x) => OBJECT_ID.test(x)).slice(0, limit);
  return [id, ...list.filter((x) => x !== id && OBJECT_ID.test(x))].slice(0, limit);
}

/** Read back what storage held; anything unexpected becomes an empty list. */
export function parseRecent(raw: string | null | undefined): string[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && OBJECT_ID.test(x)).slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

// ── Brand header ─────────────────────────────────────────────────────────────

export interface BrandDetails {
  name: string;
  slug: string;
  /** '' when the server only has its placeholder image. */
  logo: string;
  description: string;
}

/** GET /products/brands/:name/details → the header. A placeholder logo is no logo. */
export function toBrandDetails(raw: unknown, fallbackName: string): BrandDetails {
  const b = (raw ?? {}) as { name?: unknown; slug?: unknown; logo?: unknown; description?: unknown };
  const logo = typeof b.logo === 'string' && /^https:\/\//.test(b.logo) && !/placeholder\.com/i.test(b.logo) ? b.logo : '';
  return {
    name: typeof b.name === 'string' && b.name.trim() ? b.name.trim() : fallbackName,
    slug: typeof b.slug === 'string' ? b.slug : '',
    logo,
    description: typeof b.description === 'string' ? b.description.trim() : '',
  };
}
