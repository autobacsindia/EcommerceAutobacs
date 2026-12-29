/**
 * The sales pages of the RV web staff panel, through its own endpoints (nothing
 * new on the server), called with the app's Bearer login:
 *
 *   Quotation form   GET  /staff/sales/products?q=            catalogue picker with the server's current prices (2+ letters)
 *                    POST /staff/sales/quotations             new quotation
 *                    PUT  /staff/sales/quotations/:id         edit → a new version; an accepted, unpaid one re-opens
 *                    POST /staff/sales/quotations/:id/approval/request { reason }   ask the GTM head / admin (above the limit)
 *   After it exists  POST /staff/sales/quotations/:id/accept {}   → { orderId } (the client agreed: the order, at the server's prices)
 *                    POST …/:id/cancel {}, POST …/:id/hold { until: YYYY-MM-DD, note }, POST …/:id/resume {}
 *   Customers        GET  /staff/customers?filter&q&cursor, GET /staff/customers/:id,
 *                    PUT  /staff/customers/:id/account-type { accountType, business?, reason, expectedType }   (accounts, admin)
 *   Past sales       GET  /staff/past-sales?q&from&to&deleted&cursor, GET /staff/past-sales/:id,
 *                    DELETE /staff/past-sales/:id, POST /staff/past-sales/:id/restore   (accounts, admin: `can.*` on each sale)
 *                    POST /staff/past-sales, PUT /staff/past-sales/:id { …, version }   enter / correct one (amounts as typed;
 *                    `version` = the sale as read, so a stale edit is refused; `allowDuplicate` only after the server asks)
 *                    GET  /staff/past-sales/sellers   the "Sold by" list (accounts, admin)
 *   Order rating     GET  /order-ratings/panel/order/:id · POST …/share-link
 *   Sales ratings    GET  /order-ratings/panel/monthly?month=YYYY-MM   (read only; admin all, a team head their team)
 *
 * The server checks every request and decides who may. Every amount on a
 * quotation or a past sale is the server's; nothing here works out money. The
 * quotation endpoints take no version or idempotency key (RV web sends none):
 * a save answers with the quotation as it now is, and the screens show only that.
 */
import type { ListQuery } from '../lib/listFilters';
import { leadQuotePaths, type LeadPrefill, type LeadQuote, type QuoteChasePage, type QuoteLeadKind, type QuoteLeadRef } from '../lib/leadQuote';
import type { Http } from './http';
import type { Quotation } from './work';
import type { quotationBody, accountTypeBody } from '../lib/sales';
import type { pastSaleBody } from '../lib/pastSale';

const enc = encodeURIComponent;

