/**
 * The team queues of the RV web staff panel, on the phone — same endpoints:
 *   Work queues      GET  /staff/work?queue=procurement|deliveries|decisions|refunds
 *   Order line       POST /staff/work/orders/:id/lines/:itemId/{stock,decision,undo-stock,undo-decision}
 *                    — only the buttons the server lists in that line's `actions`
 *   Returns          GET  /staff/returns?queue=…                       (the steps on one return: api/supply.ts)
 *   Extra charges    GET  /staff/extra-charges?tab=…, POST /:id/approve|reject (accounts; server can.decide)
 *   Pay later        GET  /staff/pay-later?view=due|paid                (read only)
 *   B2B / B2C        GET  /staff/sales-type-checks?view=check|b2b_unpaid|approved
 *                    POST /staff/orders/:id/sales-type-check { note } · /sales-type-change { to, reason, buyer? }
 *   Ship before pay  GET / POST /staff/orders/:id/pay-later { reason }   (accounts and the admin)
 *   Suppliers        GET  /suppliers?status=&q=&after=                  (list rows never keep the full account number; add/edit: api/supply.ts)
 *   Enquiries        GET  /supplier-enquiries?status=&after=            (one enquiry, send, close: api/supply.ts)
 *   Website errors   GET  /client-errors, PATCH /client-errors/:id/status (developer, admin)
 * Kept on RV web on purpose: making/editing an enquiry and typing in quotes. (Shipping with photos is
 * in api/desk.ts; refunds, return refunds and supplier payments in api/money.ts.)
 */
import type { SupplierRating } from './supplierFeedback';
import type { SupplierLocation } from './supply';
import type { ListQuery } from '../lib/listFilters';
import type { SalesTypeView, typeChangeBody } from '../lib/shipBeforePay';
import type { Http } from './http';

const enc = encodeURIComponent;

function withQuery(base: string, params: Record<string, string | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}
const word = (q?: string) => q?.trim().slice(0, 60) || undefined;

// ── work queues ──────────────────────────────────────────────────────────────

export type WorkQueue = 'procurement' | 'deliveries' | 'decisions' | 'refunds';
export type WorkRow = {
  id: string;
  orderNumber: string;
  customer: { name: string; phone?: string };
  totalAmount: number;
  paidAt?: string | null;
  enteredAt?: string | null;
  createdAt: string;
  soldBy?: string;
  city?: string;
  lines: { name: string; variantLabel?: string | null; quantity: number }[];
  summary?: string | null;
  pinned?: boolean;
  eta?: { overdue: number; dueToday: number; missing: number; earliest: string | null; noReason: number } | null;
  /** The customer needs an installer: where Operations' search is up to. */
  installer?: 'needed' | 'found' | 'done' | null;
};
export type WorkPage = { orders: WorkRow[]; nextCursor: string | null };

/** The line buttons the app shows (the panel's own, minus the money ones kept on RV web; shipping has its own forms). */
export type LineAction = 'in_stock' | 'own_stock' | 'out_of_stock' | 'stock_undo' | 'wait' | 'refund' | 'decision_undo';
export const APP_LINE_ACTIONS: readonly LineAction[] = ['in_stock', 'own_stock', 'out_of_stock', 'stock_undo', 'wait', 'refund', 'decision_undo'];

/** Where each line button posts, and what it sends (WorkOrderPanel.tsx lineButtons). Pure, tested. */
export function lineActionRequest(orderId: string, itemId: string, a: LineAction): { path: string; body: Record<string, string> } {
  const base = `/staff/work/orders/${enc(orderId)}/lines/${enc(itemId)}`;
  switch (a) {
    case 'in_stock':
    case 'own_stock':
    case 'out_of_stock':
      return { path: `${base}/stock`, body: { stock: a } };
    case 'wait':
    case 'refund':
      return { path: `${base}/decision`, body: { decision: a } };
    case 'stock_undo':
      return { path: `${base}/undo-stock`, body: {} };
    case 'decision_undo':
      return { path: `${base}/undo-decision`, body: {} };
  }
}

