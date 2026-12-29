/**
 * The rest of the RV web staff panel, through its own endpoints (nothing new on
 * the server):
 *   /staff/tasks/summary, /staff/tasks/overview   home numbers, team summary (heads)
 *   /staff/tasks/inbox                            notifications
 *   /staff/problems                               problems log
 *   /staff/sales/quotations                       quotations (sellers; discount approval = GTM head / admin)
 *   /payment-requests?status=submitted            supplier payments & expenses waiting for accounts
 *   /staff/bank-transfers?status=pending          customer bank transfers waiting for accounts
 *   /staff/work/orders/:id/parcels/...            tracking steps, expected date, delivered (operations / procurement)
 *
 * Every amount is the server's. Every decision goes to the same endpoint RV web
 * uses, which re-checks who may and refuses a stale one (409); the screen then
 * shows the server's message and re-reads. Nothing here is optimistic.
 */
import type { ListQuery } from '../lib/listFilters';
import { overdueBody, overdueFields, type OverdueInput } from '../lib/overdue';
import type { Http } from './http';
import type { Frame, WorkOrder } from './types';
import { storedName, uploadTimeout } from '../lib/taskFiles';
import { withPhoto, type TaskFile } from './tasks';

const enc = encodeURIComponent;

// ── home / team ──────────────────────────────────────────────────────────────

/** The caller's own task numbers (the panel's page header). */
export type TaskSummary = {
  late: number; today: number; inbox: number; assignedComments: number; inProgress: number; doneWeek: number;
  /** Task date changes waiting for the caller to decide. */
  approvals: number;
};

export type TeamOverview = {
  team: string;
  counts: { open: number; late: number; today: number; nextWeek: number; noDate: number; unassigned: number; doneWeek: number };
  capped: boolean;
  byStatus: { status: string; label: string; count: number }[];
  people: { id: string; name: string; open: number; late: number }[];
  morePeople: number;
  late: { id: string; code: string; title: string; dueOn?: string | null; assignees?: { name: string }[] }[];
};

// ── notifications ────────────────────────────────────────────────────────────

export type InboxItem = {
  id: string;
  kind: string;
  task: { id: string; code: string; title: string } | null;
  project: { id: string; name: string } | null;
  by: { id: string; name: string } | null;
  text: string;
  read: boolean;
  at: string;
  canOpen: boolean;
};
export type InboxPage = { items: InboxItem[]; nextCursor: string | null; unread: number };

// ── problems ─────────────────────────────────────────────────────────────────

export type ProblemStatus = 'open' | 'trying' | 'resolved';
export type ProblemOutcome = 'worked' | 'partly' | 'failed';
export type ProblemTab = 'mine' | 'solved' | 'all';
export type ProblemRow = {
  id: string; title: string; status: ProblemStatus; statusLabel: string; by: string; mine: boolean;
  teamLabel: string; attemptCount: number; createdAt: string | null; updatedAt: string | null;
  resolvedAt: string | null; canEdit: boolean; resolutionPreview?: string;
};
export type Problem = ProblemRow & {
  description: string;
  resolution: string;
  attempts: { id: string; text: string; outcome: ProblemOutcome; outcomeLabel: string; by: string; at: string }[];
  files: TaskFile[];
};
export type ProblemPage = { problems: ProblemRow[]; nextCursor: string | null };

export const PROBLEM_OUTCOMES: { value: ProblemOutcome; label: string }[] = [
  { value: 'worked', label: 'Worked' },
  { value: 'partly', label: 'Partly' },
  { value: 'failed', label: 'Did not work' },
];

// ── quotations ───────────────────────────────────────────────────────────────

