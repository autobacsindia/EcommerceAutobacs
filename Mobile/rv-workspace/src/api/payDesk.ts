/**
 * One payment request, opened — the same record and the same buttons as RV web's
 * payment panel (Front-end/web components/payments/PaymentRequestDetail):
 *   GET  /payment-requests/:id                                   everything it carries + `can`
 *   POST /payment-requests/:id/approve { note, rev, acceptBelowMargin }   accounts or the admin
 *   POST /payment-requests/:id/decline { note }                           accounts or the admin
 *   POST /payment-requests/:id/hold    { note } · /release { note }       accounts or the admin
 *   POST /payment-requests/:id/cancel                                     who raised it, their head, the admin
 *   POST /payment-requests/:id/pay  (multipart)                           the admin only — RECORDS a payment
 *        method, reference, transactionAt, rupees | paidFrom+sentAmount+accountLabel, note, payVersion, slipRead, proofReason, proof
 *   POST /slip-reader/read (multipart: slip, excludeId)                   reads the screenshot; its signed token goes back as slipRead
 *   POST /payment-requests/:id/courier-partner { courierPartnerId, rev }  an expense that is a courier charge (can.moveToCourier)
 *   PUT  /payment-requests/:id (multipart: reason, rev, formKey, …)       correct it before it is paid (can.edit; lib/payEdit.ts)
 *   PUT  /payment-requests/:id/payment (multipart: reason, formKey, …)    correct how a paid one was paid (can.editPayment)
 *   POST /payment-requests/:id/order { orderId } · /links { project, task, reference }   what it is for; no money changes
 *   GET  /payment-requests/:id/slip · /files/:fileId                      the slip / receipt PDF, a bill or screenshot
 *
 * The workflow is the server's: a team raises → accounts (or the admin) approves →
 * the admin pays from the company bank and records it here. `can.*` says which
 * button this person gets now; the app never decides that itself.
 *
 * Money: every amount shown is the server's. "Record payment" moves no money —
 * the admin has already paid from the bank; this stores how, the reference and
 * the screenshot. `payVersion` (the figures this screen showed) goes back with
 * it, so a request edited meanwhile is refused instead of recorded.
 */
import type { CustomPayment } from '../lib/customPayment';
import { proofFields, type PayProofState, type SlipReadResult } from '../lib/payProof';
import type { Http } from './http';
import { withPhoto } from './tasks';
import type { Frame } from './types';

const enc = encodeURIComponent;
const PR = '/payment-requests';

export type PayStatus = 'submitted' | 'approved' | 'on_hold' | 'paid' | 'declined' | 'cancelled'
  /** A courier payment saved before its partner or amount is known. */
  | 'incomplete';
