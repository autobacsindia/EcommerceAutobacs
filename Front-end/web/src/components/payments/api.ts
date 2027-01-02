import type { ImportSummary } from './imports';
/**
 * Payment requests (Back-end routes/paymentRequests.js): supplier payments and
 * team expenses, approved by admin and paid by accounts.
 */
import apiClient from '@/lib/api-client';
import type { SlipRead } from './slipReader';
import type { CustomOptions, CustomPayment } from './customPayment';
import { tokenManager } from '@/lib/http/tokenManager';

export type PaymentMargin = {
  sale: number; cost: number; pct: number | null; minPct: number; below: boolean; reason: string;
  acceptedByName: string; acceptedAt: string | null;
  /** Has the customer's money arrived? Absent when the answer did not check (just after an action). */
  customerPaid?: boolean;
};
export type PaymentStatus = 'submitted' | 'approved' | 'on_hold' | 'paid' | 'declined' | 'cancelled'
  /** A courier payment saved without its partner or amount: in no list or total until filled in. */
  | 'incomplete';

/** Why a payment is on hold, and who held it and when (null unless it is on hold now). */
export type PaymentHold = { note: string; byName: string; role: string; at: string | null };

/** One edit made before approval: why, who, when, and what changed (old → new). */
export type PaymentEdit = {
  at: string; byName: string; role: string; reason: string;
  /** The status it was edited from: 'on_hold' / 'declined' means it was sent back to accounts. */
  fromStatus: string;
  changes: { field: string; from: string; to: string }[];
};

/** The supplier sends the goods before we pay; the payment stays owed (server: supplierPayLaterService). */
export type SupplierPayLater = {
  at: string; byName: string; note: string;
  /** 'YYYY-MM-DD' or ''. */
  payBy: string;
  /** The goods have left and the supplier is still owed (null: not looked up). */
  shipped: boolean | null;
};