export type QuotationStatus = 'open' | 'on_hold' | 'accepted' | 'cancelled' | 'expired';
/** The list's tabs (`approval` = waiting for a discount decision). */
export type QuotationTab = 'open' | 'carkart' | 'on_hold' | 'approval' | 'accepted' | 'cancelled' | 'all';
/** A request from a bulk buyer's Partner app (server partnerView). */
export type CarkartRequest = {
  companyName: string;
  /** The buyer's own note. */
  note: string;
  requestedAt: string;
  /** No seller has taken it yet. */
  unclaimed: boolean;
  /** The buyer can see and accept the current version. */
  shared: boolean;
  sharedAt: string | null;
  sharedByName: string | null;
};
export type Quotation = {
  id: string;
  number: string;
  version: number;
  status: QuotationStatus;
  /** The lead it was made from. Absent from an older server. */
  lead?: { kind: 'lead' | 'meta'; id: string; name: string } | null;
  hold: { until: string; note: string; by: string; due: boolean } | null;
  customer: { name?: string; phone?: string; email?: string; city?: string };
  shippingAddress?: {
    houseNumber?: string; addressLine1?: string; addressLine2?: string; landmark?: string; city?: string; state?: string; postalCode?: string;
  } | null;
  items: { name: string; variantLabel: string | null; quantity: number; price: number; listPrice: number | null; custom: boolean }[];
  subtotal: number;
  discount: { percent?: number; amount?: number; reason?: string } | null;
  totalAmount: number;
  approval: {
    state: 'not_needed' | 'needed' | 'pending' | 'approved' | 'rejected';
    percent: number | null;
    threshold: number;
    priceKey: string | null;
    reason: string | null;
    requestedByName: string | null;
    requestedAt: string | null;
    decidedByName: string | null;
    decidedAt: string | null;
    /** Only on a pending one, read from the detail endpoint. */
    canDecide?: boolean;
  };
  notes: string;
  validUntil: string;
  salesPerson: string | null;
  orderId: string | null;
  createdAt: string;
  /** Only on a Carkart buyer's request. */
  partner?: CarkartRequest | null;
};
export type QuotationPage = { quotations: Quotation[]; nextCursor: string | null; summary?: { count: number; total: number | null } };

// ── accounts approvals ───────────────────────────────────────────────────────

export type PaymentRequest = {
  id: string;
  number: string;
  kind: 'supplier' | 'expense';
  statusLabel: string;
  teamLabel: string;
  requestedBy: string;
  /** Rupees; 0 while `rupeesPending` (a foreign bill not yet paid). */
  amount: number;
  currency?: string;
  foreignAmount?: number | null;
  rupeesPending?: boolean;
  category: string;
  categoryLabel?: string;
  description: string;
  payee: { name: string; method: string };
  order: { id: string; number: string } | null;
  itemNames: string[];
  orderCancelled?: boolean;
  margin?: { below: boolean; pct: number | null; minPct: number; reason?: string } | null;
  rev?: number;
  createdAt: string;
  /** Supplier credit used on it, the bill before credit, and whether credit pays all of it (the server's figures). */
  credit?: { amount: number } | null;
  bill?: number | null;
  paidByCredit?: boolean;
  can: { approve: boolean; decline: boolean; credit?: boolean };
};
export type PaymentPage = { requests: PaymentRequest[]; nextCursor: string | null; summary?: { count: number; capped: boolean } };

export type BankTransfer = {
  id: string;
  orderId: string;
  orderNumber: string;
  customer: { name: string; city: string };
  salesPerson: string;
  amount: number;
  reference: string;
  paidOn: string;
  note: string;
  status: string;
  statusLabel: string;
  recordedBy: string;
  recordedAt: string;
  files: { id: string; name: string; contentType?: string }[];
  /** Set when it was paid in several payments: each with its own UTR. */
  payments?: { reference: string; amount: number; paidOn: string }[];
  can: { confirm: boolean; reject: boolean };
};
/** A transfer's screenshot, served with the app's login. */
export const transferFile = (id: string, fileId: string) => `/api/v1/staff/bank-transfers/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`;
export type TransferStatus = 'pending' | 'confirmed' | 'rejected' | 'withdrawn' | 'all';
export type BankTransferPage = { transfers: BankTransfer[]; nextCursor: string | null; summary?: { count: number } };

