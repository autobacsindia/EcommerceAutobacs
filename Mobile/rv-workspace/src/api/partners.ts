/**
 * Supplier partners — procurement's review of the RV Partner app (RV web:
 * /team/partners, components/procurement/partners/api.ts), the same endpoints
 * under /procurement/partners (procurement staff or the admin; the services' guard):
 *
 *   GET  /counts
 *   GET  /accounts?status=&after=         GET /accounts/:id
 *   POST /accounts/:id/approve            { mode:'new' } | { mode:'link', supplierId, copyBank }
 *   POST /accounts/:id/{request-changes,reject,suspend,unsuspend}   { note }
 *   POST /accounts                        { mode, supplierId?, companyName, contactName, email, phone, city }   make the login
 *   POST /accounts/:id/reset-password     {}      a new temporary password; the old one stops working
 *   GET  /accounts/:id/documents/gst-certificate | cancelled-cheque      the private file
 *   GET  /listings?status=&after=         GET /listings/:id         GET /listings/:id/images/:index (private photo)
 *   GET  /listings/:id/stock-moves?after= the supplier's whole stock history
 *   POST /listings/:id/quote              { categories, price }      the server's pricing figures for a typed price (read only)
 *   POST /listings/:id/approve-new        { rev, product, price, keepHidden, imageIndexes, drivesStock, override?, overrideReason? }
 *   POST /listings/:id/approve-link       { rev, productId, setPrice, price?, override?, overrideReason? }
 *   POST /listings/:id/{request-changes,reject}                      { note }
 *   GET  /stock?stock=&after=             (read only — never the website's in / low / out)
 *   GET  /price-reviews?status=&after=
 *   POST /price-reviews/:id/apply         { price, override?, overrideReason? }
 *   POST /price-reviews/:id/keep          { override?, overrideReason? }
 *   GET  /margin-rules
 *   PUT  /margin-rules                    { categoryId: null | id, targetPct, floorPct }   (percent as typed, e.g. "30" or "27.5")
 *   DELETE /margin-rules/:categoryId      the category goes back to the default
 *   GET  /categories[?page=]              the website's categories, for "new product" and a category rule
 *
 * A temporary password comes back ONCE, in the answer to those two calls. Callers keep it in screen state
 * only: never in the query or mutation cache, a log, a toast or storage.
 *
 * MONEY PATH (apply changes the live website price). The phone works out no
 * price and no margin: it prints the server's suggestedPrice / margins and sends
 * the typed whole-rupee price for the server to check (BELOW_COST / BELOW_FLOOR
 * come back as its message). Nothing is optimistic.
 * Version / idempotency: RV web sends NONE on account actions, listing
 * ask-to-fix / reject, price reviews or margin rules — the server
 * compares-and-sets on the record's status (a margin rule is a plain upsert), so
 * a second press returns the same decision or a 409 with its message. Approving
 * a listing carries the listing's `rev`: if the supplier edited it meanwhile the
 * server answers 409 LISTING_CHANGED and nothing goes live; a repeat press after
 * it went live returns the same product.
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
export type PartnerRoles = { warehouse: boolean; buyer: boolean };
export type PartnerAccount = PartnerAccountRow & {
  address: string; gstin: string; pan: string; reviewNote: string; createdAt: string | null;
  documents: { gstCertificate: { contentType: string } | null; cancelledCheque: { contentType: string } | null };
  bank: { accountName: string; accountNumber: string; accountLast4: string; ifsc: string; upiId: string };
  possibleSuppliers: PossibleSupplier[];
  /** Which parts of the Partner app they have. Older accounts carry none = warehouse only. */
  roles?: Partial<PartnerRoles> | null;
  linkedSupplier?: { id: string; name: string; bankChangedAt: string | null } | null;
};
export type ApproveAccountInput = { mode: 'new' } | { mode: 'link'; supplierId: string; copyBank: boolean };
export type PartnerAccountAction = 'request-changes' | 'reject' | 'suspend' | 'unsuspend';

/** Making a login for a supplier we already buy from ('link', with supplierId) or a new one. */
export type CreateLoginInput = {
  mode: 'new' | 'link'; supplierId?: string; companyName: string; contactName: string; email: string; phone: string; city: string;
};
export type LoginCredentials = {
  account: { id: string; companyName: string; phone: string };
  credentials: { email: string; temporaryPassword: string };
};
export type PartnerDocument = 'gst-certificate' | 'cancelled-cheque';

