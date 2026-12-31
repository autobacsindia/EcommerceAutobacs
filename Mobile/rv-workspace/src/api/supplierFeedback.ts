/**
 * How suppliers did on past orders (RV web components/supplierRatings). Procurement writes, the admin reads.
 *   GET  /supplier-feedback/suppliers?q=&status=&rating=&sort=&after=    every supplier with its rating
 *   GET  /supplier-feedback/suppliers/:id?after=                          one supplier and its history
 *   GET  /supplier-feedback/orders?view=&q=&from=&to=&after=              past orders with their suppliers
 *   GET  /supplier-feedback/orders/:id
 *   POST /supplier-feedback/orders/:id/suppliers/:supplierId              one entry per supplier per order; safe to send twice
 *   PUT  /supplier-feedback/entries/:id { …, reason, rev }                a correction keeps the earlier version
 * Every number is the server's.
 */
import type { Http } from './http';
import { withQuery } from './query';

export type RatingBand = 'good' | 'mixed' | 'poor' | 'few' | 'none';
export type SupplierRating = {
  count: number; /** null when nobody has rated them: never shown as 0. */ overall: number | null; band: RatingBand; bandLabel: string;
  lowCount: number; problemOrders: number; lastAt: string | null; criteria: { key: string; label: string; average: number | null; count: number }[];
};
export type RatedSupplier = { id: string; name: string; active: boolean; rating: SupplierRating };
export type FeedbackVersion = {
  scores: { key: string; label: string; score: number | null }[]; score: number; problems: { key: string; label: string }[];
  comment: string; byName: string; at: string; reason: string;
};
export type FeedbackEntry = FeedbackVersion & {
  id: string; supplierId: string; supplierName: string; orderId: string; orderNumber: string; orderDate: string | null; items: string[];
  createdAt: string; rev: number; earlier: FeedbackVersion[]; can: { correct: boolean };
};
export type PurchaseItem = { itemId: string; name: string; what: string; outcome: string; ready: boolean; returnReasons?: string[] };
type OrderSupplier<F> = { supplierId: string; name: string; ready: boolean; items: PurchaseItem[]; feedback: F | null };
type OrderBase = { id: string; orderNumber: string; date: string; status: string; unlinked: { name: string; items: PurchaseItem[] }[] };
export type PastOrder = OrderBase & { suppliers: OrderSupplier<{ id: string; score: number; byName: string; at: string }>[] };
export type PastOrderDetail = OrderBase & { suppliers: (OrderSupplier<FeedbackEntry> & { can: { give: boolean } })[] };
export type FeedbackOptions = { criteria: { key: string; label: string }[]; problems: { key: string; label: string }[] };
export type FeedbackInput = { scores: Record<string, number | null>; problems: string[]; comment: string };
export type OrderView = 'waiting' | 'done' | 'unlinked' | 'all';
type Query = Record<string, string | null | undefined>;

const F = '/supplier-feedback';
const enc = encodeURIComponent;
export const feedbackPaths = {
  suppliers: (o: Query, after?: string | null) => withQuery(`${F}/suppliers`, { ...o, after }),
  supplier: (id: string, after?: string | null) => withQuery(`${F}/suppliers/${enc(id)}`, { after }),
  orders: (view: OrderView, o: Query, after?: string | null) => withQuery(`${F}/orders`, { view, ...o, after }),
  order: (id: string) => `${F}/orders/${enc(id)}`,
  give: (orderId: string, supplierId: string) => `${F}/orders/${enc(orderId)}/suppliers/${enc(supplierId)}`,
  entry: (id: string) => `${F}/entries/${enc(id)}`,
};

/** A low score or a problem has to be explained; the server insists too. */
export const mustExplain = (v: FeedbackInput) => v.problems.length > 0 || Object.values(v.scores).some((s) => s != null && s <= 2);

/** What stops this form from being sent, or ''. `reason` only when correcting. */
export function feedbackProblem(v: FeedbackInput, options: FeedbackOptions, reason?: string): string {
  const open = options.criteria.filter((c) => v.scores[c.key] === undefined);
  if (open.length) return `Choose stars or “Can’t say” for: ${open.map((c) => c.label).join(', ')}.`;
  if (options.criteria.every((c) => v.scores[c.key] === null)) return 'Rate at least one thing.';
  if (mustExplain(v) && v.comment.trim().length < 3) return 'Write what went wrong. A low score or a problem needs a comment.';
  return reason !== undefined && reason.trim().length < 3 ? 'Say why you are correcting it.' : '';
}
export const feedbackDraft = (e?: FeedbackEntry | null): FeedbackInput => ({
  scores: Object.fromEntries((e?.scores ?? []).map((s) => [s.key, s.score])), problems: (e?.problems ?? []).map((p) => p.key), comment: e?.comment ?? '',
});
export const ratingText = (r: SupplierRating) => (r.overall == null ? r.bandLabel : `${r.overall.toFixed(1)} of 5 · ${r.count} rating${r.count === 1 ? '' : 's'}`);
export const problemsText = (r: SupplierRating) => (r.problemOrders ? `Problems on ${r.problemOrders} of ${r.count} rated orders` : 'No problems reported');

export interface SupplierFeedbackApi {
  suppliers(o: Query, after?: string | null): Promise<{ suppliers: RatedSupplier[]; nextAfter: string | null }>;
  supplier(id: string, after?: string | null): Promise<{ supplier: RatedSupplier; entries: FeedbackEntry[]; nextAfter: string | null; options: FeedbackOptions }>;
  orders(view: OrderView, o: Query, after?: string | null): Promise<{ orders: PastOrder[]; nextAfter: string | null }>;
  order(id: string): Promise<{ order: PastOrderDetail; options: FeedbackOptions }>;
  give(orderId: string, supplierId: string, body: FeedbackInput): Promise<FeedbackEntry>;
  correct(e: Pick<FeedbackEntry, 'id' | 'rev'>, body: FeedbackInput, reason: string): Promise<FeedbackEntry>;
}

export function createSupplierFeedbackApi(http: Http): SupplierFeedbackApi {
  return {
    suppliers: (o, after) => http.get(feedbackPaths.suppliers(o, after)),
    supplier: (id, after) => http.get(feedbackPaths.supplier(id, after)),
    orders: (view, o, after) => http.get(feedbackPaths.orders(view, o, after)),
    order: (id) => http.get(feedbackPaths.order(id)),
    give: async (orderId, supplierId, body) => (await http.post<{ entry: FeedbackEntry }>(feedbackPaths.give(orderId, supplierId), body)).entry,
    correct: async (e, body, reason) => (await http.put<{ entry: FeedbackEntry }>(feedbackPaths.entry(e.id), { ...body, reason, rev: e.rev })).entry,
  };
}
