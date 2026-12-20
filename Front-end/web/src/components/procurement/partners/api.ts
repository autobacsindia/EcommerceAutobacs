import apiClient from '@/lib/api-client';

/**
 * Autobacs Partner — procurement's side. The API is /api/procurement/partners
 * (backend routes/procurementPartners.js). Every number shown here is worked out
 * or re-checked by the server; the price maths below only gives instant feedback
 * while typing, and the server refuses a below-cost price whatever this says.
 */

const BASE = '/procurement/partners';
const enc = encodeURIComponent;

export const partnerKeys = {
  all: ['procurement-partners'] as const,
  counts: () => [...partnerKeys.all, 'counts'] as const,
  accounts: (status: string) => [...partnerKeys.all, 'accounts', status] as const,
  account: (id: string) => [...partnerKeys.all, 'account', id] as const,
  listings: (status: string) => [...partnerKeys.all, 'listings', status] as const,
  listing: (id: string) => [...partnerKeys.all, 'listing', id] as const,
  priceReviews: (status: string) => [...partnerKeys.all, 'price-reviews', status] as const,
  priceHistory: (productId: string) => [...partnerKeys.all, 'price-history', productId] as const,
  marginRules: () => [...partnerKeys.all, 'margin-rules'] as const,
  stock: (state: string) => [...partnerKeys.all, 'stock', state] as const,
  stockMoves: (id: string) => [...partnerKeys.all, 'stock-moves', id] as const,
};

export type Counts = { accounts: number; listings: number; priceReviews: number; total: number };

export type AccountStatus = 'in_review' | 'changes_requested' | 'approved' | 'suspended' | 'rejected';
export type AccountRow = {
  id: string; companyName: string; contactName: string; email: string; phone: string; city: string;
  status: AccountStatus; submittedAt: string | null; reviewedAt: string | null; reviewedByName: string; supplierId: string | null;
  /** Set when procurement made the login (not a self sign-up). */
  createdByStaffName?: string;
  /** Still on the temporary password procurement shared. */
  mustChangePassword?: boolean;
  /** Which parts of the Partner app it has. Older servers send none: warehouse only. */
  roles?: PartnerRoles;
};
/** warehouse = keeps its own stock in the app; buyer = buys in bulk from Carkart. */
export type PartnerRoles = { warehouse: boolean; buyer: boolean };
export const rolesOf = (a: Pick<AccountRow, 'roles'>): PartnerRoles => ({ warehouse: a.roles?.warehouse !== false, buyer: a.roles?.buyer === true });
export type PossibleSupplier = { id: string; name: string; gstin: string; phone: string; accountMasked: string; ifsc: string; upiId: string };
export type AccountDetail = AccountRow & {
  address: string; gstin: string; pan: string; reviewNote: string; createdAt: string | null;
  documents: { gstCertificate: { contentType: string } | null; cancelledCheque: { contentType: string } | null };
  bank: { accountName: string; accountNumber: string; accountLast4: string; ifsc: string; upiId: string };
  possibleSuppliers: PossibleSupplier[];
  linkedSupplier?: { id: string; name: string; bankChangedAt: string | null } | null;
};

export type ListingStatus = 'submitted' | 'changes_requested' | 'live' | 'rejected' | 'withdrawn';
export type Availability = 'in' | 'low' | 'out';
export type ListingRow = {
  id: string; companyName: string; status: ListingStatus; rev: number; title: string; brand: string; partNumber: string;
  costPaise: number; gstPct: number; availability: Availability; imageCount: number; submittedAt: string | null;
  productId: string | null; editedSinceLive: boolean;
};
export type ProductCard = {
  id: string; name: string; slug: string; sku: string; price: number; stock: string; isActive: boolean; productType: string; image: string;
};
export type MarginRule = { targetBp: number; floorBp: number; source?: string };
export type Pricing = {
  costPaise: number; gstPct: number; rule: MarginRule; suggestedPrice: number;
  currentPrice?: number; currentMarginBp?: number; currentBelowFloor?: boolean; currentBelowCost?: boolean;
};
/** The supplier's OWN stock record — never the website's in / low / out. */
export type StockState = 'ok' | 'low' | 'out' | 'untracked';
export type StockInfo = { tracked: boolean; qty: number; lowAt: number; state: StockState };
export type StockMove = {
  id: string; listingId: string; variantId: string | null; title: string; variantName: string;
  reason: string; delta: number; qtyAfter: number; note: string; at: string | null;
};
export type Inventory = {
  sku: string; barcode: string; hsnCode: string; mrpPaise: number | null; warrantyMonths: number | null; warrantyNote: string;
  weightGrams: number | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null;
  fitment: { make: string; model: string; yearFrom: number | null; yearTo: number | null }[];
  variants: { id: string; name: string; sku: string; barcode: string; costPaise: number | null; qty: number }[];
};
export type StockRow = {
  id: string; companyName: string; supplierAccountId: string; status: ListingStatus | 'draft'; title: string; brand: string; sku: string;
  partNumber: string; costPaise: number; variants: { name: string; sku: string; qty: number }[]; stock: StockInfo; productId: string | null; updatedAt: string | null;
};
export type ListingDetail = ListingRow & {
  supplier: { id: string; companyName: string; status: string; city: string; phone: string } | null;
  description: string; fits: string; categoryHint: string; specs: { label: string; value: string }[];
  images: { index: number; contentType: string }[]; dispatchDays: number; availabilityAt: string | null;
  reviewNote: string; reviewedByName: string; drivesStock: boolean;
  product: ProductCard | null; duplicates: ProductCard[]; pricing: Pricing;
  inventory: Inventory; stock: StockInfo; recentMoves: StockMove[];
};

