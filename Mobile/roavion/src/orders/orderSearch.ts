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

// ── sort ────────────────────────────────────────────────────────────────────

export const ORDER_SORTS = [
  { value: 'date-desc', label: 'Newest first' },
  { value: 'date-asc', label: 'Oldest first' },
  { value: 'amount-desc', label: 'Highest amount' },
  { value: 'amount-asc', label: 'Lowest amount' },
] as const;

export type OrderSort = (typeof ORDER_SORTS)[number]['value'];

/** Like the filters, over the orders already loaded. The server's own order is newest first. */
export function sortOrders<T extends { placedAt: string; total: number }>(orders: readonly T[], sort: OrderSort): T[] {
  const time = (o: T) => Date.parse(o.placedAt) || 0;
  const by: Record<OrderSort, (a: T, b: T) => number> = {
    'date-desc': (a, b) => time(b) - time(a),
    'date-asc': (a, b) => time(a) - time(b),
    'amount-desc': (a, b) => b.total - a.total,
    'amount-asc': (a, b) => a.total - b.total,
  };
  return [...orders].sort(by[sort]);
}

// ── split orders ────────────────────────────────────────────────────────────

/**
 * "1 of 2 parcels delivered". A split order stays "Shipped" until the last box
 * lands, so the list says how far it is. '' for one parcel or none; a lost parcel
 * is not one anyone is waiting for (website parcelProgress).
 */
export function parcelBadge(shipments: readonly { status?: string }[]): string {
  const live = shipments.filter((x) => x.status !== 'lost');
  const total = live.length;
  if (total < 2) return '';
  const delivered = live.filter((x) => x.status === 'delivered').length;
  const shipped = live.filter((x) => x.status === 'shipped').length;
  if (delivered === total) return `All ${total} parcels delivered`;
  if (delivered > 0) return `${delivered} of ${total} parcels delivered`;
  if (shipped > 0) return `${shipped} of ${total} parcels shipped`;
  return `${total} parcels · preparing`;
}