function withQuery(base: string, params: Record<string, string | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

// ── quotations ───────────────────────────────────────────────────────────────

export type SalesProduct = {
  id: string; name: string; sku: string; image: string; price: number; available: boolean;
  variants: { id: string; label: string; price: number; available: boolean }[];
};

export type SalesQuotation = Omit<Quotation, 'customer' | 'items'> & {
  customer: { name?: string; phone?: string; email?: string; city?: string; alternatePhone?: string; whatsappOptIn?: boolean };
  items: (Quotation['items'][number] & { product?: string | null; variantId?: string | null })[];
  buyer?: {
    type: 'individual' | 'enterprise'; legalName: string; gstin: string;
    billingAddress: { addressLine1?: string; addressLine2?: string; city?: string; postalCode?: string } | null;
  };
  updatedAt?: string;
  /** Earlier versions, as saved when it was edited. */
  revisions?: {
    version: number; totalAmount: number; discount: { percent?: number } | null; savedAt: string; savedByName: string | null; wasAccepted: boolean;
  }[];
  /** Only on a single accepted quotation. */
  editAfterAccept?: { allowed: boolean; reason: string | null; payDetailsShared: boolean };
};

export type QuotationBody = ReturnType<typeof quotationBody>;

// ── customers ────────────────────────────────────────────────────────────────

export type CustomerFilter = 'all' | 'business' | 'personal' | 'likely_business';
export type AccountType = 'individual' | 'enterprise';
export type CustomerChange = {
  at: string; byName: string | null; source: 'signup' | 'customer' | 'accounts';
  from: AccountType | null; to: AccountType; reason: string | null;
  before: { legalName?: string; tradeName?: string; gstin?: string } | null;
  after: { legalName?: string; tradeName?: string; gstin?: string } | null;
};
export type Customer = {
  id: string; name: string; email: string | null; phone: string | null; isGuest: boolean; createdAt: string;
  accountType: AccountType; accountTypePending: boolean;
  business: { legalName: string; tradeName?: string; gstin: string } | null;
  likelyBusiness: boolean; changes?: CustomerChange[];
};
export type CustomerPage = { customers: Customer[]; nextCursor: string | null };
export type AccountTypeBody = ReturnType<typeof accountTypeBody>;

// ── past sales ───────────────────────────────────────────────────────────────

export type PastSale = {
  id: string;
  saleDate: string;
  invoiceNo: string;
  customer: { name: string; phone: string; email: string; city: string; state: string };
  business: { legalName: string; gstin: string } | null;
  vehicle: string;
  channel: string | null;
  items: { product: string | null; name: string; quantity: number; price: number }[];
  itemsTotal: number;
  discount: number;
  gstAmount: number | null;
  totalAmount: number;
  amountMismatch: boolean;
  paymentMethod: string;
  notes: string;
  soldBy: { id: string; name: string } | null;
  enteredBy: string;
  enteredAt: string;
  batchId: string | null;
  deleted: { at: string | null; by: string } | null;
  version: string | null;
  can: { edit: boolean; delete: boolean; restore: boolean };
  history?: { at: string; by: string; action: 'created' | 'edited' | 'deleted' | 'restored'; changes: { field: string; from: string; to: string }[] }[];
};
export type PastSalePage = { sales: PastSale[]; nextCursor: string | null; summary?: { count: number; total: number | null; capped: boolean } };
export type PastSaleFilters = { q?: string; from?: string; to?: string; deleted?: boolean; cursor?: string | null; filters?: ListQuery };

/** What each salesman sold over the dates (deleted ones never count). The server scopes it like the list. */
export type PastSaleTotals = { sellers: { id: string | null; name: string; sales: number; value: number }[]; total: { sales: number; value: number } };

export type PastSaleBody = ReturnType<typeof pastSaleBody>;
export type PastSaleSeller = { id: string; name: string; current: boolean };
/** What a save answers: the sale as the server stored it, and anything it wants the person to know. */
export type PastSaleSaved = { sale: PastSale; warnings: string[] };

export const PAST_SALE_CHANNEL: Record<string, string> = {
  store: 'Store', phone: 'Phone', whatsapp: 'WhatsApp', home_visit: 'Home visit', event: 'Event', other: 'Other',
};
export const PAST_SALE_PAYMENT: Record<string, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', other: 'Other',
};

// ── ratings ──────────────────────────────────────────────────────────────────

export type RatingRow = { salesperson: { id: string; name: string; team: string }; count: number; average: number; low: number; flagged: number };
/** The customer's rating of our team on one order. `rating` only comes to managers; `rated` tells a salesman it is done. */
export type OrderRating = {
  rating: {
    stars: number; comment: string; source: 'link' | 'account' | 'salesperson-link'; createdAt: string; editCount: number;
    salesperson: { id: string; name: string } | null; sentBy: { id: string; name: string } | null; sameNetworkAsSender: boolean;
  } | null;
  rated: boolean;
  canShareLink: boolean;
};
export type RatingLink = { url: string; message: string; whatsappUrl: string; expiresAt: string };
export type RatingMonth = { month: string; rows: RatingRow[] };

const Q = '/staff/sales/quotations';
const PS = '/staff/past-sales';