// ── parcels (operations / procurement) ───────────────────────────────────────

export type ParcelStepStatus = 'picked_up' | 'in_transit' | 'out_for_delivery' | 'delivery_failed';
export const PARCEL_STEPS: { value: ParcelStepStatus; label: string }[] = [
  { value: 'picked_up', label: 'Picked up' },
  { value: 'in_transit', label: 'In transit' },
  { value: 'out_for_delivery', label: 'Out for delivery' },
  { value: 'delivery_failed', label: 'Delivery failed' },
];

// ── paths (pure, tested) ─────────────────────────────────────────────────────

function withQuery(base: string, params: Record<string, string | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}
const word = (q?: string) => q?.trim().slice(0, 60) || undefined;

export const paths = {
  inbox: (o: { unread?: boolean; cursor?: string | null }) =>
    withQuery('/staff/tasks/inbox', { state: o.unread ? 'unread' : 'all', cursor: o.cursor }),
  problems: (o: { tab: ProblemTab; cursor?: string | null; q?: string; filters?: ListQuery }) =>
    withQuery('/staff/problems', { ...o.filters, tab: o.tab, q: word(o.q ?? o.filters?.q), cursor: o.cursor }),
  quotations: (o: { tab?: QuotationTab; cursor?: string | null; q?: string; filters?: ListQuery }) =>
    withQuery('/staff/sales/quotations', { ...o.filters, status: o.tab === 'all' ? null : o.tab, q: word(o.q ?? o.filters?.q), cursor: o.cursor }),
  payments: (cursor?: string | null) => withQuery('/payment-requests', { status: 'submitted', cursor }),
  bankTransfers: (cursor?: string | null, status: TransferStatus = 'pending', filters?: ListQuery) => withQuery('/staff/bank-transfers', { ...filters, status, cursor }),
  overview: (team?: string) => withQuery('/staff/tasks/overview', { team }),
  parcel: (orderId: string, shipmentId: string) => `/staff/work/orders/${enc(orderId)}/parcels/${enc(shipmentId)}`,
};

/** A reason the server will accept: 3+ characters after trimming (null = fine). */
export function reasonProblem(note: string, what = 'Say why'): string | null {
  return note.trim().length >= 3 ? null : `${what} (at least 3 characters).`;
}

