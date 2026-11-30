/**
 * Pure rules for app notifications — no React, no native modules, so `npm test`
 * can check them directly.
 */

/** Where a tapped notification may take the customer. Anything else opens nothing. */
const ORDER_URL = /^\/order\/[a-f0-9]{24}$/i;
const PRODUCT_URL = /^\/product\/[a-z0-9][a-z0-9-]{0,199}$/i;

/**
 * The in-app route for a notification's `data`, or null.
 *
 * The server sends `{ type: 'order', orderId, url: '/order/<id>' }` or
 * `{ type: 'product', slug, url: '/product/<slug>' }`. Only those two shapes
 * are honoured: a notification can never deep-link to sign-out, checkout or an
 * outside website.
 */
export function routeForNotification(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { type?: unknown; orderId?: unknown; slug?: unknown; url?: unknown };
  if (typeof d.url === 'string' && (ORDER_URL.test(d.url) || PRODUCT_URL.test(d.url))) return d.url;
  if (d.type === 'order' && typeof d.orderId === 'string') {
    const url = `/order/${d.orderId}`;
    return ORDER_URL.test(url) ? url : null;
  }
  if (d.type === 'product' && typeof d.slug === 'string') {
    const url = `/product/${d.slug}`;
    return PRODUCT_URL.test(url) ? url : null;
  }
  return null;
}

export type PermissionState = 'granted' | 'denied' | 'undetermined';

/**
 * Show our own "Want a notification when it ships?" card only when the answer
 * is still open AND the customer has not already said "Not now" to it. Never on
 * first launch: callers show it only after an order.
 */
export function shouldOfferPush(permission: PermissionState | null, dismissed: boolean): boolean {
  return permission === 'undetermined' && !dismissed;
}

/** Expo push tokens look like `ExponentPushToken[…]` (or `ExpoPushToken[…]`). */
export function isExpoPushToken(token: unknown): token is string {
  return typeof token === 'string' && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/.test(token);
}