/** Exported for tests: the exact paths. */
export const salesPaths = {
  products: (q: string) => `/staff/sales/products?q=${enc(q.trim())}`,
  quotations: () => Q,
  quotation: (id: string) => `${Q}/${enc(id)}`,
  requestApproval: (id: string) => `${Q}/${enc(id)}/approval/request`,
  acceptQuotation: (id: string) => `${Q}/${enc(id)}/accept`,
  cancelQuotation: (id: string) => `${Q}/${enc(id)}/cancel`,
  carkart: (id: string, what: 'claim' | 'share') => `${Q}/${enc(id)}/${what}`,
  holdQuotation: (id: string) => `${Q}/${enc(id)}/hold`,
  resumeQuotation: (id: string) => `${Q}/${enc(id)}/resume`,
  customers: (o: { filter: CustomerFilter; q?: string; cursor?: string | null; limit?: number }) =>
    withQuery('/staff/customers', { filter: o.filter, q: o.q?.trim(), cursor: o.cursor, limit: o.limit ? String(o.limit) : undefined }),
  customer: (id: string) => `/staff/customers/${enc(id)}`,
  accountType: (id: string) => `/staff/customers/${enc(id)}/account-type`,
  pastSales: (o: PastSaleFilters) => withQuery(PS, { ...o.filters, q: o.q?.trim() || o.filters?.q, from: o.from, to: o.to, deleted: o.deleted ? '1' : '', cursor: o.cursor }),
  pastSale: (id: string) => `${PS}/${enc(id)}`,
  restorePastSale: (id: string) => `${PS}/${enc(id)}/restore`,
  pastSaleSellers: () => `${PS}/sellers`,
  pastSaleTotals: (o: { from?: string; to?: string; seller?: string }) => withQuery(`${PS}/totals`, { from: o.from, to: o.to, seller: o.seller }),
  orderRating: (orderId: string) => `/order-ratings/panel/order/${enc(orderId)}`,
  ratings: (month: string) => `/order-ratings/panel/monthly?month=${enc(month)}`,
};

export interface SalesApi {
  /** Catalogue picker. Fewer than 2 letters never reaches the server. */
  products(q: string): Promise<SalesProduct[]>;
  /** The quotation with the form's fields (buyer, product ids, editAfterAccept). */
  quotation(id: string): Promise<SalesQuotation>;
  /** `lead`: the lead it is made from; the server links the two and checks this person may quote it. */
  createQuotation(body: QuotationBody, lead?: QuoteLeadRef): Promise<SalesQuotation>;
  leadQuotations(kind: QuoteLeadKind, id: string): Promise<LeadQuote[]>;
  leadPrefill(kind: QuoteLeadKind, id: string): Promise<LeadPrefill>;
  quotesToChase(cursor?: string | null): Promise<QuoteChasePage>;
  updateQuotation(id: string, body: QuotationBody): Promise<SalesQuotation>;
  requestApproval(id: string, reason: string): Promise<SalesQuotation>;
  /** The client agreed: the server re-checks prices and stock and creates the order. Answers with its id only. */
  acceptQuotation(id: string): Promise<{ orderId: string }>;
  cancelQuotation(id: string): Promise<void>;
  /** A Carkart request: take it (the first seller wins), or show this version to the buyer in their app. */
  carkartRequest(id: string, what: 'claim' | 'share'): Promise<SalesQuotation>;
  /** "On hold — customer thinking" until a follow-up day (YYYY-MM-DD). Prices stay as they are. */
  holdQuotation(id: string, body: { until: string; note: string }): Promise<void>;
  resumeQuotation(id: string): Promise<void>;
  customers(o: { filter: CustomerFilter; q?: string; cursor?: string | null; limit?: number }): Promise<CustomerPage>;
  customer(id: string): Promise<Customer>;
  setAccountType(id: string, body: AccountTypeBody): Promise<Customer>;
  pastSales(o: PastSaleFilters): Promise<PastSalePage>;
  pastSale(id: string): Promise<PastSale>;
  deletePastSale(id: string): Promise<void>;
  restorePastSale(id: string): Promise<void>;
  createPastSale(body: PastSaleBody): Promise<PastSaleSaved>;
  /** `body.version` is the sale as it was read: the server refuses if it changed since. */
  updatePastSale(id: string, body: PastSaleBody): Promise<PastSaleSaved>;
  pastSaleSellers(): Promise<PastSaleSeller[]>;
  pastSaleTotals(o: { from?: string; to?: string; seller?: string }): Promise<PastSaleTotals>;
  ratings(month: string): Promise<RatingMonth>;
  orderRating(orderId: string): Promise<OrderRating>;
  /** A link for the customer to rate our team. Nothing is sent: the salesman sends the message. */
  ratingLink(orderId: string): Promise<RatingLink>;
}