export type PriceReview = {
  id: string; status: 'pending' | 'applied' | 'kept' | 'superseded'; listingId: string; productId: string;
  productName: string; productSlug: string; listingTitle: string; companyName: string;
  oldCostPaise: number; newCostPaise: number; gstPct: number; priceAtRaise: number; currentPrice: number | null;
  suggestedPrice: number; marginBp: number; currentMarginBp?: number; currentBelowFloor?: boolean; currentBelowCost?: boolean;
  floorBp?: number; decidedPrice: number | null; decidedByName: string; decidedAt: string | null; note: string; createdAt: string | null;
};

export type RuleRow = { key: string; categoryId: string | null; categoryName: string; targetBp: number; floorBp: number; updatedByName: string; updatedAt: string | null };
export type MarginRules = { builtIn: MarginRule; default: RuleRow | null; categories: RuleRow[] };

type Page<T> = { status: string; items: T[]; nextCursor: string | null };

const qs = (params: Record<string, string>) => new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([, v]) => v))).toString();

export const getCounts = () => apiClient.get<{ counts: Counts }>(`${BASE}/counts`).then((r) => r.counts);

export const listAccounts = (status: string, after = '') => apiClient.get<Page<AccountRow>>(`${BASE}/accounts?${qs({ status, after })}`);
export const getAccount = (id: string) => apiClient.get<{ account: AccountDetail }>(`${BASE}/accounts/${enc(id)}`).then((r) => r.account);
export const documentUrl = (id: string, kind: 'gst-certificate' | 'cancelled-cheque') => `/api/v1${BASE}/accounts/${enc(id)}/documents/${kind}`;
export type ApproveAccountInput = { mode: 'new' } | { mode: 'link'; supplierId: string; copyBank: boolean };
export const approveAccount = (id: string, body: ApproveAccountInput) =>
  apiClient.post<{ account: AccountDetail; bankChanged: boolean; created: boolean }>(`${BASE}/accounts/${enc(id)}/approve`, body);
export type AccountAction = 'request-changes' | 'reject' | 'suspend' | 'unsuspend';
export const accountAction = (id: string, action: AccountAction, note = '') =>
  apiClient.post<{ account: AccountDetail }>(`${BASE}/accounts/${enc(id)}/${action}`, { note });
export const setAccountRoles = (id: string, roles: PartnerRoles) =>
  apiClient.patch<{ account: AccountDetail }>(`${BASE}/accounts/${enc(id)}/roles`, roles);

/** Procurement makes the login. The temporary password is in this one response only. */
export type CreateLoginInput = {
  mode: 'new' | 'link'; supplierId?: string; companyName: string; contactName: string; email: string; phone: string; city?: string;
};
export type LoginCredentials = {
  account: Pick<AccountRow, 'id' | 'companyName' | 'contactName' | 'email' | 'phone' | 'status' | 'supplierId'> & { mustChangePassword: boolean };
  credentials: { email: string; temporaryPassword: string };
};
export const createLogin = (body: CreateLoginInput) => apiClient.post<LoginCredentials>(`${BASE}/accounts`, body);
export const resetLogin = (id: string) => apiClient.post<LoginCredentials>(`${BASE}/accounts/${enc(id)}/reset-password`, {});

