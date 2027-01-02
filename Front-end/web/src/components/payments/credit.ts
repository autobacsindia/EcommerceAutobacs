import apiClient from '@/lib/api-client';
import type { SlipRead } from './slipReader';
import { postForm } from './api';

/**
 * Supplier credit — what a supplier owes us (Back-end services/supplierLedgerService.js).
 * Every number here is worked out by the server; the screens only show it.
 *
 *   refund due (order cancelled after we paid)   + owes us more
 *   supplier paid back / credit used / written off − owes us less
 */
export type CreditKind = 'refund_due' | 'repaid' | 'credit_used' | 'credit_restored' | 'written_off' | 'correction_up' | 'correction_down'
  | 'credit_given' | 'adjustment_up' | 'adjustment_down';

/**
 * What procurement can add straight from the Suppliers tab. The type sets the
 * direction — the amount is always more than 0.
 */
export type CreditEntryType = 'credit_given' | 'repaid' | 'adjustment_up' | 'adjustment_down';
export const CREDIT_ENTRY_TYPES: { value: CreditEntryType; label: string; hint: string }[] = [
  { value: 'credit_given', label: 'Credit given to us', hint: 'e.g. a credit note — adds to what they owe us' },
  { value: 'repaid', label: 'Refund received', hint: 'the supplier sent money back — takes it down' },
  { value: 'adjustment_up', label: 'Adjustment (owes us more)', hint: 'the balance is too low — adds to it' },
  { value: 'adjustment_down', label: 'Adjustment (owes us less)', hint: 'the balance is too high — takes it down' },
];
/** Kinds whose date / currency / reference are edited while waiting (the others follow their payment). */
export const DATED_KINDS: CreditKind[] = ['repaid', 'credit_given', 'adjustment_up', 'adjustment_down'];
export type CreditStatus = 'pending' | 'approved' | 'declined' | 'cancelled';

export type RefundMethod = 'upi' | 'bank' | 'cash' | 'credit_note';
export const REFUND_METHODS: { value: RefundMethod; label: string }[] = [
  { value: 'upi', label: 'UPI' },
  { value: 'bank', label: 'Bank transfer' },
  { value: 'cash', label: 'Cash' },
  { value: 'credit_note', label: 'Credit note' },
];

export type CreditBalance = {
  currency: string;
  owed: number;
  owedText: string;
  /** Waiting for accounts, signed: + a refund claim, − a repayment. */
  pending: number;
  pendingText: string;
};

/** A product a credit is about — its name / SKU as they were when the credit was added. */
export type CreditProduct = { id: string; name: string; sku: string };
export type CreditLink = {
  paymentRequest: { id: string; number: string } | null;
  order: { id: string; number: string } | null;
  products?: CreditProduct[];
};
/** The product search on "Add credit entry". */
export type CreditProductMatch = { id: string; name: string; sku: string; image: string };
/** The server's limit on products per entry. */
export const MAX_CREDIT_PRODUCTS = 10;

export type CreditEntry = {
  id: string;
  /** Which of reference / date / amount were read from the slip vs typed (server-decided). */
  slipRead?: SlipRead;
  kind: CreditKind;
  kindLabel: string;
  status: CreditStatus;
  statusLabel: string;
  supplier: { id: string; name: string };
  currency: string;
  amount: number;
  signedAmount: number;
  amountText: string;
  order: { id: string; number: string } | null;
  paymentRequest: { id: string; number: string } | null;
  /** An entry added on the Suppliers tab: the supplier payment, order and products it is about (information only). */
  link?: CreditLink | null;
  date: string;
  reference: string;
  note: string;
  /** A refund recorded on the order: how it came back ('' otherwise), and its proof. */
  method?: RefundMethod | '';
  methodLabel?: string;
  files?: { id: string; name: string; contentType: string; bytes: number }[];
  createdByName: string;
  createdAt: string;
  decidedByName: string;
  decidedAt: string | null;
  decisionNote: string;
  history: { at: string; byName: string; action: string; note: string }[];
  /** Goes up with every edit; an approval or edit names the version it saw. */
  rev: number;
  /** A correction: the approved entry it corrects. */
  correctionOf: { id: string; kindLabel: string } | null;
  /** An approved entry after its approved corrections (null when never corrected). */
  correctedAmount: number | null;
  correctedAmountText: string;
  correctionPending: boolean;
  edits: CreditEdit[];
  can: { approve: boolean; decline: boolean; cancel: boolean; edit: boolean };
};

/** Who changed an entry, when, why, and what (old → new, as people read it). */
export type CreditEdit = {
  at: string;
  byName: string;
  reason: string;
  changes: { field: string; from: string; to: string }[];
};

export type CreditEditInput = {
  reason: string;
  rev: number;
  formKey: string;
  amount?: number;
  currency?: string;
  date?: string;
  reference?: string;
  note?: string;
};

export type SupplierCreditPage = {
  supplier: { id: string; name: string };
  /** First page only. */
  balances?: CreditBalance[];
  entries: CreditEntry[];
  nextAfter: string | null;
  can: { propose: boolean; writeOff: boolean };
};

export type OwingRow = CreditBalance & { supplier: { id: string; name: string } };

export type CreditUse = { id: string; number: string; amount: number; at: string };

/**
 * The payments that used a supplier's credit, newest first, from its history (newest
 * first): what each used less what was given back. One given back in full is left out.
 */