// ── returns ──────────────────────────────────────────────────────────────────

export type ReturnQueue = 'review' | 'pickup' | 'inspect' | 'supplier_pickup' | 'refund' | 'supplier' | 'mine' | 'website' | 'all';
export type ReturnRow = {
  id: string;
  ref: string;
  orderId?: string;
  orderNumber: string | null;
  customer: string;
  items: { name: string; quantity: number; reasonLabel: string }[];
  status: string;
  stage?: string;
  supplierName?: string | null;
  refund?: { status: string; amount: number };
  createdAt: string;
  ageDays?: number;
};
/** Money a supplier promised on a return and has not paid yet. */
export type OwedClaim = {
  returnId: string; returnRef: string; claimId: string; supplierName: string; kind: string | null; amount: number;
  reference: string | null; paymentRequestRef: string | null; promisedAt: string | null; ageDays: number | null;
};
/** `totals` (every supplier) comes on the first page only. */
export type OwedPage = {
  items: OwedClaim[]; totals: { supplierName: string; amount: number; claims: number }[] | null;
  nextCursor: string | null; summary?: { count: number; capped?: boolean; total?: number | null };
};
export type ReturnPage = { returns: ReturnRow[]; nextCursor: string | null; summary?: { count: number; capped?: boolean } };

// ── extra charges ────────────────────────────────────────────────────────────

export type ExtraTab = 'awaiting_accounts' | 'approved' | 'paid' | 'refund_due' | 'closed';
export type ExtraCharge = {
  id: string;
  orderNumber: string;
  customer: { name: string; city?: string };
  salesPerson?: string;
  amount: number;
  reason: string;
  status: string;
  statusLabel: string;
  requestedAt: string;
  requestedBy?: string;
  orderId?: string;
  decidedBy?: string; decidedAt?: string | null; decisionNote?: string;
  paidVia?: 'razorpay' | 'bank_transfer' | 'received_outside' | null;
  paidAt?: string | null;
  received?: ExtraReceived | null;
  /** Edit counter of a "money received" entry: a save on an older one is refused. */
  rev?: number;
  edited?: { by: string; at: string } | null;
  voided?: { by: string; at: string | null; reason: string } | null;
  refund?: { status: string; dueReason?: string; reference?: string; completedAt?: string | null; failureReason?: string } | null;
  /** What the server lets this person do to it now. */
  can?: {
    decide?: boolean; edit?: boolean; void?: boolean; editReceived?: boolean; makePriceChange?: boolean;
    cancel?: boolean; sendLink?: boolean; recordBank?: boolean; refund?: boolean;
  };
  sequence?: number;
  /** The live Razorpay link (only for those who may send it, and Accounts), and until when it works. */
  payUrl?: string | null; payBy?: string | null;
  /** The customer's bank transfer is with Accounts to check. */
  bankTransferPending?: boolean;
};
export type ReceivedPurpose = 'product' | 'delivery' | 'packing' | 'other';
/** Money the customer paid outside the website, or a paid extra shown as a product's new price. */
export type ExtraReceived = {
  on: string; reference: string; purposeLabel: string; gst: number;
  proof: { id: string; name: string; contentType: string }[];
  purpose?: ReceivedPurpose; gstRate?: number; taxable?: number;
  item?: { lineId: string; name: string } | null;
};
export type ExtraPage = { extras: ExtraCharge[]; nextCursor: string | null };

// ── pay later ────────────────────────────────────────────────────────────────

