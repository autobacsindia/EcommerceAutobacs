/**
 * One customer bank transfer, opened: RV web's BankTransferDetails and its Edit.
 *   GET  /staff/bank-transfers/:id · /:id/details    the transfer (with `can`) · with its customer, order and quotation
 *   PUT  /staff/bank-transfers/:id { reference, paidOn, note, reason } or { payments, note, reason }
 *   POST /staff/bank-transfers/:id/withdraw          recorded by mistake; whoever recorded it, for a short time
 * The amount never changes here. Who may do what is the server's `can`.
 */
import { rupees } from '../lib/format';
import type { Http } from './http';
import type { BankTransfer } from './work';

export type TransferRow = { reference: string; amount: string; paidOn: string };
export type TransferFull = Omit<BankTransfer, 'can'> & {
  extraChargeId?: string | null; reviewNote?: string; editableUntil?: string | null;
  can: { confirm: boolean; reject: boolean; edit?: boolean; withdraw?: boolean };
};
type Address = { lines: string[]; phone: string } | null;
export type TransferDetails = {
  id: string; orderId: string; orderNumber: string; salesPerson: string; reviewedBy: string; reviewedAt: string | null; reviewNote: string;
  history: { at: string; by: string; action: string; note: string }[]; canOpenOrder: boolean;
  order: {
    createdAt: string | null; status: string; paymentStatus: string; customer: { name: string; email: string; phone: string; alternatePhone?: string };
    shippingAddress: Address; billingAddress: Address; buyer: { legalName: string; gstin: string };
    items: { name: string; variantLabel: string; quantity: number; price: number; lineTotal: number }[];
    totals: { subtotal: number | null; shipping: number; tax: number; discount: number; couponCode: string; total: number | null };
    statusHistory: { status: string; at: string | null; by: string; reason: string }[];
  } | null;
  quotation: { number: string; date: string; validUntil: string; lines: { n: number; name: string; quantity: number; offerPrice: number; amount: number }[]; subtotal: number; discount: number; shipping: number; total: number } | null;
};

/** The server's MAX_PAYMENT_ROWS. */
export const MAX_TRANSFER_ROWS = 5;
const paise = (v: string | number) => Math.round(Number(v) * 100);
/** Why the payments cannot be saved: they must add up to the transfer's amount exactly. */
export function rowsProblem(rows: { amount: string | number }[], total: number): string {
  if (rows.some((r) => !(Number(r.amount) > 0))) return 'Enter the amount of every payment.';
  const sum = rows.reduce((n, r) => n + paise(r.amount), 0);
  const diff = sum - paise(total);
  if (!diff) return '';
  return `The payments add up to ${rupees(sum / 100)}, ${rupees(Math.abs(diff) / 100)} ${diff < 0 ? 'short of' : 'more than'} ${rupees(total)}.`;
}

export type TransferDraft = { reference: string; paidOn: string; note: string; reason: string; rows: TransferRow[] | null };
export function transferDraft(t: Pick<TransferFull, 'reference' | 'paidOn' | 'note' | 'payments'>): TransferDraft {
  const parts = t.payments ?? [];
  return {
    reference: t.reference, paidOn: (t.paidOn || '').slice(0, 10), note: t.note || '', reason: '',
    rows: parts.length > 1 ? parts.map((p) => ({ reference: p.reference, amount: String(p.amount), paidOn: (p.paidOn || '').slice(0, 10) })) : null,
  };
}
export function transferProblem(d: TransferDraft, amount: number): string {
  if (d.rows) {
    if (d.rows.some((r) => !r.reference.trim() || !r.paidOn)) return 'Enter the UTR and the date of every payment.';
    const p = rowsProblem(d.rows, amount);
    if (p) return p;
  } else if (!d.reference.trim() || !d.paidOn) return 'Enter the UTR and the date paid.';
  return d.reason.trim().length < 3 ? 'Say why you are changing it. Whoever recorded it is told.' : '';
}
export type TransferBody = { payments?: { reference: string; amount: number; paidOn: string }[]; reference?: string; paidOn?: string; note: string; reason: string };
export const transferBody = (d: TransferDraft): TransferBody => ({
  ...(d.rows ? { payments: d.rows.map((r) => ({ reference: r.reference.trim(), amount: Number(r.amount), paidOn: r.paidOn })) } : { reference: d.reference.trim(), paidOn: d.paidOn }),
  note: d.note.trim(), reason: d.reason.trim(),
});

export interface BankTransfersApi {
  get(id: string): Promise<TransferFull>;
  details(id: string): Promise<TransferDetails>;
  edit(id: string, body: TransferBody): Promise<TransferFull>;
  withdraw(id: string): Promise<TransferFull>;
}
export function createBankTransfersApi(http: Http): BankTransfersApi {
  const one = (id: string) => `/staff/bank-transfers/${encodeURIComponent(id)}`;
  return {
    get: async (id) => (await http.get<{ transfer: TransferFull }>(one(id))).transfer,
    details: async (id) => (await http.get<{ transfer: TransferDetails }>(`${one(id)}/details`)).transfer,
    edit: async (id, body) => (await http.put<{ transfer: TransferFull }>(one(id), body)).transfer,
    withdraw: async (id) => (await http.post<{ transfer: TransferFull }>(`${one(id)}/withdraw`, {})).transfer,
  };
}

/** Demo mode: nothing is sent. `find` gives the demo list's own row. */
export function createMockBankTransfersApi(find: (id: string) => Promise<BankTransfer | undefined>): BankTransfersApi {
  const over: Record<string, Partial<TransferFull>> = {};
  const get = async (id: string): Promise<TransferFull> => {
    const t = await find(id);
    if (!t) throw new Error('This transfer was not found.');
    return { ...t, can: { ...t.can, edit: true, withdraw: false }, ...over[id] };
  };
  return {
    get,
    async details(id) { const t = await get(id); return { id, orderId: t.orderId, orderNumber: t.orderNumber, salesPerson: t.salesPerson, reviewedBy: '', reviewedAt: null, reviewNote: '', history: [], canOpenOrder: false, order: null, quotation: null }; },
    async edit(id, body) { const { reason: _reason, ...changed } = body; over[id] = changed; return get(id); },
    async withdraw(id) { over[id] = { status: 'withdrawn', statusLabel: 'Withdrawn' }; return get(id); },
  };
}
