/**
 * Orders, read through the staff panel's own endpoints:
 *   /staff/sales/orders   a seller's own orders (the GTM head: the team's)
 *   /staff/orders/paid    every paid order being worked (accounts, procurement,
 *                         operations, GTM head, admin) — stage processing|delivered
 *   /staff/work/orders/:id  one paid order with its lines, parcels and history
 *   /staff/sales/orders/:id one order still being sold (unpaid / on hold)
 *   /staff/orders/:id/pin   POST / DELETE: keep an order at the top of my own lists
 * The server decides who sees what; a 403 here means the panel would refuse too.
 * Lists are keyset-cursor pages, never offsets.
 */
import type { ListQuery } from '../lib/listFilters';
import type { Http } from './http';
import type { OrderPage, ProductChanges, SalesOrder, ShipsFromBody, WorkOrder } from './types';

export type OrderList = 'mine' | 'on_hold' | 'processing' | 'delivered';

/** `anyStage`: paid orders of every stage in one list (the app-wide search). */
export type OrderListOpts = { cursor?: string | null; q?: string; anyStage?: boolean; filters?: ListQuery };

export interface OrdersApi {
  list(list: OrderList, opts: OrderListOpts): Promise<OrderPage>;
  workOrder(id: string): Promise<WorkOrder>;
  /** Procurement: the city the customer reads. The server messages them about 5 minutes later. */
  confirmShipsFrom(id: string, body: ShipsFromBody): Promise<WorkOrder>;
  shipsFromCities(): Promise<string[]>;
  salesOrder(id: string): Promise<SalesOrder>;
  /** Products changed on the order after the customer agreed, and the lines that may be changed now. */
  productChanges(id: string): Promise<ProductChanges>;
  /** Top of my own lists. The server allows 5 and refuses a sixth in its own words. */
  setPinned(id: string, pinned: boolean): Promise<void>;
}

const enc = encodeURIComponent;

/** Files opened with the app's login (deskApi.downloadFile, AuthImage). */
export const orderFiles = {
  summary: (id: string) => `/api/v1/staff/orders/${enc(id)}/order-summary`,
  saleProof: (id: string, fileId: string) => `/api/v1/staff/attribution/orders/${enc(id)}/proof/${enc(fileId)}`,
  productProof: (id: string, changeId: string, fileId: string) => `/api/v1/staff/orders/${enc(id)}/product-changes/${enc(changeId)}/proof/${enc(fileId)}`,
};
export const pinPath = (id: string) => `/staff/orders/${enc(id)}/pin`;

/** The path for one list page. Exported for tests. */
export function orderListPath(list: OrderList, { cursor, q, anyStage, filters }: OrderListOpts = {}): string {
  const qs = new URLSearchParams(filters);
  if (!anyStage && (list === 'processing' || list === 'delivered')) qs.set('stage', list);
  if (list === 'on_hold') qs.set('view', 'on_hold');
  const word = q?.trim();
  if (word) qs.set('q', word.slice(0, 60));
  if (cursor) qs.set('cursor', cursor);
  const base = list === 'processing' || list === 'delivered' ? '/staff/orders/paid' : '/staff/sales/orders';
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

export function createOrdersApi(http: Http): OrdersApi {
  return {
    list: (list, opts) => http.get<OrderPage>(orderListPath(list, opts)),
    workOrder: async (id) => (await http.get<{ order: WorkOrder }>(`/staff/work/orders/${enc(id)}`)).order,
    confirmShipsFrom: async (id, body) => (await http.post<{ order: WorkOrder }>(`/staff/work/orders/${enc(id)}/ships-from`, body)).order,
    shipsFromCities: async () => (await http.get<{ cities: string[] }>('/suppliers/ships-from-cities')).cities,
    productChanges: async (id) => {
      const r = await http.get<Partial<ProductChanges>>(`/staff/orders/${enc(id)}/product-changes`);
      return { changes: r.changes ?? [], invoiceNeedsReplacing: r.invoiceNeedsReplacing === true, changeable: r.changeable ?? [], agreementChannels: r.agreementChannels ?? [] };
    },
    setPinned: async (id, pinned) => { await (pinned ? http.post(pinPath(id), {}) : http.del(pinPath(id))); },
    salesOrder: async (id) => (await http.get<{ order: SalesOrder }>(`/staff/sales/orders/${enc(id)}`)).order,
  };
}
