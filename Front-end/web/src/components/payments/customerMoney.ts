/** Customer money for the Procurement head, view only (Back-end routes/customerMoney.js). */
import apiClient from '@/lib/api-client';

export type MoneyView = 'received' | 'refunds';

export type MoneyRow = {
  /** The order it belongs to; opening a row opens that order's money. */
  id: string;
  /** Refunds only: one order can have several. */
  key?: string;
  orderNumber: string;
  customer: string;
  /** null: a refund Accounts has not priced yet. */
  amount: number | null;
  status: string;
  statusLabel: string;
  method: string;
  reference: string;
  placedAt?: string;
  paidAt?: string | null;
  confirmedBy?: string;
  items?: string[];
  at?: string | null;
};
export type MoneyPage = { rows: MoneyRow[]; nextCursor: string | null };

export type OrderMoney = {
  id: string; orderNumber: string; customer: string; orderStatusLabel: string; status: string; statusLabel: string;
  placedAt: string; paidAt: string | null;
  money: {
    orderTotal: number; priceChange: number; extrasPaid: number; totalToCollect: number; received: number; refunded: number;
    refundInProgress: number; corrections: number; toCollect: number; finalAmount: number;
  };
  payments: {
    id: string; label: string; amount: number; method: string; reference: string; status: string; at: string; refunded: number;
    recordedBy?: string; recordedAt?: string; checkedBy?: string; checkedAt?: string | null; note?: string; files?: { id: string; contentType: string }[];
  }[];
  attempts: { at: string; amount: number | null; method: string; why: string }[];
  extras: { id: string; sequence: number; amount: number; reason: string; statusLabel: string }[];
  refunds: {
    label: string; amount: number; status: string; statusLabel: string; method: string; reference: string; paidAt: string | null;
    problem: string; undoneAt: string | null; by: string;
  }[];
  moved: { way: 'in' | 'out'; orderNumber: string; amount: number; reason: string; by: string; at: string; undoneAt: string | null }[];
  timeline: { at: string; kind: string; what: string; who: string; note: string }[];
};

export const customerMoneyKeys = {
  all: ['customer-money'] as const,
  list: (params: Record<string, string>) => [...customerMoneyKeys.all, 'list', params] as const,
  one: (id: string) => [...customerMoneyKeys.all, 'one', id] as const,
};

export const listCustomerMoney = (params: Record<string, string>, cursor?: string) =>
  apiClient.get<MoneyPage>(`/customer-money?${new URLSearchParams({ ...params, ...(cursor ? { cursor } : {}) })}`);
export const getOrderMoney = (id: string) => apiClient.get<{ order: OrderMoney }>(`/customer-money/${encodeURIComponent(id)}`);
export const moneyFileHref = (transferId: string, fileId: string) =>
  `/api/v1/customer-money/transfers/${encodeURIComponent(transferId)}/files/${encodeURIComponent(fileId)}`;