export type PaymentRequest = {
  id: string;
  /** An overseas purchase's import tracker badge (null / absent: not an import, or not shown to this viewer). */
  importShipment?: ImportSummary | null;
  number: string;
  kind: 'supplier' | 'expense';
  status: PaymentStatus;
  statusLabel: string;
  team: string;
  teamLabel: string;
  requestedBy: string;
  /** Rupees — what is paid and totalled. 0 while `rupeesPending`. */
  amount: number;
  /**
   * A foreign bill (any team, and supplier payments): its currency and amount. `fxRate` is the
   * rate the rupees came to — typed on older requests, worked out from the bank
   * debit on newer ones once paid. 'INR' / null otherwise.
   */
  currency?: string;
  foreignAmount?: number | null;
  fxRate?: number | null;
  /** A foreign bill not yet paid: no rupee figure exists until the admin records the bank debit. */
  rupeesPending?: boolean;
  /** Paid from a foreign-currency account (e.g. HR's Thai bank account): what was sent, from where. No rupees (`amount` 0). */
  paidFrom?: { currency: string; amount: number; label: string } | null;
  category: string;
  /** The readable name, for old values (fuel, purchase…) too. */
  categoryLabel?: string;
  description: string;
  payee: {
    /** '' on an expense raised without pay details (accounts fills them in). */
    name: string; method: 'upi' | 'bank' | 'card' | ''; upiId?: string; accountName?: string;
    accountNumber?: string; ifsc?: string; swift?: string; bankName?: string; phone?: string;
    /** Card (expenses only): which company card — never its number (last 4 only). */
    cardType?: string; cardNetwork?: string; cardLast4?: string; cardName?: string; cardLabel?: string;
  };
  order: { id: string; number: string } | null;
  /** The project it is for, as it was when linked ("PRJ-0007 Diwali launch"). */
  project?: { id: string; code: string; name: string } | null;
  /** The staff task it is for, as it was when linked ("T-42 Pick up Hilux bumper"). */
  task?: { id: string; code: string; title: string } | null;
  /** A Reimbursement: its kind, the day spent, and for Fuel the km and the rate it was claimed at (amount = km × rate, server-worked). */
  reimbursement?: ReimbursementClaim | null;
  /** A Custom payment (accounts): its rows and every figure, as the SERVER worked them out (amount = total). */
  custom?: CustomPayment | null;
  /** Any other ID it belongs to (a supplier invoice number, a courier AWB), or ''. */
  reference?: string;
  itemNames: string[];
  customer: { name: string; phone: string; alternatePhone?: string; city: string } | null;
  closedBy: string;
  /** Raised from the supplier directory. */
  supplier?: { id: string } | null;
  /** A courier payment: the courier partner it is owed to (components/payments/couriers.ts). */
  courierPartner?: { id: string } | null;
  /** A courier payment the team had already paid when recording it: '' / null where not known. Approving closes it as paid. */
  paidAlready?: { method: string; on: string | null; reference: string } | null;
  /** On one with details missing: which ones ("Amount"). */
  missing?: string[];
  /** The supplier's bank details changed shortly before this was raised. */
  bankNotice?: { at: string; byName: string } | null;
  files: { id: string; kind: 'bill' | 'qr' | 'proof'; name: string; contentType: string; bytes: number }[];
  /** paidAt = when it was recorded; transactionAt = when the money moved (older records: absent). */
  payment: {
    method: string; reference: string; paidAt: string; transactionAt?: string | null; paidByName: string;
    /** Which fields were read from the slip vs typed (server-decided). */
    slipRead?: SlipRead;
    /** How the admin's screenshot amount was checked when paying (server-decided). */
    proofCheck?: { status: 'matched' | 'manual'; expectedAmount: number | null; amountRead: number | null; referenceRead: string; reason: string } | null;
  } | null;
  /** Added by hand on the Paid list (paid outside the panel): who added it, when, and its extra details. */
  manual?: {
    addedByName: string; addedAt: string; paidFrom: string; paidBy: string;
    relatedPayment: { id: string; number: string } | null;
  } | null;
  decisionNote: string;
  hold?: PaymentHold | null;
  payLater?: SupplierPayLater | null;
  history: { at: string; byName: string; role: string; action: string; note: string }[];
  /**
   * Our margin on a supplier payment for an order, worked out by the server: the customer's
   * price for the items (GST included, after coupon) vs every supplier payment on them.
   * `below`: under the admin's minimum — procurement gave `reason`, accounts must accept it.
   */
  margin?: PaymentMargin | null;
  /** Another team's payment, shown to the Procurement head: look only, nothing in `can` is on. */
  viewOnly?: boolean;
  /** Who approved it and when — on the Procurement head's "All payments" rows only. */
  approval?: { byName: string; at: string | null } | null;
  /** Bumped by every edit; sent back with Approve so an edit in between is not approved unseen. */
  rev?: number;
  /** Set once it was edited after being submitted: the "Edited" tag. */
  editedAt?: string | null;
  /** Each edit's reason and old → new values (on the single request only, not in lists). */
  edits?: PaymentEdit[];
  createdAt: string;
  /** Why whoever marked a subscription paid sees no Approve on it (null otherwise). */
  ownRequestNote?: string | null;
  can: {
    approve: boolean; decline: boolean; pay: boolean; hold: boolean; release?: boolean; cancel: boolean; edit?: boolean; editPayment?: boolean;
    /** An expense: may link it to an order, change or remove the link (any status — no money changes). */
    linkOrder?: boolean;
    /** An unpaid procurement / operations expense: may be put under a saved courier partner. */
    moveToCourier?: boolean;
    /** A courier payment with details missing, or recorded as already paid: edited with its own form. */
    editCourierExpense?: boolean;
    /** May set, change or remove its project and other ID (any kind, any status — no money changes). */
    linkProject?: boolean;
    /** May add / change / remove supplier credit on it (a waiting supplier payment). */
    credit?: boolean;
  };
  /** Supplier credit pays all of it: nothing to transfer — approving closes it as paid. */
  paidByCredit?: boolean;
  /** One part of a supplier deal: its currency is the deal's and cannot change. */
  dealId?: string | null;
  /** The supplier bill this pays (all or part of), from "We owe suppliers". */
  supplierBillId?: string | null;
  /** Advance / Part payment / Balance / Full payment — '' for a one-off payment. */
  part?: '' | 'advance' | 'part' | 'balance' | 'full';
  partLabel?: string;
  /**
   * Where this payment sits in its made-to-order deal, worked out by the server
   * (supplierDealService.partSummary) — on every list, the detail and the PDF:
   * "Advance (payment 1 of 2) ₹10,000 of ₹29,000 agreed · balance after ₹19,000".
   */
  deal?: DealSummary | null;
  /** Its order (or every item it pays for) was cancelled: it can only be declined. */
  orderCancelled?: boolean;
  /** Supplier credit used on it: the bill = what is transferred + this. */
  credit?: { amount: number; entryId?: string } | null;
  /** The bill before credit (null when no credit was used). */
  bill?: number | null;
  /** Paid, and the customer cancelled the items since: the refund the supplier owes. */
  supplierRefund?: SupplierRefund | null;
  /** For whoever pays: a fingerprint of the amount and payee shown, sent back with "Pay". */
  payVersion?: string;
  /** The requester may edit until then (null for admins, or once it can no longer be edited). */
  editableUntil?: string | null;
};