export function creditUses(entries: CreditEntry[], currency: string): CreditUse[] {
  const uses = new Map<string, CreditUse & { paise: number }>();
  for (const e of entries) {
    if (e.status !== 'approved' || e.currency !== currency || !e.paymentRequest) continue;
    if (e.kind !== 'credit_used' && e.kind !== 'credit_restored') continue;
    const { id, number } = e.paymentRequest;
    const u = uses.get(id) ?? { id, number, amount: 0, at: e.createdAt, paise: 0 };
    u.paise += Math.round(e.amount * 100) * (e.kind === 'credit_used' ? 1 : -1);
    uses.set(id, u);
  }
  return [...uses.values()].filter((u) => u.paise > 0).map(({ paise, ...u }) => ({ ...u, amount: paise / 100 }));
}

/** Under supplierKeys.all ('suppliers'), so a supplier change refreshes credit too. */
export const creditKeys = {
  all: ['suppliers', 'credit'] as const,
  supplier: (id: string) => [...creditKeys.all, 'supplier', id] as const,
  pending: () => [...creditKeys.all, 'pending'] as const,
  owing: () => [...creditKeys.all, 'owing'] as const,
  order: (id: string) => [...creditKeys.all, 'order', id] as const,
  product: (id: string) => [...creditKeys.all, 'product', id] as const,
  productSearch: (q: string) => [...creditKeys.all, 'product-search', q] as const,
};

const enc = encodeURIComponent;
export const getSupplierCredit = (id: string, after = '') =>
  apiClient.get<SupplierCreditPage>(`/suppliers/${enc(id)}/credit${after ? `?after=${enc(after)}` : ''}`);
export const getPendingCredit = (after = '') =>
  apiClient.get<{ entries: CreditEntry[]; nextAfter: string | null }>(`/suppliers/credit/pending${after ? `?after=${enc(after)}` : ''}`);
export type LinkedCreditPage = { entries: CreditEntry[]; nextAfter: string | null };
/** Every supplier credit about one order (its payments' claims and refunds, and entries naming it). */
export const getOrderCredit = (orderId: string, after = '') =>
  apiClient.get<LinkedCreditPage>(`/suppliers/credit/by-order/${enc(orderId)}${after ? `?after=${enc(after)}` : ''}`);
/** Every supplier credit naming one product. */
export const getProductCredit = (productId: string, after = '') =>
  apiClient.get<LinkedCreditPage>(`/suppliers/credit/by-product/${enc(productId)}${after ? `?after=${enc(after)}` : ''}`);
export const searchCreditProducts = (q: string) =>
  apiClient.get<{ products: CreditProductMatch[] }>(`/suppliers/credit/products?q=${enc(q)}`);
export const getOwing = () => apiClient.get<{ suppliers: OwingRow[]; capped: boolean }>('/suppliers/credit/owing');

export const claimRefund = (body: { paymentRequestId: string; amount?: number; note?: string }) =>
  apiClient.post<{ entry: CreditEntry }>('/suppliers/credit/claims', body);
/** "Supplier refunded" on the order: money back on one paid payment, with proof. Waits for accounts. */
export const recordOrderRefund = (fields: {
  paymentRequestId: string; amount: number; date: string; method: RefundMethod; reference: string; note: string; formKey: string;
  /** The slip reader's token ('' when nothing was read). */
  slipRead?: string;
}, proof: File[] = []) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'slipRead' && !v) continue;
    form.append(k, String(v));
  }
  for (const f of proof) form.append('proof', f);
  return postForm<{ entry: CreditEntry }>('/suppliers/credit/order-refunds', form);
};
/** Supplier credit added on the Suppliers tab, with optional proof. Waits for accounts. */
export const addCreditEntry = (supplierId: string, fields: {
  type: CreditEntryType; currency: string; amount: number; date: string; reason: string;
  reference: string; paymentNumber: string; formKey: string;
  /** The order and products it is about (optional) — ids, picked from a search. */
  orderId?: string; productIds?: string[];
}, proof: File[] = []) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'productIds') { if ((v as string[]).length) form.append(k, JSON.stringify(v)); continue; }
    if (k === 'orderId' && !v) continue;
    if (v !== undefined) form.append(k, String(v));
  }
  for (const f of proof) form.append('proof', f);
  return postForm<{ entry: CreditEntry }>(`/suppliers/${enc(supplierId)}/credit/entries`, form);
};
/** A refund's proof, streamed through the API (never a public link). */
export const creditFileHref = (entryId: string, fileId: string) => `/api/v1/suppliers/credit/${enc(entryId)}/files/${enc(fileId)}`;
export const writeOff = (supplierId: string, body: { currency: string; amount: number; note: string; formKey: string }) =>
  apiClient.post<{ entry: CreditEntry }>(`/suppliers/${enc(supplierId)}/credit/write-offs`, body);
export const decideCredit = (entryId: string, action: 'approve' | 'decline' | 'cancel', note = '', rev?: number) =>
  apiClient.post<{ entry: CreditEntry }>(`/suppliers/credit/${enc(entryId)}/${action}`, { note, ...(rev === undefined ? {} : { rev }) });
/** Pending: changed in place. Approved: a new amount raises a correction (waits for accounts). */
export const editCredit = (entryId: string, body: CreditEditInput) =>
  apiClient.post<{ entry: CreditEntry; correction?: CreditEntry }>(`/suppliers/credit/${enc(entryId)}/edit`, body);

export const creditReportHref = (from: string, to: string) =>
  `/api/v1/suppliers/credit/report.csv?from=${enc(from)}&to=${enc(to)}`;

/** One id per form opening: a double-clicked or retried submit saves once (the server keys on it). */
export const newFormKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

/** Today in India, 'YYYY-MM-DD'. */
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
