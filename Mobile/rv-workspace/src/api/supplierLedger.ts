/**
 * Supplier credit, entry by entry: what a supplier owes us and why (RV web components/payments/credit.ts).
 *   GET  /suppliers/:id/credit?after= · /suppliers/credit/pending · /suppliers/credit/products?q=
 *   POST /suppliers/:id/credit/entries (multipart, formKey, proof)   credit, refund received or adjustment; waits for accounts
 *   POST /suppliers/:id/credit/write-offs { currency, amount, note, formKey }   admin only, at once
 *   POST /suppliers/credit/:entryId/approve|decline|cancel { note, rev } · /edit { reason, rev, formKey, … }
 *   POST /suppliers/credit/claims { paymentRequestId, amount, note }            "Supplier must refund"
 *   POST /suppliers/credit/order-refunds (multipart, formKey, proof)            "Supplier refunded"; waits for accounts
 * Every balance is the server's, and it never lets one go below zero. The CSV report is on RV web.
 */
import { cleanMoneyText, isMoney } from '../lib/payEdit';
import type { SlipState } from '../lib/payProof';
import type { Http } from './http';
import { formOf } from './payDesk';
import { withQuery } from './query';
import type { Frame } from './types';

export type EntryKind = 'refund_due' | 'repaid' | 'credit_used' | 'credit_restored' | 'written_off' | 'correction_up' | 'correction_down' | 'credit_given' | 'adjustment_up' | 'adjustment_down';
type Ref = { id: string; number: string };
export type CreditProduct = { id: string; name: string; sku: string };
export type LedgerEntry = {
  id: string; kind: EntryKind; kindLabel: string; status: 'pending' | 'approved' | 'declined' | 'cancelled'; statusLabel: string; supplier: { id: string; name: string };
  currency: string; amount: number; signedAmount: number; amountText: string; order: Ref | null; paymentRequest: Ref | null;
  link?: { paymentRequest: Ref | null; order: Ref | null; products?: CreditProduct[] } | null;
  date: string; reference: string; note: string; methodLabel?: string; files?: { id: string; name: string; contentType: string }[];
  createdByName: string; createdAt: string; decidedByName: string; decisionNote: string; rev: number;
  correctionOf: { id: string; kindLabel: string } | null; correctedAmount: number | null; correctedAmountText: string; correctionPending: boolean;
  edits: { at: string; byName: string; reason: string; changes: { field: string; from: string; to: string }[] }[];
  can: { approve: boolean; decline: boolean; cancel: boolean; edit: boolean };
};
export type LedgerBalance = { currency: string; owed: number; owedText: string; pending: number; pendingText: string };
/** `balances` comes with the first page only. */
export type LedgerPage = { supplier: { id: string; name: string }; balances?: LedgerBalance[]; entries: LedgerEntry[]; nextAfter: string | null; can: { propose: boolean; writeOff: boolean } };
export type SupplierRefundClaim = {
  id: string; status: 'pending' | 'approved'; amount: number; currency: string; refundPending?: number; left?: number; refunds?: LedgerEntry[]; canRecordRefund?: boolean;
};
export type SupplierRefund = { claim: SupplierRefundClaim | null; canClaim: boolean; savedSupplier: boolean; why?: string };