export type OrderPayment = {
  id: string; number: string; status: PaymentStatus; statusLabel: string;
  /** An overseas purchase's import tracker badge (null / absent: not an import). */
  importShipment?: ImportSummary | null;
  /** Why it was declined or put on hold ('' otherwise). */
  decisionNote?: string;
  hold?: PaymentHold | null;
  payLater?: SupplierPayLater | null;
  /** What this viewer may do about it now; `payLaterNeedsApproval`: only accounts' approval is missing. */
  canPayLater?: boolean;
  canUndoPayLater?: boolean;
  payLaterNeedsApproval?: boolean;
  /** Rupees (0 while `rupeesPending`). A foreign bill's own amount is `foreignAmount` in `currency`. */
  amount: number;
  currency?: string;
  foreignAmount?: number | null;
  rupeesPending?: boolean;
  /** The viewer may still edit it (the requester or their team head while it waits for accounts; the admin until paid). */
  canEdit?: boolean;
  /**
   * The payment screenshots the admin attached when paying — ids only, opened through
   * `fileHref`. Empty when there are none, or when this viewer may not open them
   * (the server decides, with the same check as the file itself).
   */
  proofs?: { id: string; contentType: string }[];
  itemIds: string[]; itemNames: string[]; payee: string; paidAt: string | null; createdAt: string;
  /** The supplier part it pays for on an item bought from several suppliers (null: the item's first part). */
  partId?: string | null;
  partWhat?: string;
  /** 'supplier' (for items) or 'expense' (linked to the order from its page). */
  kind?: 'supplier' | 'expense';
  categoryLabel?: string;
  team?: string;
  requestedByName?: string;
  /** One part of a supplier deal: Advance / Part payment / Balance. */
  dealId?: string | null;
  part?: '' | 'advance' | 'part' | 'balance' | 'full';
  partLabel?: string;
  credit?: { amount: number } | null;
  supplierRefund?: SupplierRefund | null;
};

/**
 * The claim on a paid supplier payment, and what has come back against it
 * ("Supplier refunded" on the order). Every number is the server's.
 */
export type SupplierRefundClaim = {
  id: string; status: 'pending' | 'approved'; amount: number; currency: string;
  /** Approved refunds / refunds waiting for accounts / still to come back. */
  refunded?: number; refundPending?: number; left?: number;
  /** Every refund recorded on it (declined ones too — with why). */
  refunds?: import('./credit').CreditEntry[];
  /** Procurement (or the admin), while something is still to come back. */
  canRecordRefund?: boolean;
};

/** A paid supplier payment whose items were cancelled: the refund claim on it (Back-end supplierLedgerService). */
export type SupplierRefund = {
  claim: SupplierRefundClaim | null;
  canClaim: boolean;
  /** Paid to a saved supplier — a refund can only be claimed from one. */
  savedSupplier: boolean;
  /** Why the supplier owes it back: the customer cancelled, or procurement changed the supplier. Absent from an older server. */
  why?: 'cancelled' | 'supplier_changed' | 'product_changed' | 'out_of_stock';
};

