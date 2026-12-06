/**
 * The sales pages of the RV web staff panel, through its own endpoints (nothing
 * new on the server), called with the app's Bearer login:
 *
 *   Quotation form   GET  /staff/sales/products?q=            catalogue picker with the server's current prices (2+ letters)
 *                    POST /staff/sales/quotations             new quotation
 *                    PUT  /staff/sales/quotations/:id         edit → a new version; an accepted, unpaid one re-opens
 *                    POST /staff/sales/quotations/:id/approval/request { reason }   ask the GTM head / admin (above the limit)
 *   Customers        GET  /staff/customers?filter&q&cursor, GET /staff/customers/:id,
 *                    PUT  /staff/customers/:id/account-type { accountType, business?, reason, expectedType }   (accounts, admin)
 *   Past sales       GET  /staff/past-sales?q&from&to&deleted&cursor, GET /staff/past-sales/:id,
 *                    DELETE /staff/past-sales/:id, POST /staff/past-sales/:id/restore   (accounts, admin: `can.*` on each sale)
 *   Sales ratings    GET  /order-ratings/panel/monthly?month=YYYY-MM   (read only; admin all, a team head their team)
 *
 * The server checks every request and decides who may. Every amount on a
 * quotation or a past sale is the server's; nothing here works out money. The
 * quotation endpoints take no version or idempotency key (RV web sends none):
 * a save answers with the quotation as it now is, and the screens show only that.
 */
import type { Http } from './http';
import type { Quotation } from './work';
import type { quotationBody, accountTypeBody } from '../lib/sales';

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

/** One quotation as GET /staff/sales/quotations/:id sends it — the list shape plus what the form needs. */
export type SalesQuotation = Omit<Quotation, 'customer' | 'items'> & {
  customer: { name?: string; phone?: string; email?: string; city?: string; alternatePhone?: string; whatsappOptIn?: boolean };
  items: (Quotation['items'][number] & { product?: string | null; variantId?: string | null })[];
  buyer?: {
    type: 'individual' | 'enterprise'; legalName: string; gstin: string;
    billingAddress: { addressLine1?: string; addressLine2?: string; city?: string; postalCode?: string } | null;
  };
  updatedAt?: string;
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
export type PastSaleFilters = { q?: string; from?: string; to?: string; deleted?: boolean; cursor?: string | null };

export const PAST_SALE_CHANNEL: Record<string, string> = {
  store: 'Store', phone: 'Phone', whatsapp: 'WhatsApp', home_visit: 'Home visit', event: 'Event', other: 'Other',
};
export const PAST_SALE_PAYMENT: Record<string, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', other: 'Other',
};

// ── ratings ──────────────────────────────────────────────────────────────────

export type RatingRow = { salesperson: { id: string; name: string; team: string }; count: number; average: number; low: number; flagged: number };
export type RatingMonth = { month: string; rows: RatingRow[] };

const Q = '/staff/sales/quotations';
const PS = '/staff/past-sales';

/** Exported for tests: the exact paths. */
export const salesPaths = {
  products: (q: string) => `/staff/sales/products?q=${enc(q.trim())}`,
  quotations: () => Q,
  quotation: (id: string) => `${Q}/${enc(id)}`,
  requestApproval: (id: string) => `${Q}/${enc(id)}/approval/request`,
  customers: (o: { filter: CustomerFilter; q?: string; cursor?: string | null }) =>
    withQuery('/staff/customers', { filter: o.filter, q: o.q?.trim(), cursor: o.cursor }),
  customer: (id: string) => `/staff/customers/${enc(id)}`,
  accountType: (id: string) => `/staff/customers/${enc(id)}/account-type`,
  pastSales: (o: PastSaleFilters) => withQuery(PS, { q: o.q?.trim(), from: o.from, to: o.to, deleted: o.deleted ? '1' : '', cursor: o.cursor }),
  pastSale: (id: string) => `${PS}/${enc(id)}`,
  restorePastSale: (id: string) => `${PS}/${enc(id)}/restore`,
  ratings: (month: string) => `/order-ratings/panel/monthly?month=${enc(month)}`,
};

export interface SalesApi {
  /** Catalogue picker. Fewer than 2 letters never reaches the server. */
  products(q: string): Promise<SalesProduct[]>;
  /** The quotation with the form's fields (buyer, product ids, editAfterAccept). */
  quotation(id: string): Promise<SalesQuotation>;
  createQuotation(body: QuotationBody): Promise<SalesQuotation>;
  updateQuotation(id: string, body: QuotationBody): Promise<SalesQuotation>;
  requestApproval(id: string, reason: string): Promise<SalesQuotation>;
  customers(o: { filter: CustomerFilter; q?: string; cursor?: string | null }): Promise<CustomerPage>;
  customer(id: string): Promise<Customer>;
  setAccountType(id: string, body: AccountTypeBody): Promise<Customer>;
  pastSales(o: PastSaleFilters): Promise<PastSalePage>;
  pastSale(id: string): Promise<PastSale>;
  deletePastSale(id: string): Promise<void>;
  restorePastSale(id: string): Promise<void>;
  ratings(month: string): Promise<RatingMonth>;
}

export function createSalesApi(http: Http): SalesApi {
  return {
    products: async (q) => (q.trim().length < 2 ? [] : (await http.get<{ products: SalesProduct[] }>(salesPaths.products(q))).products),
    quotation: async (id) => (await http.get<{ quotation: SalesQuotation }>(salesPaths.quotation(id))).quotation,
    createQuotation: async (body) => (await http.post<{ quotation: SalesQuotation }>(salesPaths.quotations(), body)).quotation,
    updateQuotation: async (id, body) => (await http.put<{ quotation: SalesQuotation }>(salesPaths.quotation(id), body)).quotation,
    requestApproval: async (id, reason) =>
      (await http.post<{ quotation: SalesQuotation }>(salesPaths.requestApproval(id), { reason: reason.trim() })).quotation,
    customers: (o) => http.get<CustomerPage>(salesPaths.customers(o)),
    customer: async (id) => (await http.get<{ customer: Customer }>(salesPaths.customer(id))).customer,
    setAccountType: async (id, body) => (await http.put<{ customer: Customer }>(salesPaths.accountType(id), body)).customer,
    pastSales: (o) => http.get<PastSalePage>(salesPaths.pastSales(o)),
    pastSale: async (id) => (await http.get<{ sale: PastSale }>(salesPaths.pastSale(id))).sale,
    deletePastSale: async (id) => { await http.del(salesPaths.pastSale(id)); },
    restorePastSale: async (id) => { await http.post(salesPaths.restorePastSale(id), {}); },
    ratings: (month) => http.get<RatingMonth>(salesPaths.ratings(month)),
  };
}