export const ENTRY_TYPES = [
  { value: 'credit_given', label: 'Credit given to us', hint: 'For example a credit note. Adds to what they owe us.' },
  { value: 'repaid', label: 'Refund received', hint: 'The supplier sent money back. Takes it down.' },
  { value: 'adjustment_up', label: 'Adjustment: owes us more', hint: 'The balance is too low. Adds to it.' },
  { value: 'adjustment_down', label: 'Adjustment: owes us less', hint: 'The balance is too high. Takes it down.' },
] as const;
export const REFUND_METHODS = [{ value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' }, { value: 'cash', label: 'Cash' }, { value: 'credit_note', label: 'Credit note' }] as const;
export type EntryType = (typeof ENTRY_TYPES)[number]['value'];
export type RefundMethod = (typeof REFUND_METHODS)[number]['value'];
export const MAX_CREDIT_PRODUCTS = 10;
/** Their date, currency and reference can be edited; the others follow their payment. */
const DATED: EntryKind[] = ['repaid', 'credit_given', 'adjustment_up', 'adjustment_down'];
export const isDated = (e: Pick<LedgerEntry, 'kind'>) => DATED.includes(e.kind);

export type EntryDraft = { type: EntryType; currency: string; amount: string; date: string; reason: string; reference: string; paymentNumber: string; order: Ref | null; products: CreditProduct[]; proof: Frame[] };
export function entryProblem(d: EntryDraft): string {
  if (!/^[A-Z]{3}$/.test(d.currency)) return 'Enter the currency as 3 letters, e.g. INR.';
  if (!isMoney(d.amount)) return 'Enter the amount as a number more than 0.';
  if (!d.date) return 'Pick the date.';
  return d.reason.trim() ? '' : 'Say why: accounts sees this.';
}
export function entryFields(d: EntryDraft, formKey: string): [string, string][] {
  return [
    ['type', d.type], ['currency', d.currency], ['amount', cleanMoneyText(d.amount)], ['date', d.date], ['reason', d.reason], ['reference', d.reference], ['paymentNumber', d.paymentNumber], ['formKey', formKey],
    ...(d.order ? [['orderId', d.order.id]] : []) as [string, string][],
    ...(d.products.length ? [['productIds', JSON.stringify(d.products.map((p) => p.id))]] : []) as [string, string][],
  ];
}

export type EntryEditDraft = { amount: string; currency: string; date: string; reference: string; note: string; reason: string };
const startAmount = (e: LedgerEntry) => (e.status === 'approved' && e.correctedAmount != null ? e.correctedAmount : e.amount);
export const entryEditDraft = (e: LedgerEntry): EntryEditDraft => ({ amount: String(startAmount(e)), currency: e.currency, date: (e.date || '').slice(0, 10), reference: e.reference, note: e.note, reason: '' });
export function entryEditProblem(e: LedgerEntry, d: EntryEditDraft): string {
  // An approved entry may be corrected to 0, which cancels it out.
  if (!isMoney(d.amount) && !(e.status === 'approved' && /^0(\.0{1,2})?$/.test(d.amount.trim()))) return 'Enter the amount as a number.';
  return d.reason.trim() ? '' : 'Say why you are changing it.';
}
/** Waiting: changed in place. Approved: a new amount becomes a correction that accounts approves. */
export function entryEditBody(e: LedgerEntry, d: EntryEditDraft, formKey: string) {
  const amount = Number(cleanMoneyText(d.amount));
  return {
    reason: d.reason, rev: e.rev, formKey, note: d.note,
    ...(amount !== startAmount(e) ? { amount } : {}),
    ...(isDated(e) ? { reference: d.reference } : {}),
    ...(isDated(e) && e.status !== 'approved' ? { currency: d.currency, date: d.date } : {}),
  };
}

export type RefundDraft = { amount: string; date: string; method: RefundMethod; reference: string; note: string; proof: Frame[] };
export function refundProblem(d: RefundDraft, left: number, slip: SlipState): string {
  if (!isMoney(d.amount)) return 'Enter the amount that came back.';
  if (Number(cleanMoneyText(d.amount)) > left) return `Only ${left.toLocaleString('en-IN')} is still to come back.`;
  if (!d.date) return 'Pick the date it came back.';
  if (d.method !== 'cash' && !d.reference.trim()) return d.method === 'credit_note' ? 'Enter the credit note number.' : 'Enter the UTR or reference.';
  return d.proof.length && slip === 'reading' ? 'Wait a moment: the proof is still being read.' : '';
}
export function refundFields(paymentRequestId: string, d: RefundDraft, slipToken: string, formKey: string): [string, string][] {
  return [
    ['paymentRequestId', paymentRequestId], ['amount', cleanMoneyText(d.amount)], ['date', d.date], ['method', d.method], ['reference', d.reference], ['note', d.note], ['formKey', formKey],
    ...(slipToken ? [['slipRead', slipToken]] : []) as [string, string][],
  ];
}

export interface SupplierLedgerApi {
  supplier(id: string, after: string | null): Promise<LedgerPage>;
  pending(after: string | null): Promise<Pick<LedgerPage, 'entries' | 'nextAfter'>>;
  products(q: string): Promise<CreditProduct[]>;
  add(supplierId: string, fields: [string, string][], proof: Frame[]): Promise<LedgerEntry>;
  writeOff(supplierId: string, body: { currency: string; amount: number; note: string; formKey: string }): Promise<LedgerEntry>;
  decide(e: Pick<LedgerEntry, 'id' | 'rev'>, action: 'approve' | 'decline' | 'cancel', note: string): Promise<LedgerEntry>;
  edit(id: string, body: ReturnType<typeof entryEditBody>): Promise<{ entry: LedgerEntry; correction?: LedgerEntry }>;
  claim(body: { paymentRequestId: string; amount: number; note: string }): Promise<LedgerEntry>;
  refunded(fields: [string, string][], proof: Frame[]): Promise<LedgerEntry>;
}
const enc = encodeURIComponent;
export const ledgerFile = (entryId: string, fileId: string) => `/api/v1/suppliers/credit/${enc(entryId)}/files/${enc(fileId)}`;

export function createSupplierLedgerApi({ http, isWeb }: { http: Http; isWeb: boolean }): SupplierLedgerApi {
  const entry = async (p: Promise<{ entry: LedgerEntry }>) => (await p).entry;
  return {
    supplier: (id, after) => http.get<LedgerPage>(withQuery(`/suppliers/${enc(id)}/credit`, { after })),
    pending: (after) => http.get(withQuery('/suppliers/credit/pending', { after })),
    products: async (q) => (await http.get<{ products: CreditProduct[] }>(withQuery('/suppliers/credit/products', { q }))).products ?? [],
    add: async (id, fields, proof) => entry(http.upload(`/suppliers/${enc(id)}/credit/entries`, await formOf(fields, { proof }, isWeb))),
    writeOff: (id, body) => entry(http.post(`/suppliers/${enc(id)}/credit/write-offs`, body)),
    decide: (e, action, note) => entry(http.post(`/suppliers/credit/${enc(e.id)}/${action}`, { note, rev: e.rev })),
    edit: (id, body) => http.post(`/suppliers/credit/${enc(id)}/edit`, body),
    claim: (body) => entry(http.post('/suppliers/credit/claims', body)),
    refunded: async (fields, proof) => entry(http.upload('/suppliers/credit/order-refunds', await formOf(fields, { proof }, isWeb))),
  };
}