/**
 * A made-to-order item paid to its supplier in parts. Every number is worked out
 * by the server from the deal's payments (balance due = agreed − paid); the page
 * only shows them.
 */
export type SupplierDeal = {
  id: string;
  status: 'open' | 'cancelled';
  itemIds: string[];
  itemNames: string[];
  supplierName: string;
  /** Every amount on the deal is in this currency (INR, THB…); `rupeesPaid` is what the bank debited. */
  currency: string;
  rupeesPaid: number;
  agreedTotal: number;
  paid: number;
  /** Raised or approved, not yet paid. */
  waiting: number;
  balanceDue: number;
  /** The most the next payment may be. */
  leftToAsk: number;
  fullyPaid: boolean;
  /** When the first payment (the advance) was paid — the supplier starts then. null until paid. */
  advancePaidAt: string | null;
  /** 'YYYY-MM-DD' or '': the day the advance was paid (set by the server, not typed). */
  startDate: string;
  completionDate: string;
  createdByName: string;
  createdAt: string;
  payments: {
    id: string; number: string; part: string; partLabel: string;
    /** What is left of the agreed total after this payment (null when declined / cancelled). */
    balanceAfter?: number | null;
    /** In the deal's currency. `rupees`: the bank debit (null for a foreign part not yet paid). */
    amount: number; rupees: number | null;
    status: PaymentStatus; statusLabel: string; createdAt: string; approvedAt: string | null; paidAt: string | null;
  }[];
  history: { at: string; byName: string; action: string; note: string }[];
  can: { raise: boolean; edit: boolean; remove: boolean };
};

export type OrderPayments = {
  requests: OrderPayment[]; deals: SupplierDeal[];
  /** Supplier bills ("We owe suppliers") linked to this order — only for procurement, accounts and admin. */
  bills?: import('./supplierBillsApi').SupplierBill[];
};

/**
 * What a team may claim an expense for, and in which currencies. The server's
 * own list (Back-end config/expenseCategories.js), fetched — never copied here —
 * so the form cannot offer what the server would refuse.
 */
export type ExpenseOptions = {
  team: string;
  categories: { value: string; label: string; noteRequired: boolean }[];
  currencies: { code: string; label: string }[];
  baseCurrency: string;
  /** The Reimbursement form: sub-types, today's per-km fuel rate, the limits, and this person's last UPI/bank. */
  reimbursement?: ReimbursementOptions;
  /** The Custom payment form — accounts only: modes, limits, and this person's past category names. */
  custom?: CustomOptions;
};

export const REIMBURSEMENT = 'reimbursement';
export type ReimbursementType = 'fuel' | 'food' | 'transport' | 'other';
export type ReimbursementClaim = {
  type: ReimbursementType; on: string; km: number | null; ratePerKm: number | null; from: string; to: string;
};
export type ReimbursementOptions = {
  types: { value: ReimbursementType; label: string }[];
  fuelRatePerKm: number;
  maxKm: number;
  billRequiredAbove: number;
  maxAgeDays: number;
  lastPayee: PaymentRequest['payee'] | null;
};

/**
 * What a fuel claim comes to, for the PREVIEW only — the server works out the
 * real amount itself and ignores anything the browser sends. In paise, as the
 * server does, so the preview never disagrees by a paisa.
 */
export const fuelPreview = (km: number, ratePerKm: number) =>
  (Number.isFinite(km) && km > 0 ? Math.round(km * Math.round(ratePerKm * 100)) / 100 : 0);

