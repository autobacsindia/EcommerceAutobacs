/**
 * The supplier API contract, as the app sees it. Mirrors the allow-lists in
 * Back-end/server/utils/supplierPortalView.js (toSupplierAccountView /
 * toSupplierListingView). If a field is not here, the app does not use it —
 * and there is deliberately NO price, margin, productId or slug.
 */

export type AccountStatus =
  | 'email_unverified'
  | 'draft'
  | 'in_review'
  | 'changes_requested'
  | 'approved'
  | 'rejected'
  | 'suspended';

export type SupplierAccount = {
  id: string;
  email: string;
  emailVerified: boolean;
  companyName: string;
  contactName: string;
  phone: string;
  city: string;
  address: string;
  gstin: string;
  pan: string;
  hasGstCertificate: boolean;
  hasCancelledCheque: boolean;
  bank: { accountName: string; accountLast4: string; ifsc: string; upiId: string };
  status: AccountStatus;
  reviewNote: string;
  submittedAt: string | null;
  /** Procurement made or reset this login: the supplier must choose their own password first. */
  mustChangePassword?: boolean;
  /** Which parts of the app it has (src/features/roles.ts). Missing from older servers. */
  roles?: { warehouse: boolean; buyer: boolean };
};

export type ListingStatus = 'draft' | 'submitted' | 'changes_requested' | 'live' | 'rejected' | 'withdrawn';
export type Availability = 'in' | 'low' | 'out';

export type ListingImage = { key: string; url: string | null };
export type Spec = { label: string; value: string };

export type Listing = {
  id: string;
  status: ListingStatus;
  /** Bumped on every supplier edit; sent back on update (stale → 409 STALE). */
  rev: number;
  title: string;
  brand: string;
  partNumber: string;
  description: string;
  fits: string;
  categoryHint: string;
  specs: Spec[];
  images: ListingImage[];
  costPaise: number;
  gstPct: number;
  availability: Availability;
  availabilityAt: string | null;
  dispatchDays: number | null;
  reviewNote: string;
  submittedAt: string | null;
  liveAt: string | null;
  updatedAt: string | null;
  // Their own product record and stock (supplier-side only; never what customers see).
  sku: string;
  barcode: string;
  hsnCode: string;
  mrpPaise: number | null;
  warrantyMonths: number | null;
  warrantyNote: string;
  weightGrams: number | null;
  dimensionsMm: { length: number | null; width: number | null; height: number | null };
  fitment: Fitment[];
  variants: Variant[];
  stock: StockInfo;
  /** Every unit has a serial number (turned on only while stock is 0). */
  serialTracked: boolean;
  /** Where the stock is: one row per godown (and variant) holding any. */
  godownStock: GodownStock[];
};

export type Fitment = { make: string; model: string; yearFrom: number | null; yearTo: number | null };
export type Variant = { id: string; name: string; sku: string; barcode: string; costPaise: number | null; qty: number };
/** untracked until the first stock change; with variants, qty is their total. */
export type StockInfo = { tracked: boolean; qty: number; lowAt: number; state: 'untracked' | 'ok' | 'low' | 'out' };

export type StockReason = 'opening' | 'received' | 'sold' | 'returned' | 'damaged' | 'count' | 'adjust' | 'transfer';
export type StockMove = {
  id: string; listingId: string; variantId: string | null; title: string; variantName: string;
  reason: StockReason; delta: number; qtyAfter: number; note: string; at: string;
  /** 'main' = the main godown. A transfer moves `qty` from godownId to toGodownId (delta 0). */
  godownId: string; toGodownId: string | null; qty: number;
  /** Serial-tracked products: the serials that moved (capitals, no spaces). */
  serials: string[];
  /** This very change crossed the supplier's reorder level (or ran out). Absent from an older server. */
  alert?: 'low' | 'out' | null;
};
export type StockMoveInput = {
  type: 'in' | 'out' | 'count' | 'transfer';
  /** Serial-tracked: leave out (the number of serials is the quantity). */
  qty?: number;
  reason?: StockReason;
  note?: string;
  variantId?: string;
  /** 'main' (default) or a godown id. */
  godown?: string;
  /** Transfers only: where the stock goes. */
  toGodown?: string;
  /** Required on a serial-tracked product; a count lists every serial on the shelf. */
  serials?: string[];
  /** A count made in this open stock take. */
  take?: string;
  /** Receiving a serial-tracked product: the server gives each of `qty` units a new code. */
  makeCodes?: boolean;
  /** Same key = same change: a retry after a lost reply is not counted twice. */
  key: string;
};