export type PayLaterRow = {
  id: string;
  orderNumber: string;
  amount: number;
  customer: { name: string; phone?: string; city?: string };
  salesPerson?: string;
  paidAt?: string | null;
  bankTransferPending?: boolean;
  payLater?: PayLaterState | null;
};
/** The pay-later block the server puts on an order (utils/payLater.js shapePayLater). */
export type PayLaterState = {
  label: string;
  due: boolean;
  approvedAt: string;
  approvedBy: string;
  reason: string;
  dispatchedAt: string | null;
  dueAt: string | null;
  overdueDays: number;
  payUrl: string | null;
  linkBlocked: string | null;
  reminders: number;
};
type TypeLabel = 'B2B' | 'B2C';
/** B2B / B2C on a GTM order, with the server's reason and accounts' check (services/salesTypeService.js). */
export type SalesTypeInfo = {
  type: 'b2b' | 'b2c';
  label: TypeLabel;
  reason: string;
  company: { legalName: string; gstin: string } | null;
  check: {
    status: 'pending' | 'approved'; byName?: string; role?: string; at?: string | null; note?: string;
    changes?: { fromLabel: TypeLabel; toLabel: TypeLabel; byName?: string; role?: string; at: string | null; reason: string; payLaterNote?: string | null }[];
  } | null;
  alert?: string | null;
};
export type SalesTypeChangeOption = { to: 'b2b' | 'b2c'; toLabel: TypeLabel; allowed: boolean; why: string | null };
export type SalesTypeRow = {
  id: string; orderNumber: string; createdAt: string; status: string; paymentStatus: string; amount: number;
  customer: { name: string; phone: string; city: string }; salesPerson: string; bankTransferPending: boolean;
  salesType: SalesTypeInfo; typeChange?: SalesTypeChangeOption | null;
};
/** `canCheck`: the server lets this person approve and change (accounts, admin). The GTM head only looks. */
export type SalesTypePage = { orders: SalesTypeRow[]; nextCursor: string | null; canCheck?: boolean };
/** Can this order ship before payment, or where it stands. */
export type PayLaterOption = {
  salesType?: SalesTypeInfo | null; typeChange?: SalesTypeChangeOption | null;
  canApprove: boolean; why?: string | null; approved?: PayLaterRow; dueDays: number; owed?: number;
};
export type PayLaterPage = { orders: PayLaterRow[]; nextCursor: string | null; summary?: { owed: number; count: number; overdue: number; dueDays?: number } };

// ── suppliers / enquiries ────────────────────────────────────────────────────

export type SupplierRow = {
  id: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  /** The city their parcels leave from. */
  shipsFromCity?: string;
  /** Where they are: state, district, town. */
  location?: SupplierLocation | null;
  active: boolean;
  /** Never the full account number: the list drops it (see `listRow`). */
  payment?: { method?: string; accountMasked?: string; upiId?: string; bankName?: string } | null;
  bankChangedAt?: string | null;
  bankChangedBy?: string;
  /** The server's own flags: procurement/admin edit; accounts may ask for the full number (logged). */
  can?: { edit?: boolean; revealAccount?: boolean };
  /** How they did on past orders: sent to procurement and the admin only. */
  rating?: SupplierRating;
};
export type SupplierStatus = 'active' | 'inactive' | 'all';

/**
 * A directory row as the app keeps it. The server sends procurement the FULL
 * account number on every list row (RV web's edit form reads it from there);
 * the phone drops it here so it never sits in the list cache — the edit form
 * reads the one supplier it opens instead. Pure, tested.
 */
export function listRow(s: SupplierRow & { payment?: Record<string, unknown> | null }): SupplierRow {
  const p = s.payment;
  return {
    id: s.id, name: s.name, contactPerson: s.contactPerson, phone: s.phone, email: s.email, gstin: s.gstin, shipsFromCity: s.shipsFromCity || '', location: s.location ?? null, active: s.active !== false,
    payment: p ? { method: p.method as string, accountMasked: p.accountMasked as string, upiId: p.upiId as string, bankName: p.bankName as string } : null,
    bankChangedAt: s.bankChangedAt ?? null, bankChangedBy: s.bankChangedBy,
    can: { edit: s.can?.edit === true, revealAccount: s.can?.revealAccount === true },
    ...(s.rating ? { rating: s.rating } : {}),
  };
}
export type SupplierPage = { suppliers: SupplierRow[]; nextAfter: string | null };

