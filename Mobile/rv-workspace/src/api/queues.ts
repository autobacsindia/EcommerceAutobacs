/**
 * The team queues of the RV web staff panel, on the phone — same endpoints:
 *   Work queues      GET  /staff/work?queue=procurement|deliveries|decisions|refunds
 *   Order line       POST /staff/work/orders/:id/lines/:itemId/{stock,decision,undo-stock,undo-decision}
 *                    — only the buttons the server lists in that line's `actions`
 *   Returns          GET  /staff/returns?queue=…                       (read only)
 *   Extra charges    GET  /staff/extra-charges?tab=…, POST /:id/approve|reject (accounts; server can.decide)
 *   Pay later        GET  /staff/pay-later?view=due|paid                (read only)
 *   Suppliers        GET  /suppliers?q=&after=                          (read only; account numbers stay masked)
 *   Enquiries        GET  /supplier-enquiries?status=&after=            (read only)
 *   Website errors   GET  /client-errors, PATCH /client-errors/:id/status (developer, admin)
 * Kept on RV web on purpose: approving a refund (sends money), supplier payments,
 * supplier/enquiry editing, customer refunds on returns. (Shipping with photos
 * is in api/desk.ts.)
 */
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

export type ReturnQueue = 'review' | 'pickup' | 'inspect' | 'supplier_pickup' | 'refund' | 'supplier' | 'mine' | 'all';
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
  can?: { decide?: boolean };
};
export type ExtraPage = { extras: ExtraCharge[]; nextCursor: string | null };

// ── pay later ────────────────────────────────────────────────────────────────

export type PayLaterRow = {
  id: string;
  orderNumber: string;
  amount: number;
  customer: { name: string; phone?: string; city?: string };
  salesPerson?: string;
  payLater?: { label?: string; dueAt?: string | null; overdueDays?: number | null } | null;
};
export type PayLaterPage = { orders: PayLaterRow[]; nextCursor: string | null; summary?: { owed: number; count: number; overdue: number } };

// ── suppliers / enquiries ────────────────────────────────────────────────────

export type SupplierRow = {
  id: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  gstin?: string;
  active: boolean;
  payment?: { method?: string; accountMasked?: string; upiId?: string; bankName?: string } | null;
};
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
};
export type SiteErrorPage = { errors: SiteError[]; nextCursor: string | null; canResolve?: boolean };

// ── paths (pure, tested) ─────────────────────────────────────────────────────

export const queuePaths = {
  work: (queue: WorkQueue, o: { cursor?: string | null; q?: string } = {}) => withQuery('/staff/work', { queue, q: word(o.q), cursor: o.cursor }),
  returns: (queue: ReturnQueue, cursor?: string | null) => withQuery('/staff/returns', { queue, cursor }),
  extras: (tab: ExtraTab, cursor?: string | null) => withQuery('/staff/extra-charges', { tab, cursor }),
  payLater: (view: 'due' | 'paid', cursor?: string | null) => withQuery('/staff/pay-later', { view, cursor }),
  suppliers: (o: { q?: string; after?: string | null }) => withQuery('/suppliers', { status: 'active', q: word(o.q), after: o.after }),
  enquiries: (status: EnquiryStatus, after?: string | null) => withQuery('/supplier-enquiries', { status, after }),
  siteErrors: (status: 'open' | 'resolved', cursor?: string | null) => withQuery('/client-errors', { status, cursor }),
};

// ── API ──────────────────────────────────────────────────────────────────────

export interface QueuesApi {
  work(queue: WorkQueue, o?: { cursor?: string | null; q?: string }): Promise<WorkPage>;
  lineAction(orderId: string, itemId: string, a: LineAction): Promise<void>;
  returns(queue: ReturnQueue, cursor?: string | null): Promise<ReturnPage>;
  extras(tab: ExtraTab, cursor?: string | null): Promise<ExtraPage>;
  decideExtra(id: string, decision: 'approve' | 'reject', note: string): Promise<void>;
  payLater(view: 'due' | 'paid', cursor?: string | null): Promise<PayLaterPage>;
  suppliers(o: { q?: string; after?: string | null }): Promise<SupplierPage>;
  enquiries(status: EnquiryStatus, after?: string | null): Promise<EnquiryPage>;
  siteErrors(status: 'open' | 'resolved', cursor?: string | null): Promise<SiteErrorPage>;
  setSiteError(id: string, status: 'open' | 'resolved', note: string): Promise<void>;
}

export function createQueuesApi(http: Http): QueuesApi {
  return {
    work: (queue, o) => http.get<WorkPage>(queuePaths.work(queue, o)),
    async lineAction(orderId, itemId, a) {
      const { path, body } = lineActionRequest(orderId, itemId, a);
      await http.post(path, body);
    },
    returns: (queue, cursor) => http.get<ReturnPage>(queuePaths.returns(queue, cursor)),
    extras: (tab, cursor) => http.get<ExtraPage>(queuePaths.extras(tab, cursor)),
    async decideExtra(id, decision, note) {
      await http.post(`/staff/extra-charges/${enc(id)}/${decision}`, note.trim() ? { note: note.trim() } : {});
    },
    payLater: (view, cursor) => http.get<PayLaterPage>(queuePaths.payLater(view, cursor)),
    suppliers: (o) => http.get<SupplierPage>(queuePaths.suppliers(o)),
    enquiries: (status, after) => http.get<EnquiryPage>(queuePaths.enquiries(status, after)),
    siteErrors: (status, cursor) => http.get<SiteErrorPage>(queuePaths.siteErrors(status, cursor)),
    async setSiteError(id, status, note) {
      await http.patch(`/client-errors/${enc(id)}/status`, { status, note: note.trim() });
    },
  };
}