/** `unit`: the one unit whose serial / unit QR this is (absent from an older server). */
export type CodeLookup = { code: string; matches: { listing: Listing; variantId: string | null }[]; unit?: SerialDetail | null };

/** A place the supplier keeps stock. The main godown's id is 'main'. */
export type Godown = { id: string; name: string; main: boolean; active: boolean; units?: number };
/** Units at one godown of one product (variantId null) or variant. */
export type GodownStock = { godownId: string; variantId: string | null; qty: number };
export type SerialStatus = 'in_stock' | 'sold' | 'damaged' | 'missing';
export type SerialUnit = {
  id: string; serial: string; status: SerialStatus; listingId: string; title: string;
  variantId: string | null; variantName: string; godownId: string; godownName: string;
  receivedAt: string | null; soldAt: string | null;
};
export type SerialDetail = SerialUnit & {
  warrantyMonths: number | null;
  /** YYYY-MM-DD, for a sold unit with a warranty. */
  warrantyUntil: string | null;
  history: { reason: StockReason; at: string; note: string; godownName: string; toGodownName: string }[];
};

export type StockFilter = 'low' | 'out' | 'untracked';

/** One line of the supplier's PRIVATE expenses ledger (Autobacs never sees it). */
export type ExpenseCategory = 'purchase' | 'rent' | 'salaries' | 'transport' | 'utilities' | 'repairs' | 'marketing' | 'tax' | 'other';
export type ExpenseMethod = 'cash' | 'upi' | 'bank' | 'card' | 'cheque' | 'other';
export type Expense = {
  id: string; day: string; category: ExpenseCategory; amountPaise: number; method: ExpenseMethod; paidTo: string; note: string; createdAt: string | null;
};
export type ExpenseInput = { day: string; category: ExpenseCategory; amountPaise: number; method: ExpenseMethod; paidTo: string; note: string };
/** Sums are the server's. Months oldest first, every month present. */
export type ExpenseReport = {
  from: string; to: string; totalPaise: number;
  months: { month: string; totalPaise: number; count: number; byCategory: { category: ExpenseCategory; totalPaise: number }[] }[];
  byCategory: { category: ExpenseCategory; totalPaise: number }[];
};

/** Your stock report. Every number is the server's; dates are India days (YYYY-MM-DD). */
export type StockReportRow = {
  listingId: string; title: string; variant: string; sku: string; qty: number; lowAt: number;
  costPaise: number; valuePaise: number; state: 'ok' | 'low' | 'out';
};
export type StockReport = {
  from: string; to: string;
  onHand: { rows: StockReportRow[]; more: boolean; products: number; units: number; valuePaise: number; low: number; out: number };
  moved: { received: number; sold: number; returned: number; damaged: number; found: number; missing: number };
  topSold: { listingId: string; title: string; qty: number }[];
};

/** Printed barcode labels (sizes match the sheet makers' standard layouts). */
export type LabelFormat = 'a4-24' | 'a4-65' | 'roll-50x25';
export type LabelItem = { listingId: string; variantId: string | null; copies: number };
/** Units to label, one QR each: a whole receive, everything in stock of a product, or picked units. */
export type LabelUnits = { moveId: string } | { listingId: string } | { ids: string[] };
export type LabelCode = 'bar' | 'qr';
export type LabelRequest = { format: LabelFormat; skip: number; mrp: boolean; code?: LabelCode; items?: LabelItem[]; units?: LabelUnits };
/** `url` opens the PDF in a browser for 10 minutes (null in the demo). */
export type LabelLink = { url: string | null; expiresAt: string; labels: number; pages: number };
/** Why an item cannot print yet (sent with error code LABELS_NOT_READY). */
export type LabelProblem = { listingId: string; variantId: string | null; name: string; variantName: string; reason: string; message: string };

/** CSV bulk add / edit: one row of the preview or the result. */
export type ImportRow = {
  line: number; sku: string; title: string; action: 'create' | 'update' | null; listingId: string | null;
  errors?: string[]; stock?: number | null; saved?: boolean; error?: string;
};
export type ImportResult = {
  applied: boolean;
  summary: { rows: number; create: number; update: number; withErrors: number; saved?: number; failed?: number };
  rows: ImportRow[];
};

export type Dashboard = {
  linked: boolean;
  products: { total: number; live: number; waiting: number; needsFix: number; drafts: number };
  /** valuePaise is at YOUR cost (what Autobacs pays you), not a selling price. */
  stock: { tracked: number; units: number; valuePaise: number; low: number; out: number };
  lowStock: { id: string; title: string; sku: string; qty: number; lowAt: number; state: 'low' | 'out' }[];
  enquiriesWaiting: number;
  enquiriesWaitingMore: boolean;
  owedPaise: number | null;
  recentMoves: StockMove[];
};