export type EnquiryStatus = 'open' | 'sent' | 'replied' | 'closed';
export type EnquiryRow = {
  id: string;
  ref: string;
  status: EnquiryStatus;
  createdAt: string;
  createdByName?: string;
  neededBy?: string | null;
  items: { name: string; qty: number; unit?: string }[];
  itemCount: number;
  supplierCount: number;
  sentCount: number;
  repliedCount: number;
};
export type EnquiryPage = { enquiries: EnquiryRow[]; nextAfter: string | null };

// ── website errors ───────────────────────────────────────────────────────────

export type SiteErrorStatus = 'open' | 'resolved' | 'noise';
export type SiteError = {
  _id: string;
  feature: string;
  step?: string;
  level?: string;
  name?: string;
  message: string;
  path?: string;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  status: SiteErrorStatus;
  /** Why it is under Filtered: the outside source that threw it. */
  noiseRule?: string;
  reopenedAt?: string | null;
  reopenCount?: number;
};
/** One time it happened. */
export type SiteErrorSample = {
  at: string; url?: string; message?: string; stack?: string; browser?: string; os?: string; device?: string; release?: string;
  user?: { _id: string; name?: string; email?: string } | null;
  orderId?: string | null;
  context?: Record<string, unknown>;
};
export type SiteErrorDetail = SiteError & {
  lastRelease?: string; resolvedAt?: string | null; resolvedNote?: string; resolvedBy?: { name?: string } | null; samples?: SiteErrorSample[];
};
export type SiteErrorTab = SiteErrorStatus | 'all';
export type SiteErrorPage = { errors: SiteError[]; nextCursor: string | null; canResolve?: boolean; features?: string[] };

// ── paths (pure, tested) ─────────────────────────────────────────────────────

export const queuePaths = {
  work: (queue: WorkQueue, o: { cursor?: string | null; q?: string; filters?: ListQuery } = {}) => withQuery('/staff/work', { ...o.filters, queue, q: word(o.q ?? o.filters?.q), cursor: o.cursor }),
  suppliersOwe: (cursor?: string | null, filters?: ListQuery) => withQuery('/staff/returns/suppliers-owe-us', { ...filters, cursor }),
  returns: (queue: ReturnQueue, cursor?: string | null, filters?: ListQuery) => withQuery('/staff/returns', { ...filters, queue, cursor }),
  extras: (tab: ExtraTab, cursor?: string | null) => withQuery('/staff/extra-charges', { tab, cursor }),
  payLater: (view: 'due' | 'paid', cursor?: string | null) => withQuery('/staff/pay-later', { view, cursor }),
  salesTypes: (view: SalesTypeView, cursor?: string | null) => withQuery('/staff/sales-type-checks', { view, cursor }),
  orderPay: (id: string, what: 'pay-later' | 'sales-type-check' | 'sales-type-change') => `/staff/orders/${enc(id)}/${what}`,
  suppliers: (o: { q?: string; after?: string | null; status?: SupplierStatus; filters?: ListQuery }) => withQuery('/suppliers', { ...o.filters, status: o.status ?? 'active', q: word(o.q ?? o.filters?.q), after: o.after }),
  enquiries: (status: EnquiryStatus, after?: string | null, filters?: ListQuery) => withQuery('/supplier-enquiries', { ...filters, status, after }),
  /** "All" sends no status: every error of ours, open or resolved. */
  siteErrors: (status: SiteErrorTab, cursor?: string | null, filters?: ListQuery) => withQuery('/client-errors', { ...filters, status: status === 'all' ? null : status, cursor }),
};

// ── API ──────────────────────────────────────────────────────────────────────

