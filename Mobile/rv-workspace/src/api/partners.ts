/**
 * Supplier partners — procurement's review of the Autobacs Partner app (RV web:
 * /team/partners, components/procurement/partners/api.ts), the same endpoints
 * under /procurement/partners (procurement staff or the admin; the services' guard):
 *
 *   GET  /counts
 *   GET  /accounts?status=&after=         GET /accounts/:id
 *   POST /accounts/:id/approve            { mode:'new' } | { mode:'link', supplierId, copyBank }
 *   POST /accounts/:id/{request-changes,reject,suspend,unsuspend}   { note }
 *   GET  /listings?status=&after=         GET /listings/:id
 *   POST /listings/:id/{request-changes,reject}                      { note }
 *   GET  /stock?stock=&after=             (read only — never the website's in / low / out)
 *   GET  /price-reviews?status=&after=
 *   POST /price-reviews/:id/apply         { price, override?, overrideReason? }
 *   POST /price-reviews/:id/keep          { override?, overrideReason? }
 *   GET  /margin-rules                    (read only here)
 *
 * MONEY PATH (apply changes the live website price). The phone works out no
 * price and no margin: it prints the server's suggestedPrice / margins and sends
 * the typed whole-rupee price for the server to check (BELOW_COST / BELOW_FLOOR
 * come back as its message). Nothing is optimistic.
 * Version / idempotency: RV web sends NONE on account actions, listing
 * ask-to-fix / reject, or price reviews — the server compares-and-sets on the
 * record's status, so a second press returns the same decision or a 409 with
 * its message. The only version field the web has is a listing's `rev`, on
 * approve-new / approve-link, which stay on RV web (they need the product form,
 * categories and images).
 */
import type { Http } from './http';

const enc = encodeURIComponent;
const BASE = '/procurement/partners';

export type PartnerCounts = { accounts: number; listings: number; priceReviews: number; total: number };

export type PartnerAccountStatus = 'in_review' | 'changes_requested' | 'approved' | 'suspended' | 'rejected';
export type PartnerAccountRow = {
  id: string; companyName: string; contactName: string; email: string; phone: string; city: string;
  status: PartnerAccountStatus; submittedAt: string | null; reviewedAt: string | null; reviewedByName: string; supplierId: string | null;
  createdByStaffName?: string; mustChangePassword?: boolean;
};
export type PossibleSupplier = { id: string; name: string; gstin: string; phone: string; accountMasked: string; ifsc: string; upiId: string };
export type PartnerAccount = PartnerAccountRow & {
  address: string; gstin: string; pan: string; reviewNote: string; createdAt: string | null;
  documents: { gstCertificate: { contentType: string } | null; cancelledCheque: { contentType: string } | null };
  bank: { accountName: string; accountNumber: string; accountLast4: string; ifsc: string; upiId: string };
  possibleSuppliers: PossibleSupplier[];
  linkedSupplier?: { id: string; name: string; bankChangedAt: string | null } | null;
};
export type ApproveAccountInput = { mode: 'new' } | { mode: 'link'; supplierId: string; copyBank: boolean };
export type PartnerAccountAction = 'request-changes' | 'reject' | 'suspend' | 'unsuspend';

export type PartnerListingStatus = 'submitted' | 'changes_requested' | 'live' | 'rejected' | 'withdrawn';
/** The coarse website enum — never a quantity. */
export type PartnerAvailability = 'in' | 'low' | 'out';
export type PartnerListingRow = {
  id: string; companyName: string; status: PartnerListingStatus; rev: number; title: string; brand: string; partNumber: string;
  costPaise: number; gstPct: number; availability: PartnerAvailability; imageCount: number; submittedAt: string | null;
  productId: string | null; editedSinceLive: boolean;
};
export type PartnerProductCard = { id: string; name: string; slug: string; sku: string; price: number; stock: string; isActive: boolean; productType: string; image: string };
export type PartnerMarginRule = { targetBp: number; floorBp: number; source?: string };
export type PartnerPricing = {
  costPaise: number; gstPct: number; rule: PartnerMarginRule; suggestedPrice: number;
  currentPrice?: number; currentMarginBp?: number; currentBelowFloor?: boolean; currentBelowCost?: boolean;
};
/** The supplier's OWN stock count — never the website's in / low / out. */
export type PartnerStockState = 'ok' | 'low' | 'out' | 'untracked';
export type PartnerStockInfo = { tracked: boolean; qty: number; lowAt: number; state: PartnerStockState };
export type PartnerStockMove = {
  id: string; listingId: string; variantId: string | null; title: string; variantName: string;
  reason: string; delta: number; qtyAfter: number; note: string; at: string | null;
};
export type PartnerListing = PartnerListingRow & {
  supplier: { id: string; companyName: string; status: string; city: string; phone: string } | null;
  description: string; fits: string; categoryHint: string; specs: { label: string; value: string }[];
  dispatchDays: number; reviewNote: string; reviewedByName: string; drivesStock: boolean;
  product: PartnerProductCard | null; duplicates: PartnerProductCard[]; pricing: PartnerPricing;
  stock: PartnerStockInfo; recentMoves: PartnerStockMove[];
};
export type PartnerStockRow = {
  id: string; companyName: string; status: PartnerListingStatus | 'draft'; title: string; brand: string; sku: string;
  partNumber: string; costPaise: number; variants: { name: string; sku: string; qty: number }[]; stock: PartnerStockInfo; productId: string | null; updatedAt: string | null;
};

