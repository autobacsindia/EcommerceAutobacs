/**
 * "My orders" search box + status filter, like the website's /orders page.
 * Runs over the pages already loaded on the phone (the list pages in as you scroll).
 * Pure, so it runs under `node --test`.
 */

export const ORDER_STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'awaiting_payment', label: 'Awaiting payment' },
  { value: 'processing', label: 'Processing' },
  { value: 'shipped', label: 'Shipped' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'returned', label: 'Returned' },
  { value: 'cancelled', label: 'Cancelled' },
] as const;

export type OrderStatusFilter = (typeof ORDER_STATUS_FILTERS)[number]['value'];

export interface SearchableOrder {
  id: string;
  /** "AB-1A2B3C4D" or "#1234". */
  code: string;
  status: string;
  items: { name: string }[];
}

/** Matches the order id, the order number (with or without "#"/"AB-"), or any item name. */
export function filterOrders<T extends SearchableOrder>(orders: readonly T[], status: string, query: string): T[] {
  const q = query.trim().toLowerCase();
  const bare = q.replace(/^#/, '');
  return orders.filter((o) => {
    if (status !== 'all' && (o.status ?? '').toLowerCase() !== status) return false;
    if (!q) return true;
    const code = (o.code ?? '').toLowerCase();
    return (
      o.id.toLowerCase().includes(q) ||
      code.includes(q) ||
      (!!bare && code.replace(/^#|^ab-/, '').includes(bare)) ||
      o.items.some((i) => (i.name ?? '').toLowerCase().includes(q))
    );
  });
}

/** True when a filter or search is on (the empty state then says "no match", not "no orders"). */
export const isFiltering = (status: string, query: string) => status !== 'all' || query.trim().length > 0;