/** "42 km × ₹15" */
export const kmText = (km: number | null | undefined) => Number(km || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export type ReimbursementSettings = { fuelRatePerKm: number; updatedAt: string | null; updatedByName: string };
export const getReimbursementSettings = () =>
  apiClient.get<{ settings: ReimbursementSettings }>('/payment-requests/reimbursements/settings');
export const setFuelRate = (fuelRatePerKm: number) =>
  apiClient.put<{ settings: ReimbursementSettings }>('/payment-requests/reimbursements/settings', { fuelRatePerKm });

export type ReimbursementReport = {
  month: string;
  total: { count: number; amount: number; paid: number; waiting: number; km: number };
  people: {
    id: string; name: string; team: string; teamLabel: string; count: number; amount: number; paid: number; waiting: number; km: number;
    byType: Record<ReimbursementType, number>;
  }[];
  tasks: { id: string; code: string; title: string; count: number; amount: number; paid: number; waiting: number; km: number }[];
  capped: boolean;
};
export const getReimbursementReport = (month: string) =>
  apiClient.get<{ report: ReimbursementReport }>(`/payment-requests/reimbursements/report?month=${encodeURIComponent(month)}`);

export const getExpenseOptions = (team?: string) =>
  apiClient.get<{ options: ExpenseOptions }>(`/payment-requests/expense-options${team ? `?team=${encodeURIComponent(team)}` : ''}`);

/** "Import purchase", or the stored value for anything the server did not name. */
export const categoryName = (r: Pick<PaymentRequest, 'category' | 'categoryLabel'>) => r.categoryLabel || r.category;

/** "THB 22,950" — a foreign bill as billed; '' for rupees. */
export const billAmount = (r: Pick<PaymentRequest, 'currency' | 'foreignAmount'>) =>
  (r.currency && r.currency !== 'INR' && r.foreignAmount != null
    ? `${r.currency} ${Number(r.foreignAmount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
    : '');

/** "THB 10,000 @ ₹2.45" once its rupees are known, "THB 22,950" before; '' for rupees (and every older request). */
export const foreignBill = (r: Pick<PaymentRequest, 'currency' | 'foreignAmount' | 'fxRate'>) => {
  const bill = billAmount(r);
  if (!bill || !r.fxRate) return bill;
  return `${bill} @ ₹${Number(r.fxRate).toLocaleString('en-IN', { maximumFractionDigits: 4 })}`;
};

/** The headline money: "₹24,500", or "THB 22,950" while a foreign bill's rupees are not known yet or when it was paid from a foreign account. */
export const amountText = (r: Pick<PaymentRequest, 'amount' | 'currency' | 'foreignAmount' | 'rupeesPending' | 'paidFrom'>) =>
  (r.rupeesPending || r.paidFrom ? billAmount(r) : rupees(r.amount));

/** "HR's Thailand account", or "a THB account" when no name was given. */
export const accountName = (p: { currency: string; label: string }) => p.label || `a ${p.currency} account`;

/** "THB 22,950 · USD 40" — foreign amounts kept apart from rupees, never added to them. */
export const foreignTotals = (list?: { currency: string; amount: number }[] | null) =>
  (list || []).map((x) => money(x.amount, x.currency)).join(' · ');

/** "IFSC HDFC0001234" / "SWIFT KASITHBK" — whichever the bank has; '' for neither. */
export const bankCode = (p: { ifsc?: string; swift?: string }) =>
  (p.swift ? `SWIFT ${p.swift}` : p.ifsc ? `IFSC ${p.ifsc}` : '');

export const STATUS_TONE: Record<PaymentStatus, string> = {
  submitted: 'bg-amber-100 text-amber-800',
  approved: 'bg-sky-100 text-sky-800',
  on_hold: 'bg-orange-100 text-orange-800',
  paid: 'bg-green-100 text-green-800',
  declined: 'bg-red-100 text-red-800',
  cancelled: 'bg-gray-200 text-gray-700',
  incomplete: 'bg-yellow-100 text-yellow-900',
};

export const paymentKeys = {
  all: ['payment-requests'] as const,
  list: (filters: Record<string, string>) => [...paymentKeys.all, 'list', filters] as const,
  one: (id: string) => [...paymentKeys.all, 'one', id] as const,
  forOrder: (orderId: string) => [...paymentKeys.all, 'order', orderId] as const,
  options: (team: string) => [...paymentKeys.all, 'options', team] as const,
  filterOptions: (scope = '') => [...paymentKeys.all, 'filter-options', scope] as const,
  orderLookup: (q: string) => [...paymentKeys.all, 'order-lookup', q] as const,
  reimbursementSettings: () => [...paymentKeys.all, 'reimbursement-settings'] as const,
  reimbursementReport: (month: string) => [...paymentKeys.all, 'reimbursement-report', month] as const,
};

export const slipHref = (id: string) => `/api/v1/payment-requests/${encodeURIComponent(id)}/slip`;
export const fileHref = (id: string, fileId: string) => `/api/v1/payment-requests/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`;

export const errorMessage = (e: unknown, fallback: string) =>
  (e as { rawData?: { message?: string; errors?: { msg?: string }[] } })?.rawData?.message
  || (e as { rawData?: { errors?: { msg?: string }[] } })?.rawData?.errors?.[0]?.msg
  || fallback;

/** A date for a <input type="datetime-local"> (the browser's local time, minutes). */
export const toLocalInput = (d: Date | string = new Date()) => {
  const x = new Date(d);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};
/** Back to an exact instant for the server (the input has no timezone; the browser's is used). */
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : '');

export const rupees = (n: number) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** An amount in its currency: "₹29,000" or "THB 29,400". */
export const money = (n: number, currency = 'INR') => (!currency || currency === 'INR'
  ? rupees(n)
  : `${currency} ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`);

/** What a payment on an order reads as: "₹1,250", "THB 10,000 (₹24,300 debited)" or "THB 10,000". */
export const paymentMoney = (r: { amount: number; currency?: string; foreignAmount?: number | null }) => (r.currency && r.currency !== 'INR' && r.foreignAmount != null
  ? `${money(r.foreignAmount, r.currency)}${r.amount > 0 ? ` (${rupees(r.amount)} debited)` : ''}`
  : rupees(r.amount));

/** An order to link an expense to — only what identifies it on screen. */
export type OrderMatch = { id: string; number: string; customer: string; total: number | null; createdAt: string };
export const lookupOrders = (q: string) =>
  apiClient.get<{ orders: OrderMatch[] }>(`/payment-requests/order-lookup?q=${encodeURIComponent(q)}`);
/** Link an expense to an order, change it, or remove it (null). */
/** Put an ordinary expense under a saved courier partner; the server copies that partner's saved pay details. */
export const moveToCourier = (id: string, courierPartnerId: string, rev?: number) =>
  apiClient.post<{ request: PaymentRequest }>(`/payment-requests/${encodeURIComponent(id)}/courier-partner`, { courierPartnerId, rev });
export const linkOrder = (id: string, orderId: string | null) =>
  apiClient.post<{ request: PaymentRequest }>(`/payment-requests/${encodeURIComponent(id)}/order`, { orderId });

/** Set, change or clear a request's project ("PRJ-0007" / '') and other ID (text / ''). Only the keys sent change. */
export const setLinks = (id: string, links: { project?: string; reference?: string; task?: string }) =>
  apiClient.post<{ request: PaymentRequest }>(`/payment-requests/${encodeURIComponent(id)}/links`, links);

/** Multipart POST (the JSON client can't send files), with the same CSRF header it uses. */
export async function postForm<T>(endpoint: string, form: FormData, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  await tokenManager.ensureCsrfToken();
  const headers = tokenManager.getHeaders() as Record<string, string>;
  delete headers['Content-Type']; // the browser sets the multipart boundary
  const res = await fetch(`/api/v1${endpoint}`, { method, body: form, headers, credentials: 'include' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body?.message || 'That did not work'), { rawData: body });
  return body as T;
}

/**
 * How many match the filters and what they add up to (first page only; `total` is null when capped).
 * `pending`: foreign bills counted but not in the total — their rupees come when paid.
 */
export type ListSummary = {
  count: number; total: number | null; capped: boolean; pending?: number | null;
  /** The foreign amounts left out of `total`, per currency (bills awaiting rupees, and ones paid from a foreign account). */
  foreign?: { currency: string; amount: number }[] | null;
};
export type RequestPage = { requests: PaymentRequest[]; nextCursor: string | null; sort?: string; summary?: ListSummary };
export const listRequests = (filters: Record<string, string>, cursor?: string) => {
  const q = new URLSearchParams({ ...filters, ...(cursor ? { cursor } : {}) });
  return apiClient.get<RequestPage>(`/payment-requests?${q}`);
};
/** For the "Raised by" filter (admin / accounts). */
/** The list's filter choices: "What for" (the viewer's team's, or every team's) and, for admin / accounts, "Raised by". */
export type PaymentPerson = { id: string; name: string; team: string };
export type ListFilterOptions = { categories: { value: string; label: string }[]; people: PaymentPerson[] };
export const getListFilterOptions = (scope = '') =>
  apiClient.get<ListFilterOptions>(`/payment-requests/filter-options${scope ? `?scope=${encodeURIComponent(scope)}` : ''}`);
export const getRequest = (id: string) => apiClient.get<{ request: PaymentRequest }>(`/payment-requests/${id}`);
/** `rev`: with Approve, the version on screen — the server refuses if it was edited since. */
/**
 * What "Use supplier credit" would do to a bill — the same rule the server applies
 * (credit used = min(balance, bill)), in paise so ₹0.10 + ₹0.20 adds up. A preview
 * only; null until a bill amount is typed.
 * e.g. bill ₹1,00,000, credit ₹2,00,000 → used ₹1,00,000, pay ₹0, ₹1,00,000 left.
 */
export function creditPreview(owed: number, bill: number) {
  if (!(bill > 0) || !(owed > 0)) return null;
  const owedP = Math.round(owed * 100);
  const billP = Math.round(bill * 100);
  const usedP = Math.min(owedP, billP);
  return { bill: billP / 100, used: usedP / 100, toPay: (billP - usedP) / 100, left: (owedP - usedP) / 100 };
}

/**
 * Supplier credit on a waiting supplier payment: `useCredit` takes as much as there is
 * (up to the whole bill), `creditToUse: 0` removes it. The server works out the figures.
 */
export const setRequestCredit = (id: string, body: { useCredit?: boolean; creditToUse?: number; rev?: number }) =>
  apiClient.post<{ request: PaymentRequest }>(`/payment-requests/${id}/credit`, body);

/** How a payment was paid, in words ('credit' = supplier credit paid it all, nothing transferred). */
const PAID_HOW: Record<string, string> = { credit: 'Supplier credit — nothing transferred', cash: 'Cash', cheque: 'Cheque' };
export const paidHow = (method?: string) => (method ? PAID_HOW[method] ?? method.toUpperCase() : 'Method not given');

export const actOn = (id: string, action: 'approve' | 'decline' | 'hold' | 'release' | 'cancel', note = '', rev?: number, acceptBelowMargin = false, notOwed = false) =>
  apiClient.post<{ request: PaymentRequest }>(`/payment-requests/${id}/${action}`, {
    note,
    ...(action === 'approve' && rev != null ? { rev } : {}),
    // Below the minimum margin: approving says "I accept the lower margin" (the server refuses without it).
    ...(action === 'approve' && acceptBelowMargin ? { acceptBelowMargin: true } : {}),
    // Its supplier shipped before being paid: declining says "nothing is owed" (the server refuses without it).
    ...(action === 'decline' && notOwed ? { notOwed: true } : {}),
  });

/** 'YYYY-MM-DD' → "8 Nov 2026" (a calendar day: no time zone shift). */
export const dayText = (d: string) => (d
  ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : 'Not set');

/** One payment's place in its deal. Amounts are in `currency`; `thisRupees` / `rupeesPaid` are bank debits. */
export type DealSummary = {
  dealId: string; dealStatus: string; supplierName: string; itemNames: string[]; currency: string;
  agreedTotal: number; partLabel: string; installment: number | null; installments: number;
  thisAmount: number; thisRupees: number | null;
  paidBefore: number; waitingBefore: number; balanceAfter: number;
  paidSoFar: number; waiting: number; balanceDue: number; rupeesPaid: number;
  startDate: string; completionDate: string;
};
