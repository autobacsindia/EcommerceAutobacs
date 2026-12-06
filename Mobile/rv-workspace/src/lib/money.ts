/**
 * The rules behind the money screens — refunds, return refunds, supplier
 * payments and supplier parts — copied from RV web so the phone offers exactly
 * what the panel offers (components/staff/work/WorkOrderPanel + SupplierParts,
 * components/staff/returns/ReturnRefundBox + RefundPayoutBox,
 * components/payments/OrderSupplierPayments).
 *
 * Nothing here works out an amount. These functions only decide what is SHOWN
 * (which button, which warning) and whether a form is complete enough to send;
 * the server decides who may and what the money is. Pure, tested in
 * tests/money.test.ts.
 */
import type { SupplierPart, WorkOrder } from '../api/types';
import type { OrderPayment, RefundPreview, SupplierDeal } from '../api/money';
import { rupees } from './format';

type Line = WorkOrder['lines'][number];

// ── refunds on cancelled items ───────────────────────────────────────────────

const REFUND_STATUS: Record<string, string> = {
  pending: 'Approved — not sent yet',
  processing: 'Refund sent — reaching the customer’s bank',
  completed: 'Refunded',
  failed: 'Refund failed — retry it',
  not_applicable: 'Nothing to refund',
};

/** RV web's wording for a cancellation's refund status (an unknown one is shown as sent). */
export function refundStatusText(status: string | null | undefined): string {
  return REFUND_STATUS[status || ''] || status || '';
}

/** The two refund buttons accounts get on a line — only when the server lists them. */
export function refundReviewActions(actions: readonly string[] | undefined): { approve: boolean; reject: boolean } {
  return { approve: !!actions?.includes('approve'), reject: !!actions?.includes('reject') };
}

// ── return refunds ───────────────────────────────────────────────────────────

export type OfflineRefundMethod = 'cash' | 'bank_transfer' | 'upi' | 'cheque' | 'other';
/** Mirrors Back-end/server/config/offlineRefund.js (and the web's lib/offlineRefund.ts). */
export const OFFLINE_REFUND_METHODS: { value: OfflineRefundMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank transfer / NEFT' },
  { value: 'upi', label: 'UPI' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'other', label: 'Other' },
];

/**
 * Why "Send refund" is off, in the order RV web checks — or '' when it may be
 * pressed. The amount is the server's preview; the server recomputes it again
 * and refuses (409) if it moved.
 */
export function refundBlock(p: RefundPreview, o: { offline: boolean; reference: string }): string {
  if (p.fullRefundOnly && p.refundNow < p.orderTotal) {
    return `Paid by ${p.paidBy || 'Debit Card EMI'}: the bank only refunds the full order. Ask an admin to settle it.`;
  }
  if (!p.canSend) return `Refunds above ${rupees(p.limit)} are sent by the accounts head or an admin.`;
  if (p.refundNow <= 0) return 'There is nothing to refund on this return.';
  if (o.offline && !o.reference.trim()) return 'Enter the UTR / reference of the money you paid back.';
  return '';
}

export type Bank = { accountName: string; accountNumber: string; accountNumberConfirm: string; ifsc: string; bankName: string; upiId: string };

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_RE = /^\d{6,18}$/;
const UPI_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.]{1,63}$/;

/** What is wrong with the customer's bank details — or '' when they can be sent. The server checks again. */
export function bankProblem(b: Bank): string {
  if (b.accountName.trim().length < 2) return 'Enter the account holder’s name.';
  if (!ACCOUNT_RE.test(b.accountNumber)) return 'The account number should be 6 to 18 digits.';
  if (b.accountNumber !== b.accountNumberConfirm) return 'The two account numbers do not match.';
  if (!IFSC_RE.test(b.ifsc.trim().toUpperCase())) return 'The IFSC is 11 characters, like SBIN0001234 (the 5th is a zero).';
  if (b.bankName.trim().length < 2) return 'Enter the bank’s name.';
  if (b.upiId.trim() && !UPI_RE.test(b.upiId.trim())) return 'That UPI ID does not look right (like name@okaxis).';
  return '';
}

export const digitsOnly = (v: string) => v.replace(/\D/g, '').slice(0, 18);

// ── supplier payments on an order ────────────────────────────────────────────