export type Page<T> = { items: T[]; nextCursor: string | null };

export type DocumentKind = 'gstCertificate' | 'cancelledCheque';

/** A photo picked on the phone, ready to upload. */
export type LocalFile = { uri: string; name: string; mimeType: string };

export type SignUpInput = {
  email: string;
  password: string;
  companyName: string;
  contactName: string;
  phone: string;
};

export type ProfileInput = {
  companyName: string;
  contactName: string;
  phone: string;
  city: string;
  address: string;
  gstin: string;
  pan: string;
  /** Full number only when (re)entered; omitted keeps the saved one. */
  bank: { accountName: string; accountNumber?: string; ifsc: string; upiId: string };
};

export type ListingInput = {
  title: string;
  brand: string;
  partNumber: string;
  description: string;
  fits: string;
  categoryHint: string;
  specs: Spec[];
  costPaise: number;
  gstPct: number;
  availability: Availability;
  dispatchDays: number;
  sku?: string;
  barcode?: string;
  hsnCode?: string;
  mrpPaise?: number | null;
  warrantyMonths?: number | null;
  warrantyNote?: string;
  weightGrams?: number | null;
  lengthMm?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  lowStockAt?: number;
  fitment?: Fitment[];
  variants?: { id?: string; name: string; sku: string; barcode?: string; costPaise: number | null }[];
  /** New product only, without variants: how many you have now. */
  openingQty?: number | null;
};

// ── enquiries (procurement asks: "do you have this, at what price?") ─────────

export type EnquiryState = 'waiting' | 'replied' | 'closed';
export type EnquiryFilter = 'open' | 'closed' | 'all';
export type Availability3 = 'yes' | 'partial' | 'no';

export type EnquirySummary = {
  id: string;
  ref: string;
  state: EnquiryState;
  createdAt: string;
  neededBy: string | null;
  itemCount: number;
  firstItems: { name: string; qty: number; unit: string }[];
  repliedAt: string | null;
};

export type EnquiryItem = {
  id: string;
  name: string;
  brand: string;
  partNo: string;
  fitment: string;
  qty: number;
  unit: string;
  note: string;
  image: string;
  /** Only when procurement chose to show it; per unit, without GST. */
  targetPaise: number | null;
};

export type EnquiryQuote = {
  itemId: string;
  unitPaise: number | null;
  gstRate: number | null;
  gstIncluded: boolean;
  available: Availability3;
  dispatchDays: number | null;
  note: string;
};

export type Enquiry = EnquirySummary & {
  deliverTo: string;
  notes: string;
  contactName: string;
  closedAt: string | null;
  items: EnquiryItem[];
  reply: { note: string; quotes: EnquiryQuote[] };
};

export type EnquiryPage = Page<EnquirySummary> & { linked: boolean };

/** What the app sends: one answer per item it answers. */
export type ReplyInput = {
  quotes: { itemId: string; available: Availability3; unitPaise?: number; gstRate?: number; gstIncluded?: boolean; dispatchDays?: number; note?: string }[];
  note?: string;
};

// ── payments (READ ONLY: every number comes from the server) ────────────────

export type OwedBill = {
  id: string;
  number: string;
  billNumber: string;
  billDate: string;
  dueDate: string;
  /** null = procurement has not entered the bill amount yet. */
  amountPaise: number | null;
  paidPaise: number;
  owedPaise: number | null;
  orderNumber: string;
};

export type PaymentsSummary =
  | { linked: false }
  | {
      linked: true;
      owed: { totalPaise: number; bills: OwedBill[]; more: boolean; amountMissing: number };
      /** What the supplier owes us, per currency — comes off their next payments. */
      credit: { currency: string; owedToUsPaise: number }[];
    };

export type SupplierPayment = {
  id: string;
  number: string;
  state: 'approved' | 'paid';
  currency: string;
  amountPaise: number;
  creditUsedPaise: number;
  byCredit: boolean;
  paidAt: string | null;
  reference: string;
  orderNumber: string;
  createdAt: string;
};

// ── Updates feed (derived on the server from the records themselves) ─────────

export type UpdateTarget = { type: 'listing'; id: string } | { type: 'enquiry'; id: string } | { type: 'quote'; id: string } | { type: 'payments' } | { type: 'profile' } | { type: 'products' };