export type PriceOverride = { override?: boolean; overrideReason?: string };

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
/** The supplier's own record of the part (their codes, warranty, size, fitment, variants). */
export type PartnerInventory = {
  sku: string; barcode: string; hsnCode: string; mrpPaise: number | null; warrantyMonths: number | null; warrantyNote: string;
  weightGrams: number | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null;
  fitment: { make: string; model: string; yearFrom: number | null; yearTo: number | null }[];
  variants: { id: string; name: string; sku: string; barcode: string; costPaise: number | null; qty: number }[];
};
/** How the product will show on the website (approve-new). The server cleans and checks every field. */
export type PartnerProductForm = {
  name: string; description: string; shortDescription: string; categories: string[]; brand: string; sku: string;
  specifications: { key: string; value: string }[];
};
export type ApproveNewInput = PriceOverride & {
  rev: number; product: PartnerProductForm; price: number; keepHidden: boolean; imageIndexes: number[]; drivesStock: boolean;
};
export type ApproveLinkInput = PriceOverride & { rev: number; productId: string; setPrice: boolean; price?: number };
export type ApproveListingResult = { listing: PartnerListingRow | null; product: PartnerProductCard | null; created: boolean };
export type WebsiteCategory = { id: string; name: string };

export type PartnerListing = PartnerListingRow & {
  images?: { index: number; contentType: string }[];
  inventory?: PartnerInventory;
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
  accountRoles: (id: string) => `${BASE}/accounts/${enc(id)}/roles`,
  accountAction: (id: string, action: PartnerAccountAction) => `${BASE}/accounts/${enc(id)}/${action}`,
  resetLogin: (id: string) => `${BASE}/accounts/${enc(id)}/reset-password`,
  document: (id: string, kind: PartnerDocument) => `${BASE}/accounts/${enc(id)}/documents/${kind}`,
  stockMoves: (id: string, after = '') => list(`listings/${enc(id)}/stock-moves`, { after }),
  listings: (status: string, after = '') => list('listings', { status, after }),
  listing: (id: string) => `${BASE}/listings/${enc(id)}`,
  listingAction: (id: string, action: 'request-changes' | 'reject') => `${BASE}/listings/${enc(id)}/${action}`,
  /** As the app's signed-in image loader names a file on the API host. */
  listingImage: (id: string, index: number) => `/api/v1${BASE}/listings/${enc(id)}/images/${index}`,
  quote: (id: string) => `${BASE}/listings/${enc(id)}/quote`,
  approveNew: (id: string) => `${BASE}/listings/${enc(id)}/approve-new`,
  approveLink: (id: string) => `${BASE}/listings/${enc(id)}/approve-link`,
  marginRule: (categoryId: string) => `${BASE}/margin-rules/${enc(categoryId)}`,
  categories: (page = 1) => (page > 1 ? `/categories?page=${page}` : '/categories'),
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
  setAccountRoles(id: string, roles: PartnerRoles): Promise<PartnerAccount>;
  accountAction(id: string, action: PartnerAccountAction, note: string): Promise<PartnerAccount>;
  /** The answer carries the temporary password, this once. Do not cache it. */
  createLogin(body: CreateLoginInput): Promise<LoginCredentials>;
  resetLogin(id: string): Promise<LoginCredentials>;
  /** Downloads one of the supplier's papers for the phone's viewer; the file's address. */
  document(id: string, kind: PartnerDocument, contentType: string): Promise<string>;
  stockMoves(id: string, after: string | null): Promise<PartnerPage<PartnerStockMove>>;
  listings(status: PartnerListingStatus, after: string | null): Promise<PartnerPage<PartnerListingRow>>;
  listing(id: string): Promise<PartnerListing>;
  listingAction(id: string, action: 'request-changes' | 'reject', note: string): Promise<void>;
  stock(state: '' | 'ok' | 'low' | 'out', after: string | null): Promise<PartnerPage<PartnerStockRow>>;
  priceReviews(status: PriceReviewStatus, after: string | null): Promise<PartnerPage<PriceReview>>;
  /** `price` is what was typed, as whole rupees — the server checks it against the supplier's price and the floor. */
  applyPrice(id: string, body: PriceOverride & { price: number }): Promise<PriceReview>;
  keepPrice(id: string, body: PriceOverride): Promise<PriceReview>;
  marginRules(): Promise<MarginRules>;
  /** The SERVER's figures for this listing at a typed price and category (margin, below floor / cost, suggested). Changes nothing. */
  quoteListing(id: string, body: { categories: string[]; price: number | null }): Promise<PartnerPricing>;
  approveNew(id: string, body: ApproveNewInput): Promise<ApproveListingResult>;
  approveLink(id: string, body: ApproveLinkInput): Promise<ApproveListingResult>;
  /** `targetPct` / `floorPct` exactly as typed ("30", "27.5"); `categoryId: null` is the default rule. Returns the server's rules. */
  setMarginRule(body: { categoryId: string | null; targetPct: string; floorPct: string }): Promise<MarginRules>;
  deleteMarginRule(categoryId: string): Promise<MarginRules>;
  categories(): Promise<WebsiteCategory[]>;
  /** Where one of the supplier's photos is read from (shown with the app's login). */
  listingImageUrl(id: string, index: number): string;
}

