import { getServerApiBase } from '@/lib/server-api';

export const PREORDER_TERMS_PATH = '/pre-order-terms';
/**
 * Booking from a product page takes the 50% at once, before anyone approves it, so it stays
 * closed even with the switch on. Mirror of WEBSITE_BOOKING in Back-end config/preOrder.js.
 * An object only so that tests can open it.
 */
export const WEBSITE_BOOKING = { open: false };
/** The switch's key in Back-end/server/config/featureFlags.js (storefront). */
export const PREORDER_FLAG = 'advance-booking';

/**
 * Are pre-orders switched on? For server components and the sitemap.
 *
 * Fails CLOSED, unlike the other storefront switches: until a lawyer has approved the
 * terms nothing about pre-orders may show, so "could not ask" means off.
 */
export async function isPreOrderOn(): Promise<boolean> {
  try {
    const res = await fetch(`${getServerApiBase()}/features/storefront`, { next: { revalidate: 60 } });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.flags?.[PREORDER_FLAG] === true;
  } catch {
    return false;
  }
}
