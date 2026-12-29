/** Order claims: the same endpoints as RV web (/order-claims). */
import type { ClaimFilter, ClaimForm, ClaimOrder, ClaimOrderOption, ClaimPage, OrderClaim } from '../lib/orderClaims';
import type { Http } from './http';
import { withQuery } from './query';

const BASE = '/order-claims';
const at = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
export const claimsPath = (o: { mine: boolean; status: ClaimFilter; cursor?: string | null }) =>
  withQuery(o.mine ? `${BASE}/mine` : BASE, { status: o.status === 'all' ? null : o.status, cursor: o.cursor });

export interface OrderClaimsApi {
  policy(): Promise<{ canSubmit: boolean; canDecide: boolean }>;
  list(o: { mine: boolean; status: ClaimFilter; cursor?: string | null }): Promise<ClaimPage>;
  /** The real orders this order ID or phone names. */
  match(o: { orderRef: string; phone: string }): Promise<ClaimOrder[]>;
  /** `claimId`: one per form, so a retry never makes a second claim. */
  submit(form: ClaimForm, claimId: string, orderId: string | null): Promise<OrderClaim>;
  /** Orders a claim can be linked to, each with the points it would give. */
  orders(id: string, search: string): Promise<ClaimOrderOption[]>;
  approve(id: string, orderId: string): Promise<OrderClaim>;
  reject(id: string, reason: string): Promise<OrderClaim>;
}

export const createOrderClaimsApi = ({ http }: { http: Http }): OrderClaimsApi => ({
  policy: () => http.get(`${BASE}/policy`),
  list: (o) => http.get<ClaimPage>(claimsPath(o)),
  match: async (o) => (await http.post<{ orders: ClaimOrder[] }>(`${BASE}/match`, o)).orders,
  submit: async (form, claimId, orderId) =>
    (await http.post<{ claim: OrderClaim }>(BASE, { ...form, claimId, ...(orderId ? { orderId } : {}) })).claim,
  orders: async (id, search) => (await http.post<{ orders: ClaimOrderOption[] }>(`${at(id)}/orders`, { search })).orders,
  approve: async (id, orderId) => (await http.post<{ claim: OrderClaim }>(`${at(id)}/approve`, { orderId })).claim,
  reject: async (id, reason) => (await http.post<{ claim: OrderClaim }>(`${at(id)}/reject`, { reason: reason.trim() })).claim,
});
