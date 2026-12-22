/** Small rules of the Carkart screens. Pure; tests/shop.test.ts. */
import type { Cart, CartLine, PayLink, ProblemLine, ShopFilters } from './types';

/** Runs one at a time: a second tap while the first is on its way does nothing. */
export function single() {
  let busy = false;
  return async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    busy = true;
    try {
      return await fn();
    } finally {
      busy = false;
    }
  };
}

type Err = { status?: unknown; code?: unknown; message?: unknown; extra?: Record<string, unknown> } | null | undefined;

/** No answer, or the server broke off: whatever was asked for may still have happened. */
export const outcomeUnknown = (e: Err): boolean => typeof e?.status === 'number' && (e.status === 0 || e.status >= 500);

/**
 * Why the shop cannot be shown at all, or null for an ordinary error. The server
 * may not have these routes yet (404 on a list), or the buying role is switched off.
 * `one` = the screen asked for a single product, quote or order.
 */
export function shopClosed(e: Err, one = false): { title: string; body: string } | null {
  if (e?.status === 404 && one) return { title: 'Not found', body: 'We could not find this on your account.' };
  if (e?.status === 404) return { title: 'Carkart is not open yet', body: 'We are still setting it up. Please check again later.' };
  if (e?.status === 403) {
    const body = typeof e.message === 'string' && e.message ? e.message : 'Ask Autobacs to switch it on.';
    return { title: e.code === 'SUPPLIER_ROLE' ? 'Buying is not switched on' : 'You cannot use this now', body };
  }
  return null;
}

/** An answer that comes late never replaces a newer cart. */
export const newerCart = (now: Cart | undefined, answer: Cart): Cart => (now && now.rev > answer.rev ? now : answer);

export const lineKey = (l: { productId: string; variantId: string | null }) => `${l.productId}:${l.variantId ?? ''}`;
export const inCart = (cart: Cart | undefined, productId: string, variantId: string | null): CartLine | undefined =>
  cart?.lines.find((l) => l.productId === productId && l.variantId === variantId);

export const MAX_QTY = 10_000;
/** What was typed, as a quantity to send; null = not one yet. */
export function readQty(text: string): number | null {
  if (!/^\d{1,5}$/.test(text)) return null;
  const n = Number(text);
  return n >= 1 && n <= MAX_QTY ? n : null;
}

/** The lines the server refused a send for. */
export function problemLines(e: Err): ProblemLine[] {
  const lines = e?.code === 'CART_PROBLEMS' ? e.extra?.lines : null;
  return Array.isArray(lines) ? lines.filter((l): l is ProblemLine => !!l && typeof l === 'object' && typeof (l as ProblemLine).name === 'string') : [];
}

/** Only a web page may be opened as a pay, tracking or invoice link. */
export const webLink = (url: string | null | undefined): string | null => (typeof url === 'string' && /^https:\/\/[^\s]+$/i.test(url) ? url : null);

export const linkEnded = (l: Pick<PayLink, 'expiresAt'>, now = Date.now()): boolean => {
  const t = l.expiresAt ? Date.parse(l.expiresAt) : NaN;
  return Number.isFinite(t) && t <= now;
};

/** Which half of the app an account is in. Both roles: their last choice. */
export const sideOf = (roles: { warehouse: boolean; buyer: boolean }, chosen: 'stock' | 'buy'): 'stock' | 'buy' =>
  roles.buyer && (!roles.warehouse || chosen === 'buy') ? 'buy' : 'stock';

export function productQuery(f: ShopFilters, cursor: string | null): string {
  const q = new URLSearchParams();
  if (f.q.trim()) q.set('q', f.q.trim().slice(0, 100));
  if (f.category) q.set('category', f.category.value);
  if (f.brand) q.set('brand', f.brand.value);
  if (f.vehicle) q.set('vehicle', f.vehicle.value);
  if (f.inStock) q.set('inStock', 'true');
  if (f.sort !== 'relevance') q.set('sort', f.sort);
  if (cursor) q.set('cursor', cursor);
  const s = q.toString();
  return s ? `?${s}` : '';
}