export function createSalesApi(http: Http): SalesApi {
  return {
    products: async (q) => (q.trim().length < 2 ? [] : (await http.get<{ products: SalesProduct[] }>(salesPaths.products(q))).products),
    quotation: async (id) => (await http.get<{ quotation: SalesQuotation }>(salesPaths.quotation(id))).quotation,
    createQuotation: async (body, lead) =>
      (await http.post<{ quotation: SalesQuotation }>(salesPaths.quotations(), lead ? { ...body, lead: { kind: lead.kind, id: lead.id } } : body)).quotation,
    leadQuotations: async (kind, id) => (await http.get<{ quotations: LeadQuote[] }>(leadQuotePaths.list(kind, id))).quotations,
    leadPrefill: (kind, id) => http.get<LeadPrefill>(leadQuotePaths.prefill(kind, id)),
    quotesToChase: (cursor) => http.get<QuoteChasePage>(leadQuotePaths.chase(cursor)),
    updateQuotation: async (id, body) => (await http.put<{ quotation: SalesQuotation }>(salesPaths.quotation(id), body)).quotation,
    requestApproval: async (id, reason) =>
      (await http.post<{ quotation: SalesQuotation }>(salesPaths.requestApproval(id), { reason: reason.trim() })).quotation,
    acceptQuotation: async (id) => ({ orderId: (await http.post<{ orderId: string }>(salesPaths.acceptQuotation(id), {})).orderId }),
    cancelQuotation: async (id) => { await http.post(salesPaths.cancelQuotation(id), {}); },
    carkartRequest: async (id, what) => (await http.post<{ quotation: SalesQuotation }>(salesPaths.carkart(id, what), {})).quotation,
    holdQuotation: async (id, body) => { await http.post(salesPaths.holdQuotation(id), { until: body.until, note: body.note.trim() }); },
    resumeQuotation: async (id) => { await http.post(salesPaths.resumeQuotation(id), {}); },
    customers: (o) => http.get<CustomerPage>(salesPaths.customers(o)),
    customer: async (id) => (await http.get<{ customer: Customer }>(salesPaths.customer(id))).customer,
    setAccountType: async (id, body) => (await http.put<{ customer: Customer }>(salesPaths.accountType(id), body)).customer,
    pastSales: (o) => http.get<PastSalePage>(salesPaths.pastSales(o)),
    pastSale: async (id) => (await http.get<{ sale: PastSale }>(salesPaths.pastSale(id))).sale,
    deletePastSale: async (id) => { await http.del(salesPaths.pastSale(id)); },
    restorePastSale: async (id) => { await http.post(salesPaths.restorePastSale(id), {}); },
    createPastSale: async (body) => {
      const r = await http.post<{ sale: PastSale; warnings?: string[] }>(PS, body);
      return { sale: r.sale, warnings: r.warnings ?? [] };
    },
    updatePastSale: async (id, body) => {
      const r = await http.put<{ sale: PastSale; warnings?: string[] }>(salesPaths.pastSale(id), body);
      return { sale: r.sale, warnings: r.warnings ?? [] };
    },
    pastSaleSellers: async () => (await http.get<{ sellers: PastSaleSeller[] }>(salesPaths.pastSaleSellers())).sellers,
    pastSaleTotals: (o) => http.get<PastSaleTotals>(salesPaths.pastSaleTotals(o)),
    ratings: (month) => http.get<RatingMonth>(salesPaths.ratings(month)),
    orderRating: (id) => http.get<OrderRating>(salesPaths.orderRating(id)),
    ratingLink: (id) => http.post<RatingLink>(`${salesPaths.orderRating(id)}/share-link`, {}),
  };
}