export type PaidMethod = 'razorpay' | 'bank' | 'upi' | 'card' | 'other';
/** The server's list (paymentRequestService PAID_METHODS), in the order RV web offers them. */
export const PAID_METHODS: { value: PaidMethod; label: string }[] = [
  { value: 'razorpay', label: 'Razorpay' },
  { value: 'bank', label: 'Bank transfer' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
];

export type Payee = {
  name?: string; method?: 'upi' | 'bank' | 'card' | ''; upiId?: string; accountName?: string; accountNumber?: string;
  ifsc?: string; swift?: string; bankName?: string; phone?: string;
  cardType?: string; cardNetwork?: string; cardLast4?: string; cardName?: string; cardLabel?: string;
};
export type PayFile = { id: string; kind: 'bill' | 'qr' | 'proof'; name?: string; contentType?: string; bytes?: number };
export type PayCan = {
  approve?: boolean; decline?: boolean; pay?: boolean; hold?: boolean; release?: boolean; cancel?: boolean;
  credit?: boolean; edit?: boolean; editPayment?: boolean; linkOrder?: boolean; linkProject?: boolean;
  /** An ordinary expense that is really a courier charge. */
  moveToCourier?: boolean;
  /** A courier expense with details missing, or already paid and not yet approved: its own form (app/couriers/expense). */
  editCourierExpense?: boolean;
};

/** paymentRequestService shape() — only what this screen reads. */
export type PayDetail = {
  id: string;
  number: string;
  kind: 'supplier' | 'expense';
  status: PayStatus;
  statusLabel: string;
  team?: string;
  teamLabel?: string;
  /** One part of a made-to-order deal: its currency is the deal's. */
  dealId?: string | null;
  supplier?: { id: string } | null;
  /** Added by hand on the Paid list (paid outside the panel). */
  manual?: { addedByName: string; addedAt: string; paidFrom: string; paidBy: string; relatedPayment: { id: string; number: string } | null } | null;
  /** Seen by a team that may not change it. */
  viewOnly?: boolean;
  /** An overseas purchase: where it is. null = not tracked as an import. */
  importShipment?: import('./imports').ImportSummary | null;
  /** Paid, then the order changed: the money the supplier must give back. */
  supplierRefund?: import('./supplierLedger').SupplierRefund | null;
  /** Each edit's reason and old and new values. */
  edits?: { at: string; byName: string; role?: string; reason: string; changes: { field: string; from: string; to: string }[] }[];
  requestedBy: string;
  amount: number;
  currency?: string;
  foreignAmount?: number | null;
  fxRate?: number | null;
  rupeesPending?: boolean;
  paidFrom?: { currency: string; amount: number; label: string } | null;
  category?: string;
  categoryLabel?: string;
  partLabel?: string;
  reimbursement?: { type: string; on?: string | null; km?: number | null; ratePerKm?: number | null; from?: string; to?: string } | null;
  custom?: CustomPayment | null;
  description?: string;
  payee: Payee;
  order?: { id: string; number: string } | null;
  project?: { id: string; code: string; name: string } | null;
  task?: { id: string; code: string; title: string } | null;
  reference?: string;
  itemNames?: string[];
  customer?: { name?: string; phone?: string; alternatePhone?: string; city?: string } | null;
  closedBy?: string;
  supplierBillId?: string | null;
  credit?: { amount: number } | null;
  bill?: number | null;
  paidByCredit?: boolean;
  margin?: { below: boolean; pct: number | null; minPct: number; reason?: string; acceptedByName?: string } | null;
  bankNotice?: { at: string; byName?: string } | null;
  orderCancelled?: boolean;
  courierPartner?: { id: string } | null;
  /** Paid by the team before accounts saw it: approving closes it as paid. */
  paidAlready?: { method: string; on: string | null; reference: string } | null;
  /** What a courier payment with details missing still needs. */
  missing?: string[];
  files: PayFile[];
  payment?: { method: string; reference?: string; paidByName?: string; paidAt?: string; transactionAt?: string | null } | null;
  decisionNote?: string;
  hold?: { note?: string; byName?: string; role?: string; at?: string | null } | null;
  history: { at: string; byName: string; role?: string; action: string; note?: string }[];
  rev?: number;
  editedAt?: string | null;
  createdAt: string;
  ownRequestNote?: string | null;
  can: PayCan;
  /** Only for whoever pays: sent back with "Record payment". */
  payVersion?: string;
};

export type PayAction = 'approve' | 'decline' | 'hold' | 'release' | 'cancel';

export type PayInput = {
  method: PaidMethod;
  reference: string;
  /** ISO instant: when the money was sent. */
  transactionAt: string;
  /** A foreign bill only. 'inr' = the Indian rupee account (rupees = the bank's debit); 'foreign' = an account in the bill's currency. */
  paidFrom: 'inr' | 'foreign';
  rupees: string;
  sentAmount: string;
  accountLabel: string;
  note: string;
  proof: Frame[];
  /** The screenshot check (lib/payProof.ts): the server refuses a payment without it. */
  check: PayProofState;
  slipToken: string;
  proofReason: string;
};

// ── pure helpers (tested) ────────────────────────────────────────────────────

const num = (n: number, max = 2) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: max });
const inr = (n: number) => `₹${num(n)}`;

/** "THB 22,950" for a foreign bill, '' for a rupee one (RV web billAmount). */
export function billAmount(r: Pick<PayDetail, 'currency' | 'foreignAmount'>): string {
  return r.currency && r.currency !== 'INR' && r.foreignAmount != null ? `${r.currency} ${num(r.foreignAmount)}` : '';
}

/** The headline money: rupees, or the foreign bill while its rupees are not known / it was paid from a foreign account. */
export function amountText(r: Pick<PayDetail, 'amount' | 'currency' | 'foreignAmount' | 'rupeesPending' | 'paidFrom'>): string {
  return (r.rupeesPending || r.paidFrom) && billAmount(r) ? billAmount(r) : inr(r.amount);
}