/** One id per "save" tap, so a retried create is not stored twice (the server keys on it). */
export function clientId(): string {
  return `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ── API ──────────────────────────────────────────────────────────────────────

export interface WorkApi {
  taskSummary(): Promise<TaskSummary>;
  teamOverview(team?: string): Promise<TeamOverview>;

  inbox(o: { unread?: boolean; cursor?: string | null }): Promise<InboxPage>;
  inboxRead(id: string): Promise<void>;
  inboxReadAll(upTo: string): Promise<void>;

  problems(o: { tab: ProblemTab; cursor?: string | null; q?: string; filters?: ListQuery }): Promise<ProblemPage>;
  problem(id: string): Promise<Problem>;
  /** With its photos and files; a retry with the same clientId is stored once. */
  createProblem(input: { title: string; description: string; clientId: string; files?: Frame[] }): Promise<Problem>;
  updateProblem(id: string, input: { title: string; description: string }): Promise<Problem>;
  addAttempt(id: string, input: { text: string; outcome: ProblemOutcome }): Promise<Problem>;
  resolveProblem(id: string, resolution: string): Promise<Problem>;
  reopenProblem(id: string): Promise<Problem>;
  /** Attach photos or files (multipart `files`, the types and sizes tasks take); returns the updated problem. */
  addProblemFiles(id: string, files: Frame[]): Promise<Problem>;
  removeProblemFile(id: string, url: string): Promise<Problem>;

  /** No `tab` = every status (the app-wide search). */
  quotations(o: { tab?: QuotationTab; cursor?: string | null; q?: string; filters?: ListQuery }): Promise<QuotationPage>;
  quotation(id: string): Promise<Quotation>;
  decideDiscount(id: string, input: { decision: 'approve' | 'reject'; note: string; priceKey: string | null }): Promise<Quotation>;
  /** The quotation PDF the customer gets, downloaded to the phone; returns its local uri. */
  quotationPdf(q: Pick<Quotation, 'id' | 'number'>): Promise<string>;

  payments(cursor?: string | null): Promise<PaymentPage>;
  decidePayment(r: Pick<PaymentRequest, 'id' | 'rev'>, input: { action: 'approve' | 'decline'; note: string; acceptBelowMargin?: boolean }): Promise<void>;
  /** Waiting ones by default (Approvals); the Bank transfers screen asks for the other statuses. The server scopes the list. */
  bankTransfers(cursor?: string | null, status?: TransferStatus, filters?: ListQuery): Promise<BankTransferPage>;
  confirmTransfer(id: string): Promise<void>;
  rejectTransfer(id: string, note: string): Promise<void>;

  addParcelStep(orderId: string, shipmentId: string, input: { status: ParcelStepStatus; note: string; expectedSteps: number }): Promise<WorkOrder>;
  setParcelEta(orderId: string, shipmentId: string, input: { date: string; previousDate: string | null }): Promise<WorkOrder>;
  markDelivered(orderId: string, shipmentId: string): Promise<WorkOrder>;
  /** Why an overdue parcel is late. The same requestId twice adds one entry. */
  giveOverdueReason(orderId: string, shipmentId: string, input: OverdueInput): Promise<WorkOrder>;
  /** Operations: a parcel marked delivered by mistake goes back in transit. */
  undoDelivered(orderId: string, shipmentId: string): Promise<WorkOrder>;
}

export type WorkDeps = {
  http: Http;
  /** Ends in /api/v1. */
  baseUrl: string;
  downloadPdf: (url: string, headers: Record<string, string>, fileName: string) => Promise<string>;
  /** Web builds send a Blob instead of a native { uri } file part. */
  isWeb?: boolean;
};

export function createWorkApi({ http, baseUrl, downloadPdf, isWeb = false }: WorkDeps): WorkApi {
  const P = '/staff/problems';
  const sendFiles = async (path: string, form: FormData, files: Frame[]) => {
    for (const [i, f] of files.entries()) await withPhoto(form, f, isWeb, 'files', i + 1);
    return (await http.upload<{ problem: Problem }>(path, form, 'POST', uploadTimeout(files))).problem;
  };
  const Q = '/staff/sales/quotations';
  return {
    taskSummary: () => http.get<TaskSummary>('/staff/tasks/summary'),
    teamOverview: (team) => http.get<TeamOverview>(paths.overview(team)),

    inbox: (o) => http.get<InboxPage>(paths.inbox(o)),
    inboxRead: async (id) => {
      await http.patch(`/staff/tasks/inbox/${enc(id)}`, { state: 'read' });
    },
    inboxReadAll: async (upTo) => {
      await http.post('/staff/tasks/inbox/read-all', { upTo });
    },

    problems: (o) => http.get<ProblemPage>(paths.problems(o)),
    problem: async (id) => (await http.get<{ problem: Problem }>(`${P}/${enc(id)}`)).problem,
    async createProblem({ title, description, clientId: cid, files = [] }) {
      const body = { title: title.trim(), description: description.trim(), clientId: cid };
      if (!files.length) return (await http.post<{ problem: Problem }>(P, body)).problem;
      const form = new FormData();
      for (const [k, v] of Object.entries(body)) form.append(k, v);
      return sendFiles(P, form, files);
    },
    updateProblem: async (id, { title, description }) =>
      (await http.patch<{ problem: Problem }>(`${P}/${enc(id)}`, { title: title.trim(), description: description.trim() })).problem,
    addAttempt: async (id, { text, outcome }) =>
      (await http.post<{ problem: Problem }>(`${P}/${enc(id)}/attempts`, { text: text.trim(), outcome })).problem,
    resolveProblem: async (id, resolution) =>
      (await http.post<{ problem: Problem }>(`${P}/${enc(id)}/resolve`, { resolution: resolution.trim() })).problem,
    reopenProblem: async (id) => (await http.post<{ problem: Problem }>(`${P}/${enc(id)}/reopen`, {})).problem,
    addProblemFiles: (id, files) => sendFiles(`${P}/${enc(id)}/files`, new FormData(), files),
    removeProblemFile: async (id, url) => (await http.del<{ problem: Problem }>(`${P}/${enc(id)}/files/${enc(storedName(url))}`)).problem,

    quotations: (o) => http.get<QuotationPage>(paths.quotations(o)),
    quotation: async (id) => (await http.get<{ quotation: Quotation }>(`${Q}/${enc(id)}`)).quotation,
    decideDiscount: async (id, { decision, note, priceKey }) =>
      (await http.post<{ quotation: Quotation }>(`${Q}/${enc(id)}/approval/decide`, {
        decision,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(priceKey ? { priceKey } : {}),
      })).quotation,

    quotationPdf: async (q) =>
      downloadPdf(`${baseUrl}${Q}/${enc(q.id)}/pdf`, await http.authHeader(), `${q.number.replace(/[^\w-]+/g, '-')}.pdf`),

    payments: (cursor) => http.get<PaymentPage>(paths.payments(cursor)),
    decidePayment: async (r, { action, note, acceptBelowMargin }) => {
      await http.post(`/payment-requests/${enc(r.id)}/${action}`, {
        note: note.trim(),
        // Approve the version on screen: the server refuses if it was edited since.
        ...(action === 'approve' && r.rev != null ? { rev: r.rev } : {}),
        ...(action === 'approve' && acceptBelowMargin ? { acceptBelowMargin: true } : {}),
      });
    },
    bankTransfers: (cursor, status, filters) => http.get<BankTransferPage>(paths.bankTransfers(cursor, status, filters)),
    confirmTransfer: async (id) => {
      await http.post(`/staff/bank-transfers/${enc(id)}/confirm`, {});
    },
    rejectTransfer: async (id, note) => {
      await http.post(`/staff/bank-transfers/${enc(id)}/reject`, { note: note.trim() });
    },

    addParcelStep: async (orderId, shipmentId, { status, note, expectedSteps }) =>
      (await http.post<{ order: WorkOrder }>(`${paths.parcel(orderId, shipmentId)}/steps`, {
        status, expectedSteps, ...(note.trim() ? { note: note.trim() } : {}),
      })).order,
    setParcelEta: async (orderId, shipmentId, { date, previousDate }) =>
      (await http.put<{ order: WorkOrder }>(`${paths.parcel(orderId, shipmentId)}/eta`, { date, previousDate })).order,
    async giveOverdueReason(orderId, shipmentId, input) {
      const path = `${paths.parcel(orderId, shipmentId)}/overdue-reason`;
      if (!input.file) return (await http.put<{ order: WorkOrder }>(path, overdueBody(input))).order;
      const form = new FormData();
      for (const [k, v] of overdueFields(input)) form.append(k, v);
      await withPhoto(form, input.file, isWeb, 'file');
      return (await http.upload<{ order: WorkOrder }>(path, form, 'PUT')).order;
    },
    markDelivered: async (orderId, shipmentId) =>
      (await http.post<{ order: WorkOrder }>(`/staff/work/orders/${enc(orderId)}/delivered`, { shipmentId })).order,
    undoDelivered: async (orderId, shipmentId) =>
      (await http.post<{ order: WorkOrder }>(`/staff/work/orders/${enc(orderId)}/undo-delivered`, { shipmentId })).order,
  };
}