export type Update = {
  id: string;
  kind: 'account' | 'listing' | 'enquiry' | 'payment' | 'stock';
  at: string;
  title: string;
  body: string;
  note: string;
  target: UpdateTarget;
};

export type UpdatesFeed = { notifications: Update[]; unread: number; seenAt: string | null };

export type AuthResult = { token: string; account: SupplierAccount };

/** Everything the screens may call. Implemented by the real API and the dev mock. */
// ── stock takes: count a godown over time, then see what was short ──────────────
export type StockTakeTotals = { products: number; counted: number; found: number; missing: number; foundPaise: number; missingPaise: number };
export type StockTake = {
  id: string; status: 'open' | 'finished'; godownId: string; godownName: string; counts: number;
  startedAt: string | null; finishedAt: string | null; totals: StockTakeTotals | null;
};
export type StockTakeRow = {
  listingId: string; variantId: string | null; title: string; variantName: string;
  expected: number; counted: number; diff: number; diffPaise: number; countedAt: string | null;
};
export type StockTakeReport = {
  take: StockTake; totals: StockTakeTotals; rows: StockTakeRow[]; more: boolean;
  /** Has stock here but was not counted (at most 500 listed). */
  notCounted: { listingId: string; title: string; variantName: string; qty: number }[]; notCountedTotal: number;
};

// ── sales insights: the supplier's own recorded sales ───────────────────────────
export type SalesDays = 7 | 30 | 90;
export type SalesProduct = { listingId: string; title: string; units: number; valuePaise: number; onHand: number };
export type SalesInsights = {
  days: SalesDays; from: string; to: string; units: number; valuePaise: number;
  /** Some older sales had no price saved: today's price was used for them. */
  estimated: boolean;
  returned: number; previousUnits: number; daily: { day: string; units: number }[];
  best: SalesProduct[]; slow: SalesProduct[];
};

// ── monthly payment statement (read only) ───────────────────────────────────────
export type StatementPayment = {
  id: string; number: string; paidAt: string | null; reference: string; orderNumber: string; currency: string;
  /** null = the amount in that currency was never entered. */
  amountPaise: number | null; creditUsedPaise: number; byCredit: boolean;
};
export type PaymentStatement = { linked: false; month: string } | {
  linked: true; month: string; asOf: string; payments: StatementPayment[];
  /** One per currency; never added together. */
  totals: { currency: string; payments: number; paidPaise: number; creditUsedPaise: number; amountMissing: number }[];
  bills: OwedBill[]; billsTotalPaise: number; billsAmountMissing: number; more: boolean;
  owedNow: { totalPaise: number; more: boolean; amountMissing: number };
  creditNow: { currency: string; owedToUsPaise: number }[];
};

export interface PartnerApi {
  /** Returns a token at once; the account starts as `email_unverified`. */
  signUp(input: SignUpInput): Promise<AuthResult>;
  /** Signed in (Bearer). */
  verifyEmail(code: string): Promise<SupplierAccount>;
  /** Signed in (Bearer); 429 RESEND_COOLDOWN carries retryAfterSeconds. */
  resendCode(): Promise<void>;
  signIn(email: string, password: string): Promise<AuthResult>;
  forgotPassword(email: string): Promise<void>;
  /** Signs in on success (old tokens are revoked server-side). */
  resetPassword(email: string, code: string, password: string): Promise<AuthResult>;
  signOutEverywhere(): Promise<void>;
  /** Choose a new password (required after procurement makes / resets the login). Signs out other phones; returns a fresh session. */
  changePassword(currentPassword: string, newPassword: string): Promise<AuthResult>;

  me(): Promise<SupplierAccount>;
  updateMe(input: ProfileInput): Promise<SupplierAccount>;
  uploadDocument(kind: DocumentKind, file: LocalFile): Promise<SupplierAccount>;
  submitForReview(): Promise<SupplierAccount>;

  /** `q` searches title / SKU / brand / part no. / barcode; `stock` narrows by your own count. */
  listListings(params: { status?: ListingStatus; cursor?: string | null; limit?: number; q?: string; stock?: StockFilter }): Promise<Page<Listing>>;
  /** Home screen numbers (all worked out by the server). */
  dashboard(): Promise<Dashboard>;
  getListing(id: string): Promise<Listing>;
  createListing(input: ListingInput): Promise<Listing>;
  /** Only the fields sent are changed. */
  updateListing(id: string, rev: number, input: Partial<ListingInput>): Promise<Listing>;
  uploadListingPhoto(id: string, file: LocalFile): Promise<Listing>;
  /** `key` is the image key from the listing view; the API takes its last segment. */
  deleteListingPhoto(id: string, key: string): Promise<Listing>;
  submitListing(id: string): Promise<Listing>;
  withdrawListing(id: string): Promise<Listing>;
  setAvailability(id: string, availability: Availability): Promise<Listing>;
  /** Your own stock count (never changes what the website shows). */
  moveStock(id: string, input: StockMoveInput): Promise<{ listing: Listing; move: StockMove; replayed: boolean }>;
  /** Stock history, newest first. `listingId` null = every product. */
  listStockMoves(params: { listingId?: string | null; cursor?: string | null; limit?: number }): Promise<Page<StockMove>>;