/** How the payee is paid, in one line (RV web payByLine). Never empty. */
export function payByLine(p: Payee | null | undefined): string {
  if (!p) return 'Not given yet — accounts can add it';
  if (p.method === 'upi') return `UPI · ${p.upiId || 'scan their QR (attached)'}`;
  if (p.method === 'card') {
    const card = p.cardLabel || [p.cardNetwork, p.cardType, p.cardLast4 ? `•••• ${p.cardLast4}` : ''].filter(Boolean).join(' ');
    return `Card · ${card || 'details not given yet'}`;
  }
  if (p.method === 'bank') {
    const code = p.ifsc ? `IFSC ${p.ifsc}` : p.swift ? `SWIFT ${p.swift}` : '';
    const parts = [p.accountName, p.accountNumber ? `A/c ${p.accountNumber}` : '', code].filter(Boolean);
    return `Bank · ${parts.join(', ') || 'details not given yet'}${p.bankName ? ` (${p.bankName})` : ''}`;
  }
  return 'Not given yet — accounts can add it';
}

/** What the request is, as its heading ("Supplier payment — Advance", "Courier expense"). */
export function kindLine(r: Pick<PayDetail, 'kind' | 'partLabel' | 'categoryLabel' | 'reimbursement' | 'custom'>): string {
  if (r.kind === 'supplier') return r.partLabel ? `Supplier payment — ${r.partLabel}` : 'Supplier payment';
  const name = r.categoryLabel || 'Expense';
  return r.reimbursement || r.custom || /expense/i.test(name) ? name : `${name} expense`;
}

export const HISTORY_LABELS: Record<string, string> = {
  submitted: 'Raised', approved: 'Approved', declined: 'Declined', on_hold: 'Put on hold', released: 'Hold released',
  paid: 'Paid', cancelled: 'Cancelled', edited: 'Edited', payment_edited: 'Payment record corrected',
};
export const FILE_LABELS: Record<PayFile['kind'], string> = { bill: 'Bill / invoice', qr: 'Payment QR', proof: 'Payment screenshot' };

/** "Bill 2", "Payment screenshot" — numbered within their kind when there are several. */
export function fileLabel(files: PayFile[], f: PayFile): string {
  const same = files.filter((x) => x.kind === f.kind);
  return `${FILE_LABELS[f.kind] ?? 'File'}${same.length > 1 ? ` ${same.indexOf(f) + 1}` : ''}`;
}

const MONEY = /^\d+(\.\d{1,2})?$/;

/**
 * Why "Mark as paid" cannot be sent yet ('' = it can). The server checks all of
 * it again; this only saves a round trip and a confusing refusal.
 */
export function payProblem(r: Pick<PayDetail, 'currency' | 'foreignAmount' | 'rupeesPending'>, i: PayInput, now = Date.now()): string {
  if (!PAID_METHODS.some((m) => m.value === i.method)) return 'Choose how it was paid.';
  const at = Date.parse(i.transactionAt);
  if (!i.transactionAt || Number.isNaN(at)) return 'Pick the date and time the money was sent.';
  if (at > now + 5 * 60_000) return 'The transaction time cannot be in the future.';
  const foreign = Boolean(billAmount(r));
  if (foreign && i.paidFrom === 'foreign') {
    const sent = i.sentAmount.replace(/,/g, '').trim();
    if (!sent) return `Enter the ${r.currency} amount sent.`;
    if (!MONEY.test(sent) || !(Number(sent) > 0)) return `Enter the ${r.currency} amount as a number, e.g. 10000 or 10000.50.`;
    return '';
  }
  const rupees = i.rupees.trim();
  if (foreign && r.rupeesPending && !rupees) return 'Enter the rupees the bank debited for this bill.';
  if (foreign && rupees && (!MONEY.test(rupees) || !(Number(rupees) > 0))) return 'Enter the rupees debited as a number, e.g. 56227 or 56227.50.';
  return '';
}

/** The form fields POST /payment-requests/:id/pay takes — the same ones RV web sends. */
export function payFields(r: Pick<PayDetail, 'currency' | 'foreignAmount' | 'payVersion'>, i: PayInput): [string, string][] {
  const f: [string, string][] = [['method', i.method], ['reference', i.reference.trim()], ['transactionAt', i.transactionAt]];
  // A rupee request never sends an amount: what accounts approved is what is recorded.
  if (billAmount(r)) {
    if (i.paidFrom === 'foreign') {
      f.push(['paidFrom', 'foreign'], ['sentAmount', i.sentAmount.replace(/,/g, '').trim()]);
      if (i.accountLabel.trim()) f.push(['accountLabel', i.accountLabel.trim()]);
    } else if (i.rupees.trim()) f.push(['rupees', i.rupees.trim()]);
  }
  if (i.note.trim()) f.push(['note', i.note.trim()]);
  if (r.payVersion) f.push(['payVersion', r.payVersion]);
  f.push(...proofFields(i.check, i.slipToken, i.proofReason));
  return f;
}

