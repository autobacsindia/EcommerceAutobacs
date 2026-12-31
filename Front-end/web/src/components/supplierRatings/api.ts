import apiClient from '@/lib/api-client';

/**
 * How suppliers did on past orders (/supplier-feedback). The server works out every
 * number and decides who may see or write; these types only describe its answers.
 */
export type RatingBand = 'good' | 'mixed' | 'poor' | 'few' | 'none';

export type SupplierRating = {
  count: number;
  /** null when nobody has rated them: never shown as 0. */
  overall: number | null;
  band: RatingBand;
  bandLabel: string;
  lowCount: number;
  problemOrders: number;
  lastAt: string | null;
  criteria: { key: string; label: string; average: number | null; count: number }[];
};

export type RatedSupplier = { id: string; name: string; active: boolean; rating: SupplierRating };

export type FeedbackVersion = {
  scores: { key: string; label: string; score: number | null }[];
  score: number;
  problems: { key: string; label: string }[];
  comment: string;
  byName: string;
  at: string;
  /** Why this version replaced the one before ('' on the first). */
  reason: string;
};

export type FeedbackEntry = FeedbackVersion & {
  id: string;
  supplierId: string;
  supplierName: string;
  orderId: string;
  orderNumber: string;
  orderDate: string | null;
  items: string[];
  createdAt: string;
  rev: number;
  /** Earlier versions, newest first. */
  earlier: FeedbackVersion[];
  can: { correct: boolean };
};

export type PurchaseItem = { itemId: string; name: string; what: string; outcome: string; ready: boolean; returnReasons?: string[] };
type OrderBase = {
  id: string;
  orderNumber: string;
  date: string;
  status: string;
  /** Bought from someone who is not in the supplier list. */
  unlinked: { name: string; items: PurchaseItem[] }[];
};
export type PastOrder = OrderBase & {
  suppliers: { supplierId: string; name: string; ready: boolean; items: PurchaseItem[]; feedback: { id: string; score: number; byName: string; at: string } | null }[];
};
export type PastOrderDetail = OrderBase & {
  suppliers: { supplierId: string; name: string; ready: boolean; items: PurchaseItem[]; feedback: FeedbackEntry | null; can: { give: boolean } }[];
};

export type FeedbackOptions = { criteria: { key: string; label: string }[]; problems: { key: string; label: string }[] };
export type FeedbackInput = { scores: Record<string, number | null>; problems: string[]; comment: string };

export type SupplierRatingsPage = {
  suppliers: RatedSupplier[];
  nextAfter: string | null;
  summary: { count: number; capped: boolean; bands: { key: RatingBand; label: string; count: number }[] };
  can: { give: boolean };
};
export type SupplierRatingDetail = { supplier: RatedSupplier; entries: FeedbackEntry[]; nextAfter: string | null; options: FeedbackOptions };
export type PastOrdersPage = { orders: PastOrder[]; nextAfter: string | null; can: { give: boolean } };

export const ratingKeys = {
  all: ['supplier-feedback'] as const,
  suppliers: (params: Record<string, string>) => [...ratingKeys.all, 'suppliers', params] as const,
  supplier: (id: string) => [...ratingKeys.all, 'supplier', id] as const,
  orders: (params: Record<string, string>) => [...ratingKeys.all, 'orders', params] as const,
  order: (id: string) => [...ratingKeys.all, 'order', id] as const,
};

const url = (path: string, params: Record<string, string>, after: string) => {
  const qs = new URLSearchParams({ ...params, ...(after ? { after } : {}) }).toString();
  return `/supplier-feedback${path}${qs ? `?${qs}` : ''}`;
};
const enc = encodeURIComponent;

export const listRatedSuppliers = (params: Record<string, string>, after = '') => apiClient.get<SupplierRatingsPage>(url('/suppliers', params, after));
export const getRatedSupplier = (id: string, after = '') => apiClient.get<SupplierRatingDetail>(url(`/suppliers/${enc(id)}`, {}, after));
export const listPastOrders = (params: Record<string, string>, after = '') => apiClient.get<PastOrdersPage>(url('/orders', params, after));
export const getPastOrder = (id: string) => apiClient.get<{ order: PastOrderDetail; options: FeedbackOptions }>(url(`/orders/${enc(id)}`, {}, ''));
/** Safe to send twice: the server keeps one entry per supplier per order. */
export const giveFeedback = (orderId: string, supplierId: string, body: FeedbackInput) =>
  apiClient.post<{ entry: FeedbackEntry }>(`/supplier-feedback/orders/${enc(orderId)}/suppliers/${enc(supplierId)}`, body);
export const correctFeedback = (id: string, body: FeedbackInput & { reason: string; rev: number }) =>
  apiClient.put<{ entry: FeedbackEntry }>(`/supplier-feedback/entries/${enc(id)}`, body);

export const ratingsText = (n: number) => `${n} rating${n === 1 ? '' : 's'}`;
