/**
 * All payments, for the Procurement head to look at only (RV web /team/payments?tab=all;
 * the server refuses everyone else):
 *   GET /payment-requests?scope=all&status=&q=&cursor=          what the company pays
 *   GET /customer-money?view=received|refunds&status=&q=&cursor= what customers paid, and refunds
 *   GET /customer-money/:orderId                                  one order's money
 *   GET /customer-money/transfers/:id/files/:fileId               a bank-transfer screenshot
 */
import type { ListQuery } from '../lib/listFilters';
import type { Http } from './http';
import { withQuery } from './query';
import type { MyPaymentPage } from './teams';

export type MoneyView = 'received' | 'refunds';
export type MoneyRow = {
  /** The order it belongs to. */
  id: string;
  /** Refunds only: one order can have several. */
  key?: string;
  orderNumber: string; customer: string;
  /** null: a refund Accounts has not priced yet. */
  amount: number | null;
  status: string; statusLabel: string; method: string; reference: string;
  placedAt?: string; paidAt?: string | null; confirmedBy?: string; items?: string[]; at?: string | null;
};
export type MoneyPage = { rows: MoneyRow[]; nextCursor: string | null };
export type OrderMoney = {
  id: string; orderNumber: string; customer: string; orderStatusLabel: string; status: string; statusLabel: string; placedAt: string; paidAt: string | null;
  money: { orderTotal: number; extrasPaid: number; received: number; refunded: number; refundInProgress: number; toCollect: number };
  payments: {
    id: string; label: string; amount: number; method: string; reference: string; status: string; at: string; refunded: number;
    recordedBy?: string; recordedAt?: string; checkedBy?: string; checkedAt?: string | null; note?: string; files?: { id: string; contentType: string }[];
  }[];
  attempts: { at: string; amount: number | null; method: string; why: string }[];
  extras: { id: string; sequence: number; amount: number; reason: string; statusLabel: string }[];
  refunds: { label: string; amount: number; status: string; statusLabel: string; method: string; reference: string; paidAt: string | null; problem: string; undoneAt: string | null; by: string }[];
  moved: { way: 'in' | 'out'; orderNumber: string; amount: number; reason: string; by: string; at: string; undoneAt: string | null }[];
  timeline: { at: string; kind: string; what: string; who: string; note: string }[];
};
type Ask = { status: string; q?: string; filters?: ListQuery; cursor?: string | null };

const enc = encodeURIComponent;
export const customerMoneyPaths = {
  out: (o: Ask) => withQuery('/payment-requests', { ...o.filters, scope: 'all', status: o.status === 'all' ? null : o.status, q: o.q?.trim() || o.filters?.q, cursor: o.cursor }),
  customers: (view: MoneyView, o: Ask) => withQuery('/customer-money', { ...o.filters, view, status: o.status, q: o.q?.trim() || o.filters?.q, cursor: o.cursor }),
  order: (id: string) => `/customer-money/${enc(id)}`,
  /** Fetched with the app's login (AuthImage / downloadFile). */
  file: (transferId: string, fileId: string) => `/api/v1/customer-money/transfers/${enc(transferId)}/files/${enc(fileId)}`,
};

export interface CustomerMoneyApi {
  paidOut(o: Ask): Promise<MyPaymentPage>;
  customers(view: MoneyView, o: Ask): Promise<MoneyPage>;
  order(id: string): Promise<OrderMoney>;
}

export function createCustomerMoneyApi(http: Http): CustomerMoneyApi {
  return {
    paidOut: (o) => http.get<MyPaymentPage>(customerMoneyPaths.out(o)),
    customers: (view, o) => http.get<MoneyPage>(customerMoneyPaths.customers(view, o)),
    order: async (id) => (await http.get<{ order: OrderMoney }>(customerMoneyPaths.order(id))).order,
  };
}