/** The JSON body of approve / decline / hold / release / cancel. */
export function actBody(r: Pick<PayDetail, 'rev'>, action: PayAction, note: string, acceptBelowMargin: boolean): Record<string, unknown> {
  return {
    note: note.trim(),
    // Approve the version on screen: the server refuses if it was edited since.
    ...(action === 'approve' && r.rev != null ? { rev: r.rev } : {}),
    ...(action === 'approve' && acceptBelowMargin ? { acceptBelowMargin: true } : {}),
  };
}

export const payPaths = {
  one: (id: string) => `${PR}/${enc(id)}`,
  act: (id: string, action: PayAction | 'pay') => `${PR}/${enc(id)}/${action}`,
  /** Paths on the API host for the file helpers (they carry /api/v1 themselves). */
  slip: (id: string) => `/api/v1${PR}/${enc(id)}/slip`,
  file: (id: string, fileId: string) => `/api/v1${PR}/${enc(id)}/files/${enc(fileId)}`,
};

// ── Admin "To pay": everything only the admin pays (GET /admin/to-pay) ────────

export type ToPayType = 'supplier' | 'expense' | 'reimbursement' | 'subscription' | 'refund_bank' | 'refund_order' | 'refund_extra' | 'affiliate';
export type ToPayRow = {
  key: string;
  type: ToPayType;
  typeLabel: string;
  /** The record to open: a payment request, a return, an order, or an affiliate payout. */
  id: string;
  ref: string;
  who: string;
  detail: string;
  /** null = no rupee figure yet (a foreign bill; a refund priced when it is recorded). */
  amount: number | null;
  amountNote: string;
  status: 'to_pay' | 'on_hold' | 'failed';
  statusLabel: string;
  waitingSince: string | null;
};
export type ToPayTotals = { count: number; total: number; onHold: number; onHoldTotal: number; failed: number; unpriced: number };
export type ToPayPage = {
  items: ToPayRow[];
  nextCursor: string | null;
  type: string;
  truncated: boolean;
  /** First page only: counts and totals over every kind, worked out by the server. */
  summary?: ToPayTotals & { byType: (ToPayTotals & { type: ToPayType; label: string })[] };
};

/**
 * Where each kind is paid in this app — the list only opens it, it never pays.
 * Affiliate payouts have no app screen: null (paid on RV web).
 */
export function toPayTarget(r: Pick<ToPayRow, 'type' | 'id'>): { pathname: string; params?: Record<string, string> } | null {
  switch (r.type) {
    case 'refund_bank': return { pathname: '/return-refund/[id]', params: { id: r.id } };
    case 'refund_order': return { pathname: '/refunds' };
    case 'refund_extra': return { pathname: '/extra-charges' };
    case 'affiliate': return null;
    default: return { pathname: '/payments/[id]', params: { id: r.id } };
  }
}

export const TO_PAY_ACTION: Record<ToPayType, string> = {
  supplier: 'Open to pay', expense: 'Open to pay', reimbursement: 'Open to pay', subscription: 'Open to pay',
  refund_bank: 'Pay by bank', refund_order: 'Open refunds', refund_extra: 'Open extra charges', affiliate: 'Paid on RV web',
};

/** "3 on hold (₹4,000, not counted) · 1 with no rupee amount yet · 2 failed" — the server's counts, in words. */
export function toPayExtras(t: ToPayTotals, money: (n: number) => string): string {
  return [
    t.onHold ? `${t.onHold} on hold (${money(t.onHoldTotal)}, not counted)` : '',
    t.unpriced ? `${t.unpriced} with no rupee amount yet` : '',
    t.failed ? `${t.failed} failed` : '',
  ].filter(Boolean).join(' · ');
}

export const toPayPath = (type: string, cursor: string | null): string => {
  const q = [type ? `type=${encodeURIComponent(type)}` : '', cursor ? `cursor=${encodeURIComponent(cursor)}` : ''].filter(Boolean).join('&');
  return `/admin/to-pay${q ? `?${q}` : ''}`;
};

// ── API ──────────────────────────────────────────────────────────────────────