/** The message staff send the supplier themselves (we send nothing). */
export function shareText(c: LoginCredentials['credentials'], companyName: string) {
  return [
    `Hello ${companyName},`,
    'Your Autobacs Partner app login:',
    `Email: ${c.email}`,
    `Temporary password: ${c.temporaryPassword}`,
    'Install "Autobacs Partner", sign in, and choose your own password when asked.',
  ].join('\n');
}
/** wa.me wants digits only with the country code; Indian 10-digit mobiles get 91. */
export const whatsappLink = (phone: string, text: string) => {
  const d = phone.replace(/\D/g, '');
  const to = d.length === 10 ? `91${d}` : d;
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
};
export const mailtoLink = (email: string, text: string) =>
  `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Your Autobacs Partner app login')}&body=${encodeURIComponent(text)}`;

export const listListings = (status: string, after = '') => apiClient.get<Page<ListingRow>>(`${BASE}/listings?${qs({ status, after })}`);
export const getListing = (id: string) => apiClient.get<{ listing: ListingDetail }>(`${BASE}/listings/${enc(id)}`).then((r) => r.listing);
export const listingImageUrl = (id: string, index: number) => `/api/v1${BASE}/listings/${enc(id)}/images/${index}`;
export const quoteListing = (id: string, body: { categories: string[]; price?: number | null }) =>
  apiClient.post<{ pricing: Pricing }>(`${BASE}/listings/${enc(id)}/quote`, body).then((r) => r.pricing);

export type ProductForm = {
  name: string; description: string; shortDescription: string; categories: string[]; brand: string; sku: string;
  specifications: { key: string; value: string }[];
};
export type PriceOverride = { override?: boolean; overrideReason?: string };
export type ApproveNewInput = PriceOverride & {
  rev: number; product: ProductForm; price: number; keepHidden: boolean; imageIndexes: number[]; drivesStock: boolean;
};
export type ApproveLinkInput = PriceOverride & { rev: number; productId: string; setPrice: boolean; price?: number; drivesStock?: boolean };
type ApproveResult = { listing: ListingRow; product: ProductCard | null; created: boolean };
export const approveNew = (id: string, body: ApproveNewInput) => apiClient.post<ApproveResult>(`${BASE}/listings/${enc(id)}/approve-new`, body);
export const approveLink = (id: string, body: ApproveLinkInput) => apiClient.post<ApproveResult>(`${BASE}/listings/${enc(id)}/approve-link`, body);
export const listingAction = (id: string, action: 'request-changes' | 'reject', note: string) =>
  apiClient.post<{ listing: ListingRow }>(`${BASE}/listings/${enc(id)}/${action}`, { note });

export const listStock = (stock: string, after = '') => apiClient.get<Page<StockRow>>(`${BASE}/stock?${qs({ stock, after })}`);
export const listStockMoves = (id: string, after = '') => apiClient.get<Page<StockMove>>(`${BASE}/listings/${enc(id)}/stock-moves?${qs({ after })}`);

export const listPriceReviews = (status: string, after = '') => apiClient.get<Page<PriceReview>>(`${BASE}/price-reviews?${qs({ status, after })}`);
export const priceHistory = (productId: string) =>
  apiClient.get<{ items: PriceReview[]; nextCursor: string | null }>(`${BASE}/price-reviews/product/${enc(productId)}`);
export const applyPrice = (id: string, body: PriceOverride & { price: number; note?: string }) =>
  apiClient.post<{ review: PriceReview }>(`${BASE}/price-reviews/${enc(id)}/apply`, body);
export const keepPrice = (id: string, body: PriceOverride & { note?: string }) =>
  apiClient.post<{ review: PriceReview }>(`${BASE}/price-reviews/${enc(id)}/keep`, body);

export const getMarginRules = () => apiClient.get<{ rules: MarginRules }>(`${BASE}/margin-rules`).then((r) => r.rules);
export const setMarginRule = (body: { categoryId: string | null; targetPct: string; floorPct: string }) =>
  apiClient.put<{ rules: MarginRules }>(`${BASE}/margin-rules`, body).then((r) => r.rules);
export const deleteMarginRule = (categoryId: string) =>
  apiClient.delete<{ rules: MarginRules }>(`${BASE}/margin-rules/${enc(categoryId)}`).then((r) => r.rules);

