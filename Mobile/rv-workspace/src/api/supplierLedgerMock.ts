/** Demo-mode supplier credit entries (EXPO_PUBLIC_WS_MOCK=1): in memory only, nothing is sent. */
import type { LedgerEntry, SupplierLedgerApi } from './supplierLedger';

const wait = () => new Promise((r) => setTimeout(r, 250));
const base: LedgerEntry = {
  id: 'le-1', kind: 'credit_given', kindLabel: 'Credit given to us', status: 'approved', statusLabel: 'Approved', supplier: { id: 'sup-1', name: 'Demo Auto Parts' }, currency: 'INR', amount: 3200, signedAmount: 3200, amountText: '₹3,200',
  order: null, paymentRequest: null, date: '2026-12-20', reference: 'CN-112', note: 'Returned bumper', files: [], createdByName: 'Demo Procurement', createdAt: '2026-12-20T06:00:00Z', decidedByName: 'Demo Accounts', decisionNote: '', rev: 1,
  correctionOf: null, correctedAmount: null, correctedAmountText: '', correctionPending: false, edits: [], can: { approve: false, decline: false, cancel: false, edit: true },
};

export function createMockSupplierLedgerApi(): SupplierLedgerApi {
  let rows: LedgerEntry[] = [{ ...base, id: 'le-2', kind: 'repaid', kindLabel: 'Refund received', status: 'pending', statusLabel: 'Waiting for accounts', amount: 500, signedAmount: -500, amountText: '₹500', can: { approve: true, decline: true, cancel: true, edit: true } }, base];
  const add = (over: Partial<LedgerEntry>) => { const e = { ...base, status: 'pending' as const, statusLabel: 'Waiting for accounts', decidedByName: '', id: `le-${rows.length + 1}`, ...over }; rows = [e, ...rows]; return e; };
  const put = (id: string, over: Partial<LedgerEntry>) => { rows = rows.map((r) => (r.id === id ? { ...r, ...over, rev: r.rev + 1 } : r)); return rows.find((r) => r.id === id)!; };
  const text = (n: number) => `₹${n.toLocaleString('en-IN')}`;
  const none = { approve: false, decline: false, cancel: false, edit: false };
  return {
    async supplier(id) { await wait(); return { supplier: { id, name: 'Demo Auto Parts' }, balances: [{ currency: 'INR', owed: 3200, owedText: '₹3,200', pending: -500, pendingText: '₹500' }], entries: rows, nextAfter: null, can: { propose: true, writeOff: true } }; },
    async pending() { await wait(); return { entries: rows.filter((r) => r.status === 'pending'), nextAfter: null }; },
    async products(q) { await wait(); return [{ id: 'p1', name: `Demo ${q}`, sku: 'DM-1' }]; },
    async add(_id, fields) { await wait(); const f = Object.fromEntries(fields); const n = Number(f.amount); return add({ amount: n, signedAmount: n, amountText: text(n), note: f.reason, reference: f.reference, date: f.date }); },
    async writeOff(_id, body) { await wait(); return add({ kind: 'written_off', kindLabel: 'Written off', status: 'approved', statusLabel: 'Approved', amount: body.amount, signedAmount: -body.amount, amountText: text(body.amount), note: body.note }); },
    async decide(e, action, note) { await wait(); return put(e.id, { status: action === 'approve' ? 'approved' : action === 'decline' ? 'declined' : 'cancelled', statusLabel: action === 'approve' ? 'Approved' : action === 'decline' ? 'Declined' : 'Cancelled', decisionNote: note, can: none }); },
    async edit(id, body) { await wait(); return { entry: put(id, { note: body.note, ...(body.amount != null ? { amount: body.amount, amountText: text(body.amount) } : {}) }) }; },
    async claim(body) { await wait(); return add({ kind: 'refund_due', kindLabel: 'Refund due', amount: body.amount, signedAmount: body.amount, amountText: text(body.amount) }); },
    async refunded(fields) { await wait(); const n = Number(Object.fromEntries(fields).amount); return add({ kind: 'repaid', kindLabel: 'Refund received', amount: n, signedAmount: -n, amountText: text(n) }); },
  };
}
