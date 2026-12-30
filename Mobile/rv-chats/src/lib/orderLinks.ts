/** Where an order linked in a chat opens. Pure: tests/orderLinks.test.ts. */

/** The server takes up to this many orders in one message (chatService resolveOrderRefs). */
export const MAX_ORDERS = 5;

/** The order's screen in the RV Workspace app. */
export const workspaceOrderUrl = (orderId: string): string => `rvworkspace://orders/${encodeURIComponent(orderId)}`;

/**
 * The order on the website. The site is the API's address without "api."
 * (https://api.example.com/api/v1 is https://example.com); null when the API is
 * a local or test address that has no such site.
 */
export function webOrderUrl(apiBase: string, orderId: string, isAdmin: boolean): string | null {
  const host = /^https:\/\/api\.([a-z0-9.-]+)(?:\/|$)/i.exec(apiBase)?.[1];
  if (!host) return null;
  const id = encodeURIComponent(orderId);
  return `https://${host}${isAdmin ? `/admin/orders?order=${id}` : `/team/orders/${id}`}`;
}