/** The server's message ("₹2,200 gives a 3.4% margin…"), or a fallback. */
export const errorMessage = (e: unknown, fallback: string) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || fallback;
export const errorCode = (e: unknown) => (e as { rawData?: { code?: string } })?.rawData?.code || '';

// ── Price maths (mirrors Back-end/server/utils/supplierPricing.js; display only) ──
const BP = 10000;
const ceilDiv = (a: number, b: number) => Math.floor((a + b - 1) / b);

/** Whole-rupee price incl. GST that gives at least `marginBp` on `costPaise` (ex-GST). */
export function suggestPrice(costPaise: number, gstPct: number, marginBp: number): number {
  const exGst = ceilDiv(costPaise * BP, BP - marginBp);
  return ceilDiv(ceilDiv(exGst * (100 + gstPct), 100), 100);
}

/** Margin (basis points of the price without GST; may be negative) a price gives. */
export function marginOf(costPaise: number, gstPct: number, priceRupees: number): number {
  const exGst = Math.round((Math.round(priceRupees * 100) * 100) / (100 + gstPct));
  return Math.floor(((exGst - costPaise) * BP) / exGst);
}

/** The rule for a set of categories: the first with its own rule → default → built-in (same as the server). */
export function ruleFor(rules: MarginRules | undefined, categoryIds: string[]): MarginRule | null {
  if (!rules) return null;
  for (const id of categoryIds) {
    const r = rules.categories.find((c) => c.categoryId === id);
    if (r) return { targetBp: r.targetBp, floorBp: r.floorBp, source: r.key };
  }
  return rules.default ? { targetBp: rules.default.targetBp, floorBp: rules.default.floorBp, source: 'default' } : { ...rules.builtIn, source: 'built-in' };
}

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const paiseToRupees = (p: number) => rupees(p / 100);
export const pct = (bp: number) => `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

export const AVAILABILITY_LABEL: Record<Availability, string> = { in: 'In stock', low: 'Low stock', out: 'Out of stock' };
export const ACCOUNT_STATUS_LABEL: Record<AccountStatus, string> = {
  in_review: 'Waiting for review', changes_requested: 'Asked to fix', approved: 'Approved', suspended: 'Paused', rejected: 'Rejected',
};
export const LISTING_STATUS_LABEL: Record<ListingStatus, string> = {
  submitted: 'Waiting for review', changes_requested: 'Asked to fix', live: 'Live', rejected: 'Rejected', withdrawn: 'Withdrawn',
};

export const STOCK_LABEL: Record<StockState, string> = { ok: 'In stock', low: 'Running low', out: 'Out of stock', untracked: 'Not counted' };
const MOVE_LABEL: Record<string, string> = { received: 'Received', sold: 'Sold', returned: 'Returned', damaged: 'Damaged', count: 'Counted', opening: 'Opening stock', adjust: 'Corrected' };
export const moveLabel = (m: StockMove) => `${MOVE_LABEL[m.reason] ?? m.reason} ${m.delta > 0 ? '+' : ''}${m.delta}${m.variantName ? ` (${m.variantName})` : ''} → ${m.qtyAfter}`;
export function fitmentLine(f: Inventory['fitment'][number]) {
  const years = f.yearFrom && f.yearTo ? `${f.yearFrom}–${f.yearTo}` : f.yearFrom ? `${f.yearFrom} on` : f.yearTo ? `up to ${f.yearTo}` : '';
  return [f.make, f.model, years].filter(Boolean).join(' ');
}
/** The supplier's spec facts worth showing customers, as product specifications (approve-new prefill). */
export function inventorySpecs(inv: Inventory): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  if (inv.warrantyMonths) out.push({ key: 'Warranty', value: `${inv.warrantyMonths} month${inv.warrantyMonths === 1 ? '' : 's'}${inv.warrantyNote ? ` (${inv.warrantyNote})` : ''}` });
  if (inv.weightGrams) out.push({ key: 'Weight', value: inv.weightGrams >= 1000 ? `${(inv.weightGrams / 1000).toLocaleString('en-IN')} kg` : `${inv.weightGrams} g` });
  if (inv.lengthMm && inv.widthMm && inv.heightMm) out.push({ key: 'Size', value: `${inv.lengthMm} × ${inv.widthMm} × ${inv.heightMm} mm` });
  if (inv.fitment.length) out.push({ key: 'Fits', value: inv.fitment.map(fitmentLine).join(', ').slice(0, 200) });
  return out;
}