/** An amount in its currency: "₹29,000" or "THB 29,400". Formatting only. */
export function money(n: number | null | undefined, currency = 'INR'): string {
  if (!currency || currency === 'INR') return rupees(n);
  return `${currency} ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** What a payment on an order reads as: "₹1,250", "THB 10,000 (₹24,300 debited)" or "THB 10,000". */
export function paymentMoney(r: Pick<OrderPayment, 'amount' | 'currency' | 'foreignAmount'>): string {
  if (r.currency && r.currency !== 'INR' && r.foreignAmount != null) {
    return `${money(r.foreignAmount, r.currency)}${r.amount > 0 ? ` (${rupees(r.amount)} debited)` : ''}`;
  }
  return rupees(r.amount);
}

/** Still in play: not declined, not cancelled. */
export const livePayment = (r: Pick<OrderPayment, 'status'>) => r.status !== 'declined' && r.status !== 'cancelled';

export type LineSupplierView = {
  /** This line's supplier payments (not the expenses linked to the order). */
  mine: OrderPayment[];
  /** "Request supplier payment" shows (the server still decides — it refuses a second open one). */
  canRaise: boolean;
  /** Made to order, paid in parts: the deal that holds this line's payments. */
  deal: SupplierDeal | null;
  /** The deal's card is shown once, on its first item. */
  dealShownHere: boolean;
};

/**
 * One line's supplier payments and whether a new one may be asked for — RV web's
 * LineSupplierPayment rule: procurement (the server's `canShip`), the line is at
 * a stage a supplier is paid for, and no open payment covers it already.
 */
export function lineSupplierView(order: Pick<WorkOrder, 'canShip'>, line: Line, requests: OrderPayment[], deals: SupplierDeal[] = []): LineSupplierView {
  const deal = deals.find((d) => d.itemIds.includes(line.itemId)) ?? null;
  const mine = requests.filter((r) => r.kind !== 'expense' && r.itemIds.includes(line.itemId));
  const payableStage = line.stage === 'to_ship' || line.stage === 'with_supplier'
    || (line.stage === 'stock_check' && !!line.actions?.includes('ordered'));
  const canRaise = !line.split && !deal && order.canShip === true && payableStage && !mine.some(livePayment);
  return { mine, canRaise, deal, dealShownHere: !!deal && deal.itemIds[0] === line.itemId };
}

// ── supplier parts ───────────────────────────────────────────────────────────

/** Why a supplier is changed — the list the server accepts (Back-end utils/supplierParts.js). */
export const CHANGE_REASONS: { value: string; label: string }[] = [
  { value: 'supplier_refunded', label: 'Supplier refunded' },
  { value: 'out_of_stock', label: 'Supplier out of stock' },
  { value: 'late', label: 'Supplier can’t deliver on time' },
  { value: 'price_changed', label: 'Supplier changed the price' },
  { value: 'quality', label: 'Quality problem' },
  { value: 'other', label: 'Other' },
];

export const PART_STATE_LABEL: Record<SupplierPart['state'], string> = {
  to_order: 'To order',
  payment_pending: 'Payment pending',
  ordered: 'Ordered from supplier',
  replaced: 'Replaced',
  removed: 'Removed',
};

export const partName = (p: Pick<SupplierPart, 'what' | 'supplierName'>) => (p.what ? `${p.what} · ${p.supplierName}` : p.supplierName);

/** Which part a supplier payment belongs to: its own, else the item's first part (raised before the split). */
export function paymentsByPart(parts: SupplierPart[], requests: OrderPayment[], itemId: string): Map<string, OrderPayment[]> {
  const mine = requests.filter((r) => r.kind !== 'expense' && r.itemIds.includes(itemId));
  const out = new Map<string, OrderPayment[]>(parts.map((p) => [p.id, []]));
  for (const r of mine) {
    const id = r.partId && out.has(r.partId) ? r.partId : parts[0]?.id;
    if (id) out.get(id)!.push(r);
  }
  return out;
}

/** What procurement may do to one active part (the server re-checks each). */
export function partFlags(o: { canEdit: boolean; part: SupplierPart; pays: OrderPayment[]; activeCount: number }): { canPay: boolean; canRemove: boolean } {
  const { canEdit, part, pays, activeCount } = o;
  return {
    canPay: canEdit && part.state === 'to_order' && !pays.some((r) => livePayment(r) && r.status !== 'paid'),
    canRemove: canEdit && activeCount > 1 && !pays.some(livePayment) && part.state === 'to_order',
  };
}

/**
 * Why "Change supplier" cannot be sent yet — or ''. A payment accounts already
 * approved blocks it (they decline it first), exactly as on RV web.
 */
export function changeProblem(f: { supplierName: string; reasonCode: string; reasonNote: string }, payments: OrderPayment[]): string {
  const approved = payments.find((r) => r.status === 'approved' || r.status === 'on_hold');
  if (approved) {
    return `${approved.number} is already approved by accounts and not paid. Ask accounts to ${approved.status === 'on_hold' ? 'decline it' : 'put it on hold and decline it'} first.`;
  }
  if (!f.supplierName.trim()) return 'Enter the new supplier.';
  if (!f.reasonCode) return 'Choose why the supplier is changing.';
  if (f.reasonCode === 'other' && f.reasonNote.trim().length < 3) return 'Say why, in a few words.';
  return '';
}

/** What happens to this part's payments when the supplier changes (shown before sending). */
export function changeNotes(payments: OrderPayment[]): string[] {
  const out: string[] = [];
  for (const r of payments) {
    if (r.status === 'submitted') out.push(`${r.number} is waiting for approval — it will be cancelled.`);
    if (r.status === 'paid') out.push(`${r.number} is paid — it stays paid. The supplier refund is claimed on RV web.`);
  }
  return out;
}

/** "Waiting for accounts" / "Approved by Fathima KA" / "Rejected by … " for a supplier change. */
export function reviewText(r: NonNullable<SupplierPart['review']>): string {
  if (r.status === 'pending') return 'Waiting for accounts';
  return `${r.status === 'approved' ? 'Approved' : 'Rejected'}${r.byName ? ` by ${r.byName}` : ''}`;
}