export interface QueuesApi {
  work(queue: WorkQueue, o?: { cursor?: string | null; q?: string; filters?: ListQuery }): Promise<WorkPage>;
  lineAction(orderId: string, itemId: string, a: LineAction): Promise<void>;
  suppliersOwe(cursor?: string | null, filters?: ListQuery): Promise<OwedPage>;
  returns(queue: ReturnQueue, cursor?: string | null, filters?: ListQuery): Promise<ReturnPage>;
  extras(tab: ExtraTab, cursor?: string | null): Promise<ExtraPage>;
  decideExtra(id: string, decision: 'approve' | 'reject', note: string): Promise<void>;
  payLater(view: 'due' | 'paid', cursor?: string | null): Promise<PayLaterPage>;
  salesTypes(view: SalesTypeView, cursor?: string | null): Promise<SalesTypePage>;
  payLaterOption(orderId: string): Promise<PayLaterOption>;
  /** The order ships unpaid. It is marked paid only when the money is confirmed. */
  approvePayLater(orderId: string, reason: string): Promise<void>;
  approveSalesType(orderId: string, note: string): Promise<void>;
  changeSalesType(orderId: string, body: ReturnType<typeof typeChangeBody>): Promise<void>;
  suppliers(o: { q?: string; after?: string | null; status?: SupplierStatus; filters?: ListQuery }): Promise<SupplierPage>;
  enquiries(status: EnquiryStatus, after?: string | null, filters?: ListQuery): Promise<EnquiryPage>;
  siteErrors(status: SiteErrorTab, cursor?: string | null, filters?: ListQuery): Promise<SiteErrorPage>;
  siteError(id: string): Promise<{ error: SiteErrorDetail; canResolve?: boolean }>;
  setSiteError(id: string, status: 'open' | 'resolved', note: string): Promise<void>;
}

export function createQueuesApi(http: Http): QueuesApi {
  return {
    work: (queue, o) => http.get<WorkPage>(queuePaths.work(queue, o)),
    async lineAction(orderId, itemId, a) {
      const { path, body } = lineActionRequest(orderId, itemId, a);
      await http.post(path, body);
    },
    suppliersOwe: (cursor, filters) => http.get<OwedPage>(queuePaths.suppliersOwe(cursor, filters)),
    returns: (queue, cursor, filters) => http.get<ReturnPage>(queuePaths.returns(queue, cursor, filters)),
    extras: (tab, cursor) => http.get<ExtraPage>(queuePaths.extras(tab, cursor)),
    async decideExtra(id, decision, note) {
      await http.post(`/staff/extra-charges/${enc(id)}/${decision}`, note.trim() ? { note: note.trim() } : {});
    },
    payLater: (view, cursor) => http.get<PayLaterPage>(queuePaths.payLater(view, cursor)),
    salesTypes: (view, cursor) => http.get<SalesTypePage>(queuePaths.salesTypes(view, cursor)),
    payLaterOption: (id) => http.get<PayLaterOption>(queuePaths.orderPay(id, 'pay-later')),
    async approvePayLater(id, reason) { await http.post(queuePaths.orderPay(id, 'pay-later'), { reason: reason.trim() }); },
    async approveSalesType(id, note) { await http.post(queuePaths.orderPay(id, 'sales-type-check'), { note: note.trim() }); },
    async changeSalesType(id, body) { await http.post(queuePaths.orderPay(id, 'sales-type-change'), body); },
    async suppliers(o) {
      const page = await http.get<SupplierPage>(queuePaths.suppliers(o));
      return { ...page, suppliers: (page.suppliers ?? []).map(listRow) };
    },
    enquiries: (status, after, filters) => http.get<EnquiryPage>(queuePaths.enquiries(status, after, filters)),
    siteErrors: (status, cursor, filters) => http.get<SiteErrorPage>(queuePaths.siteErrors(status, cursor, filters)),
    siteError: (id) => http.get<{ error: SiteErrorDetail; canResolve?: boolean }>(`/client-errors/${enc(id)}`),
    async setSiteError(id, status, note) {
      await http.patch(`/client-errors/${enc(id)}/status`, { status, note: note.trim() });
    },
  };
}