  /** CSV of products (SKU finds each one). `apply` false = preview only, nothing saved. */
  importListings(csv: string, apply: boolean): Promise<ImportResult>;

  /** Your private expenses, newest day first. `month` is YYYY-MM. */
  listExpenses(params: { month?: string; category?: ExpenseCategory | null; cursor?: string | null; limit?: number }): Promise<Page<Expense>>;
  /** Totals for `months` months ending with `to` (YYYY-MM). */
  expenseReport(params: { to: string; months: number }): Promise<ExpenseReport>;
  /** What you hold now, and what moved between `from` and `to` (India days, inclusive). */
  stockReport(params: { from: string; to: string }): Promise<StockReport>;
  /** What sold in the last 7 / 30 / 90 days: everything, or one product. */
  salesInsights(params: { days: SalesDays; listingId?: string }): Promise<SalesInsights>;
  listStockTakes(params: { cursor?: string | null }): Promise<Page<StockTake>>;
  /** Starts one, or returns the one already open for that godown. */
  startStockTake(godown: string): Promise<StockTake>;
  stockTakeReport(id: string): Promise<StockTakeReport>;
  /** Safe to repeat. */
  finishStockTake(id: string): Promise<StockTake>;
  /** `month` is YYYY-MM. */
  paymentStatement(month: string): Promise<PaymentStatement>;
  /** A 10-minute link to the PDF or CSV (null in the demo). */
  statementLink(month: string, format: 'pdf' | 'csv'): Promise<{ url: string | null; expiresAt: string }>;
  /**
   * Scan lookup: your products whose barcode or SKU is exactly `code` (case and
   * spaces ignored), each with the variant it matched (null = the product).
   */
  lookupCode(code: string): Promise<CodeLookup>;
  /** Godowns, main first, with the units in each. */
  listGodowns(): Promise<Godown[]>;
  addGodown(name: string): Promise<Godown[]>;
  updateGodown(id: string, input: { name?: string; active?: boolean }): Promise<Godown[]>;
  /** On/off only while the product has no stock (409 HAS_STOCK otherwise). */
  setSerialTracking(listingId: string, on: boolean): Promise<Listing>;
  listSerials(listingId: string, params: { status?: SerialStatus; cursor?: string | null; limit?: number }): Promise<Page<SerialUnit>>;
  /** Exact match (spaces and case ignored); null when not yours / not found. */
  findSerial(q: string): Promise<SerialDetail | null>;
  /** Checks every item, then a 10-minute link to the label PDF (400 LABELS_NOT_READY lists problems). */
  labelsLink(input: LabelRequest): Promise<LabelLink>;
  /** `key` makes a retried save add ONE line. */
  createExpense(input: ExpenseInput, key: string): Promise<Expense>;
  updateExpense(id: string, input: Partial<ExpenseInput>): Promise<Expense>;
  deleteExpense(id: string): Promise<void>;

  /** Enquiries sent to this supplier (empty + linked:false until procurement links the account). */
  listEnquiries(params: { filter?: EnquiryFilter; cursor?: string | null; limit?: number }): Promise<EnquiryPage>;
  getEnquiry(id: string): Promise<Enquiry>;
  /** Replaces this supplier's whole answer (safe to send twice). */
  replyEnquiry(id: string, input: ReplyInput): Promise<Enquiry>;

  paymentsSummary(): Promise<PaymentsSummary>;
  listPayments(params: { cursor?: string | null; limit?: number }): Promise<Page<SupplierPayment> & { linked: boolean }>;

  updates(): Promise<UpdatesFeed>;
  markUpdatesSeen(): Promise<void>;

  /** Save this phone's Expo push token for the signed-in supplier (idempotent; sent every launch). */
  /** `muted`: update kinds this phone turned off in Settings (sent only when any are). */
  registerPush(input: { token: string; platform: 'ios' | 'android'; muted?: string[] }): Promise<void>;
  /** Sign-out on this phone: stop sending this supplier's updates to it. */
  unregisterPush(token: string): Promise<void>;
}