/** RV web reads at most ten pages of categories (hooks/queries/useCategories). */
const MAX_CATEGORY_PAGES = 10;
type RawCategories = { categories?: { _id: string; name: string }[]; pagination?: { pages?: number } };
type RawApprove = { listing?: PartnerListingRow; product?: PartnerProductCard | null; created?: boolean };
const approved = (r: RawApprove): ApproveListingResult => ({ listing: r.listing ?? null, product: r.product ?? null, created: r.created === true });

type RawPage<T> = { items?: T[]; nextCursor?: string | null };
const page = <T,>(r: RawPage<T>): PartnerPage<T> => ({ items: r.items ?? [], nextCursor: r.nextCursor || null });

const EXTENSION: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/webp': 'webp' };
/** What the downloaded paper is called on the phone. */
export const documentFileName = (kind: PartnerDocument, contentType: string) => `${kind}.${EXTENSION[contentType] ?? 'jpg'}`;

type Files = { baseUrl: string; download: (url: string, headers: Record<string, string>, fileName: string) => Promise<string> };

export function createPartnersApi(http: Http, files?: Files): PartnersApi {
  return {
    counts: async () => (await http.get<{ counts: PartnerCounts }>(partnerPaths.counts)).counts,
    accounts: async (status, after) => page(await http.get<RawPage<PartnerAccountRow>>(partnerPaths.accounts(status, after ?? ''))),
    account: async (id) => (await http.get<{ account: PartnerAccount }>(partnerPaths.account(id))).account,
    async approveAccount(id, body) {
      const r = await http.post<{ account: PartnerAccount; bankChanged?: boolean }>(partnerPaths.approveAccount(id), body);
      return { account: r.account, bankChanged: r.bankChanged === true };
    },
    setAccountRoles: async (id, roles) => (await http.patch<{ account: PartnerAccount }>(partnerPaths.accountRoles(id), roles)).account,
    accountAction: async (id, action, note) =>
      (await http.post<{ account: PartnerAccount }>(partnerPaths.accountAction(id, action), { note })).account,
    createLogin: (body) => http.post<LoginCredentials>(`${BASE}/accounts`, body),
    resetLogin: (id) => http.post<LoginCredentials>(partnerPaths.resetLogin(id), {}),
    async document(id, kind, contentType) {
      if (!files) throw new Error('Papers cannot be opened here.');
      return files.download(`${files.baseUrl}${partnerPaths.document(id, kind)}`, await http.authHeader(), documentFileName(kind, contentType));
    },
    stockMoves: async (id, after) => page(await http.get<RawPage<PartnerStockMove>>(partnerPaths.stockMoves(id, after ?? ''))),
    listings: async (status, after) => page(await http.get<RawPage<PartnerListingRow>>(partnerPaths.listings(status, after ?? ''))),
    listing: async (id) => (await http.get<{ listing: PartnerListing }>(partnerPaths.listing(id))).listing,
    async listingAction(id, action, note) { await http.post(partnerPaths.listingAction(id, action), { note }); },
    stock: async (state, after) => page(await http.get<RawPage<PartnerStockRow>>(partnerPaths.stock(state, after ?? ''))),
    priceReviews: async (status, after) => page(await http.get<RawPage<PriceReview>>(partnerPaths.priceReviews(status, after ?? ''))),
    applyPrice: async (id, body) => (await http.post<{ review: PriceReview }>(partnerPaths.applyPrice(id), body)).review,
    keepPrice: async (id, body) => (await http.post<{ review: PriceReview }>(partnerPaths.keepPrice(id), body)).review,
    marginRules: async () => (await http.get<{ rules: MarginRules }>(partnerPaths.marginRules)).rules,
    quoteListing: async (id, body) => (await http.post<{ pricing: PartnerPricing }>(partnerPaths.quote(id), body)).pricing,
    approveNew: async (id, body) => approved(await http.post<RawApprove>(partnerPaths.approveNew(id), body)),
    approveLink: async (id, body) => approved(await http.post<RawApprove>(partnerPaths.approveLink(id), body)),
    setMarginRule: async (body) => (await http.put<{ rules: MarginRules }>(partnerPaths.marginRules, body)).rules,
    deleteMarginRule: async (categoryId) => (await http.del<{ rules: MarginRules }>(partnerPaths.marginRule(categoryId))).rules,
    listingImageUrl: (id, index) => partnerPaths.listingImage(id, index),
    async categories() {
      const first = await http.get<RawCategories>(partnerPaths.categories());
      const all = [...(first.categories ?? [])];
      const pages = Math.min(first.pagination?.pages ?? 1, MAX_CATEGORY_PAGES);
      for (let p = 2; p <= pages; p++) all.push(...((await http.get<RawCategories>(partnerPaths.categories(p))).categories ?? []));
      return all.map((c) => ({ id: String(c._id), name: c.name }));
    },
  };
}
