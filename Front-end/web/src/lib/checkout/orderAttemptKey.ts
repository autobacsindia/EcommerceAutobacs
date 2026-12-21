/**
 * One `Idempotency-Key` per checkout attempt for POST /orders (audit 2026-12-21).
 *
 * The server (Back-end/server/services/orderIdempotency.js) returns the SAME order
 * for the same key from the same customer. Without a key, a request that created
 * the order but whose reply was lost (timeout, flaky network) left a hidden unpaid
 * order behind, holding the coupon's per-customer use and the points, and the
 * cart already emptied — the retry then failed with "Your cart is empty" or
 * "You have already used this coupon".
 *
 * The key stays the same while what is being bought stays the same (lines, address,
 * coupon, points); any change gets a fresh key, so a changed cart is never answered
 * with the old order. Mirrors Mobile/roavion/src/checkout/pendingOrder.ts.
 */

export interface AttemptLine {
  productId: string;
  variantId?: string | null;
  quantity: number;
}

export interface AttemptKey {
  fingerprint: string;
  key: string;
}

export function orderAttemptFingerprint(
  items: AttemptLine[],
  address: Record<string, string | undefined | null>,
  pricing: { couponCode?: string | null; redeemKarmaPoints?: number } = {},
): string {
  const lines = items
    .map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`)
    .sort()
    .join('|');
  const addr = Object.keys(address)
    .sort()
    .map((k) => `${k}=${String(address[k] ?? '').trim().toLowerCase()}`)
    .join('|');
  const coupon = (pricing.couponCode ?? '').trim().toUpperCase();
  const points = Math.max(0, Math.floor(pricing.redeemKarmaPoints || 0));
  return `${lines}#${addr}#c=${coupon}#k=${points}`;
}

/** Keep the previous key for the same attempt; mint a new one when anything changed. */
export function orderAttemptKeyFor(
  prev: AttemptKey | null,
  fingerprint: string,
  makeKey: () => string = randomKey,
): AttemptKey {
  return prev && prev.fingerprint === fingerprint ? prev : { fingerprint, key: makeKey() };
}

/** 16–64 chars of [A-Za-z0-9-], the shape the server accepts. */
export function randomKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