export type PriceReviewStatus = 'pending' | 'applied' | 'kept' | 'superseded';
export type PriceReview = {
  id: string; status: PriceReviewStatus; listingId: string; productId: string;
  productName: string; productSlug: string; listingTitle: string; companyName: string;
  oldCostPaise: number; newCostPaise: number; gstPct: number; priceAtRaise: number; currentPrice: number | null;
  suggestedPrice: number; marginBp: number; currentMarginBp?: number; currentBelowFloor?: boolean; currentBelowCost?: boolean;
  floorBp?: number; decidedPrice: number | null; decidedByName: string; decidedAt: string | null; note: string; createdAt: string | null;
};
export type PriceOverride = { override?: boolean; overrideReason?: string };

export type MarginRuleRow = { key: string; categoryId: string | null; categoryName: string; targetBp: number; floorBp: number; updatedByName: string; updatedAt: string | null };
export type MarginRules = { builtIn: PartnerMarginRule; default: MarginRuleRow | null; categories: MarginRuleRow[] };

export type PartnerPage<T> = { items: T[]; nextCursor: string | null };

const qs = (params: Record<string, string>) =>
  Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${k}=${enc(v)}`).join('&');
const list = (what: string, params: Record<string, string>) => {
  const q = qs(params);
  return `${BASE}/${what}${q ? `?${q}` : ''}`;
};

/** Exported for tests: the exact paths. */
export const partnerPaths = {
  counts: `${BASE}/counts`,
  accounts: (status: string, after = '') => list('accounts', { status, after }),
  account: (id: string) => `${BASE}/accounts/${enc(id)}`,
  approveAccount: (id: string) => `${BASE}/accounts/${enc(id)}/approve`,
  accountAction: (id: string, action: PartnerAccountAction) => `${BASE}/accounts/${enc(id)}/${action}`,
  listings: (status: string, after = '') => list('listings', { status, after }),
  listing: (id: string) => `${BASE}/listings/${enc(id)}`,
  listingAction: (id: string, action: 'request-changes' | 'reject') => `${BASE}/listings/${enc(id)}/${action}`,
  stock: (stock: string, after = '') => list('stock', { stock, after }),
  priceReviews: (status: string, after = '') => list('price-reviews', { status, after }),
  applyPrice: (id: string) => `${BASE}/price-reviews/${enc(id)}/apply`,
  keepPrice: (id: string) => `${BASE}/price-reviews/${enc(id)}/keep`,
  marginRules: `${BASE}/margin-rules`,
};

export interface PartnersApi {
  counts(): Promise<PartnerCounts>;
  accounts(status: PartnerAccountStatus, after: string | null): Promise<PartnerPage<PartnerAccountRow>>;
  account(id: string): Promise<PartnerAccount>;
  approveAccount(id: string, body: ApproveAccountInput): Promise<{ account: PartnerAccount; bankChanged: boolean }>;
  accountAction(id: string, action: PartnerAccountAction, note: string): Promise<PartnerAccount>;
  listings(status: PartnerListingStatus, after: string | null): Promise<PartnerPage<PartnerListingRow>>;
  listing(id: string): Promise<PartnerListing>;
  listingAction(id: string, action: 'request-changes' | 'reject', note: string): Promise<void>;
  stock(state: '' | 'ok' | 'low' | 'out', after: string | null): Promise<PartnerPage<PartnerStockRow>>;
  priceReviews(status: PriceReviewStatus, after: string | null): Promise<PartnerPage<PriceReview>>;
  /** `price` is what was typed, as whole rupees — the server checks it against the supplier's price and the floor. */
  applyPrice(id: string, body: PriceOverride & { price: number }): Promise<PriceReview>;
  keepPrice(id: string, body: PriceOverride): Promise<PriceReview>;
  marginRules(): Promise<MarginRules>;
}

type RawPage<T> = { items?: T[]; nextCursor?: string | null };
const page = <T,>(r: RawPage<T>): PartnerPage<T> => ({ items: r.items ?? [], nextCursor: r.nextCursor || null });

export function createPartnersApi(http: Http): PartnersApi {
  return {
    counts: async () => (await http.get<{ counts: PartnerCounts }>(partnerPaths.counts)).counts,
    accounts: async (status, after) => page(await http.get<RawPage<PartnerAccountRow>>(partnerPaths.accounts(status, after ?? ''))),
    account: async (id) => (await http.get<{ account: PartnerAccount }>(partnerPaths.account(id))).account,
    async approveAccount(id, body) {
      const r = await http.post<{ account: PartnerAccount; bankChanged?: boolean }>(partnerPaths.approveAccount(id), body);
      return { account: r.account, bankChanged: r.bankChanged === true };
    },
    accountAction: async (id, action, note) =>
      (await http.post<{ account: PartnerAccount }>(partnerPaths.accountAction(id, action), { note })).account,
    listings: async (status, after) => page(await http.get<RawPage<PartnerListingRow>>(partnerPaths.listings(status, after ?? ''))),
    listing: async (id) => (await http.get<{ listing: PartnerListing }>(partnerPaths.listing(id))).listing,
    async listingAction(id, action, note) { await http.post(partnerPaths.listingAction(id, action), { note }); },
    stock: async (state, after) => page(await http.get<RawPage<PartnerStockRow>>(partnerPaths.stock(state, after ?? ''))),
    priceReviews: async (status, after) => page(await http.get<RawPage<PriceReview>>(partnerPaths.priceReviews(status, after ?? ''))),
    applyPrice: async (id, body) => (await http.post<{ review: PriceReview }>(partnerPaths.applyPrice(id), body)).review,
    keepPrice: async (id, body) => (await http.post<{ review: PriceReview }>(partnerPaths.keepPrice(id), body)).review,
    marginRules: async () => (await http.get<{ rules: MarginRules }>(partnerPaths.marginRules)).rules,
  };
}
