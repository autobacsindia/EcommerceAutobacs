/**
 * "My payments" in the Autobacs Partner app — READ ONLY. Every number here is
 * read from what procurement and accounts already recorded; the supplier can
 * change nothing, and nothing here moves money.
 *
 * ── WHERE THE NUMBERS COME FROM ──────────────────────────────────────────────
 *   • Bills we still owe them   models/SupplierBill.js  (open, not settled):
 *                               owed = amountPaise − paidPaise (the bill's own
 *                               cache, kept by supplierBillService.resync).
 *   • Payments                  models/PaymentRequest.js (kind 'supplier'):
 *                               only APPROVED ("will be paid soon") and PAID.
 *                               Submitted / on hold / declined / cancelled are
 *                               internal decisions and are not shown.
 *   • Their credit with us      models/SupplierLedgerEntry.js: Σ APPROVED rows
 *                               (what they owe us; comes off their next payments).
 *
 * ── WHO SEES WHAT ────────────────────────────────────────────────────────────
 *   Only through the account's linked procurement Supplier (`supplierId`). Not
 *   linked → `linked: false` and nothing else. Never: margin, the customer, the
 *   staff who raised / approved, internal notes, bank details we paid to (beyond
 *   what they already know), or other suppliers.
 */
import supplierBillRepository from '../../repositories/supplierBillRepository.js';
import paymentRequestRepository from '../../repositories/paymentRequestRepository.js';
import supplierLedgerRepository from '../../repositories/supplierLedgerRepository.js';
import { fail } from './errors.js';

export const PAGE_MAX = 50;
export const PAGE_DEFAULT = 20;
export const BILLS_CAP = 50;
export const SHOWN_STATUSES = Object.freeze(['approved', 'paid']);
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const date = (d) => (d ? new Date(d).toISOString() : null);
/** Rupees (≤ 2 decimals) → integer paise, by rounding once. */
const paiseOf = (rupees) => Math.round((Number(rupees) || 0) * 100);

// ── views ────────────────────────────────────────────────────────────────────

export function billView(b) {
  const known = typeof b.amountPaise === 'number';
  return {
    id: String(b._id),
    number: b.number,
    // Their own invoice number, as procurement typed it from their bill.
    billNumber: b.billNumber || '',
    billDate: b.billDate || '',
    dueDate: b.dueDate || '',
    amountPaise: known ? b.amountPaise : null,
    paidPaise: b.paidPaise || 0,
    owedPaise: known ? Math.max(0, b.amountPaise - (b.paidPaise || 0)) : null,
    orderNumber: b.orderNumber || '',
  };
}

export function paymentView(r) {
  const currency = r.currency || 'INR';
  const paid = r.status === 'paid';
  return {
    id: String(r._id),
    number: r.number,
    state: paid ? 'paid' : 'approved',
    currency,
    // INR: the rupees transferred. A foreign-currency payment: what was sent, in that currency.
    amountPaise: currency === 'INR' ? paiseOf(r.amount) : paiseOf(r.foreignAmount ?? r.payment?.fromAccount?.amount ?? 0),
    // Their credit with us used on this payment (it settled part of the bill without a transfer).
    creditUsedPaise: paiseOf(r.credit?.amount),
    byCredit: paid && r.payment?.method === 'credit',
    paidAt: paid ? date(r.payment?.transactionAt || r.payment?.paidAt) : null,
    // The bank / UPI reference (UTR) — what they match on their statement.
    reference: paid ? (r.payment?.reference || '') : '',
    orderNumber: r.orderNumber || '',
    createdAt: date(r.createdAt),
  };
}

// ── cursor (createdAt desc, _id desc) ────────────────────────────────────────

export const encodeCursor = (r) => Buffer.from(JSON.stringify({ c: new Date(r.createdAt).toISOString(), i: String(r._id) })).toString('base64url');

export function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const { c, i } = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    const createdAt = new Date(c);
    if (Number.isNaN(createdAt.getTime()) || !isId(i)) throw new Error('bad');
    return { createdAt, id: i };
  } catch {
    throw fail(400, 'BAD_CURSOR', 'That page link is not valid. Reload the list.');
  }
}

// ── reads ────────────────────────────────────────────────────────────────────

/**
 * The money screen's top: what we owe them (open bills, soonest due first, capped),
 * and their credit with us per currency. Bills with no amount entered yet are
 * listed but not added up (a guessed 0 would lie).
 */
export async function summary(account) {
  if (!account.supplierId) return { linked: false };
  const [bills, balances] = await Promise.all([
    supplierBillRepository.openForSupplier(account.supplierId, BILLS_CAP + 1),
    supplierLedgerRepository.balances(account.supplierId),
  ]);
  const shown = bills.slice(0, BILLS_CAP).map(billView);
  const owedPaise = shown.reduce((s, b) => s + (b.owedPaise || 0), 0);
  return {
    linked: true,
    owed: {
      // Σ over the bills shown; `more` says there were more than the cap.
      totalPaise: owedPaise,
      bills: shown,
      more: bills.length > BILLS_CAP,
      amountMissing: shown.filter((b) => b.amountPaise === null).length,
    },
    credit: balances
      .map((b) => ({ currency: b._id || 'INR', owedToUsPaise: b.owedPaise || 0 }))
      .filter((b) => b.owedToUsPaise > 0),
  };
}

/** Approved and paid payments, newest first, keyset-paged. */
export async function list(account, { cursor, limit } = {}) {
  let size = PAGE_DEFAULT;
  if (limit !== undefined && limit !== '') {
    size = Number(limit);
    if (!Number.isInteger(size) || size < 1 || size > PAGE_MAX) throw fail(400, 'INVALID_FIELD', `limit must be 1 to ${PAGE_MAX}.`, { field: 'limit' });
  }
  const after = decodeCursor(cursor);
  if (!account.supplierId) return { payments: [], nextCursor: null, linked: false };
  const rows = await paymentRequestRepository.pageForSupplier(account.supplierId, SHOWN_STATUSES, { after, limit: size + 1 });
  const page = rows.slice(0, size);
  return {
    payments: page.map(paymentView),
    nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null,
    linked: true,
  };
}