export interface PayDeskApi {
  get(id: string): Promise<PayDetail>;
  act(r: Pick<PayDetail, 'id' | 'rev'>, action: PayAction, note?: string, acceptBelowMargin?: boolean): Promise<PayDetail>;
  /** The admin records a payment already made from the bank. Moves no money. */
  pay(r: Pick<PayDetail, 'id' | 'currency' | 'foreignAmount' | 'payVersion'>, input: PayInput): Promise<PayDetail>;
  /** Reads one payment screenshot or PDF. Suggestions only: nothing is stored. */
  /** `expectedAmount`: for money with no request yet (a hand-added payment, one transfer for many); the server then warns when the slip differs. */
  readSlip(file: Frame, excludeId?: string, expectedAmount?: number): Promise<SlipReadResult>;
  /** Correct a request before it is paid. `fields`: lib/payEdit editFields. */
  edit(id: string, fields: [string, string][], files: { bills: Frame[]; qr: Frame[] }): Promise<PayDetail>;
  /** Correct how a paid one was paid. `fields`: lib/payEdit paidFields. */
  editPaid(id: string, fields: [string, string][], proof: Frame[]): Promise<PayDetail>;
  /** A payment already made outside the panel (accounts, admin). `fields`: lib/manualPayment; clientId is stored once. */
  addManual(fields: [string, string][], proof: Frame[]): Promise<PayDetail>;
  /** null removes the order. */
  linkOrder(id: string, orderId: string | null): Promise<PayDetail>;
  setLinks(id: string, body: { project?: string; task?: string; reference?: string }): Promise<PayDetail>;
  /** The amount and approval stay; the server swaps in the partner's saved pay details. `rev`: refused if it changed since. */
  moveToCourier(r: Pick<PayDetail, 'id' | 'rev'>, courierPartnerId: string): Promise<PayDetail>;
  /** Admin only: one page of everything waiting for the admin to pay. Read-only. */
  toPay(type: string, cursor: string | null): Promise<ToPayPage>;
}

/** Text fields first, then the files under the server's own field names. */
export async function formOf(fields: [string, string][], files: Record<string, Frame[]>, isWeb: boolean): Promise<FormData> {
  const form = new FormData();
  for (const [k, v] of fields) form.append(k, v);
  for (const [field, list] of Object.entries(files)) for (let i = 0; i < list.length; i++) await withPhoto(form, list[i], isWeb, field, i + 1);
  return form;
}

export function createPayDeskApi({ http, isWeb }: { http: Http; isWeb: boolean }): PayDeskApi {
  return {
    get: async (id) => (await http.get<{ request: PayDetail }>(payPaths.one(id))).request,
    act: async (r, action, note = '', acceptBelowMargin = false) =>
      (await http.post<{ request: PayDetail }>(payPaths.act(r.id, action), actBody(r, action, note, acceptBelowMargin))).request,
    async pay(r, input) {
      const form = new FormData();
      for (const [k, v] of payFields(r, input)) form.append(k, v);
      for (let i = 0; i < input.proof.length; i++) await withPhoto(form, input.proof[i], isWeb, 'proof', i + 1);
      return (await http.upload<{ request: PayDetail }>(payPaths.act(r.id, 'pay'), form)).request;
    },
    async readSlip(file, excludeId, expectedAmount) {
      const form = new FormData();
      if (expectedAmount && expectedAmount > 0) form.append('expectedAmount', String(expectedAmount));
      if (excludeId) form.append('excludeId', excludeId);
      await withPhoto(form, file, isWeb, 'slip', 1);
      return http.upload<SlipReadResult>('/slip-reader/read', form);
    },
    edit: async (id, fields, { bills, qr }) =>
      (await http.upload<{ request: PayDetail }>(payPaths.one(id), await formOf(fields, { bill: bills, qr }, isWeb), 'PUT')).request,
    editPaid: async (id, fields, proof) =>
      (await http.upload<{ request: PayDetail }>(`${payPaths.one(id)}/payment`, await formOf(fields, { proof }, isWeb), 'PUT')).request,
    addManual: async (fields, proof) => (await http.upload<{ request: PayDetail }>(`${PR}/manual`, await formOf(fields, { proof }, isWeb))).request,
    linkOrder: async (id, orderId) => (await http.post<{ request: PayDetail }>(`${payPaths.one(id)}/order`, { orderId })).request,
    setLinks: async (id, body) => (await http.post<{ request: PayDetail }>(`${payPaths.one(id)}/links`, body)).request,
    moveToCourier: async (r, courierPartnerId) => (await http.post<{ request: PayDetail }>(`${PR}/${encodeURIComponent(r.id)}/courier-partner`, { courierPartnerId, rev: r.rev })).request,
    toPay: (type, cursor) => http.get<ToPayPage>(toPayPath(type, cursor)),
  };
}
