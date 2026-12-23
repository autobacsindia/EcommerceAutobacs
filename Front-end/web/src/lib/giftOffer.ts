/**
 * QR gift coupons, customer side (/q/<campaign> → /gift/<campaign>).
 *
 * Display helpers only. The server makes the code, checks who may use it and works out
 * the discount; nothing here decides money, and no percentage may ever appear here:
 * this file ships to browsers.
 */
export type GiftOffer = {
  slug: string;
  headline: string;
  state: 'open' | 'soon' | 'closed';
  minOrder: number;
  validHours: number;
};
export type GiftCoupon = { code: string; firstName: string; expiresAt: string };

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const SOURCE = /^[a-z]{1,20}$/;

export const isGiftSlug = (s: string) => SLUG.test(s);
/** Where the visitor came from ("instagram"), or '' when the link does not say. */
export const cleanSource = (s: unknown) => (typeof s === 'string' && SOURCE.test(s) ? s : '');

/** The landing pages bring their own small header; the shop's bars and chat bubbles stay off them. */
export const isGiftPath = (pathname: string | null | undefined) => !!pathname && pathname.startsWith('/gift/');

export const giftPath = (slug: string, source = '') => `/gift/${slug}${source ? `?s=${source}` : ''}`;

/**
 * How the code will start, so the card can fill in while the visitor types.
 * Mirrors codePrefix() in the backend's qrCouponService; the real one comes from there.
 */
export function codeStart(name: string, phone: string): { letters: string; digits: string } {
  const letters = name.normalize('NFD').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  const digits = phone.replace(/\D/g, '');
  return { letters, digits: digits.length >= 10 ? digits.slice(-2) : '' };
}

/** How long a coupon works, in words: 168 → "7 days", 24 → "24 hours". */
export const validFor = (hours: number) => (hours > 24 && hours % 24 === 0 ? `${hours / 24} days` : `${hours} hours`);

/** "6d 07:04:09" (or "07:04:09" on the last day) until `expiresAt`, or null once it has passed. */
export function timeLeft(expiresAt: string, now: number): string | null {
  const s = Math.floor((new Date(expiresAt).getTime() - now) / 1000);
  if (!(s > 0)) return null;
  const days = Math.floor(s / 86400);
  const clock = [Math.floor((s % 86400) / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
  return days ? `${days}d ${clock}` : clock;
}

/*
  The card is remembered on this device, so a reload or the trip to the login page does
  not lose it. Only what is printed on the card is kept: never the phone or the email.
*/
const key = (slug: string) => `autobacs:gift:${slug}`;

export function saveGift(slug: string, c: GiftCoupon): void {
  try {
    window.localStorage.setItem(key(slug), JSON.stringify({ code: c.code, firstName: c.firstName, expiresAt: c.expiresAt }));
  } catch { /* storage blocked: the card is still on screen */ }
}

export function readGift(slug: string): GiftCoupon | null {
  try {
    const c = JSON.parse(window.localStorage.getItem(key(slug)) || 'null') as Partial<GiftCoupon> | null;
    if (!c || typeof c.code !== 'string' || !/^[A-Z]{4}\d{5}$/.test(c.code)) return null;
    if (typeof c.firstName !== 'string' || typeof c.expiresAt !== 'string' || Number.isNaN(Date.parse(c.expiresAt))) return null;
    return { code: c.code, firstName: c.firstName, expiresAt: c.expiresAt };
  } catch {
    return null;
  }
}

export function forgetGift(slug: string): void {
  try { window.localStorage.removeItem(key(slug)); } catch { /* nothing to do */ }
}
