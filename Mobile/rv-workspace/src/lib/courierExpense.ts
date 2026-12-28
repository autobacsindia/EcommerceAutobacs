/**
 * A courier expense, recorded with whatever is known — the pure parts of RV web's
 * CourierExpenseForm. Nothing is required: without a courier partner or an amount the server
 * keeps it as "Details missing" until someone fills it in. "Already paid" goes to accounts to
 * check and is never paid again; "Not paid yet" is the usual accounts → admin payment.
 * Tested in tests/courierExpense.test.ts. The server checks everything again.
 */
import type { PayDetail } from '../api/payDesk';
import { istDate } from './dates';
import { rupees } from './format';
import { richTextToPlain } from './richText';

export const COURIER_PAID_METHODS = [
  { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' }, { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' }, { value: 'cheque', label: 'Cheque' }, { value: 'other', label: 'Other' },
] as const;

export type CourierExpenseDraft = {
  partner: { id: string; name: string } | null;
  amount: string;
  order: { id: string; number: string } | null;
  paid: boolean;
  /** 'YYYY-MM-DD', '' = not known. */
  paidOn: string;
  method: string;
  reference: string;
  remarks: string;
  /** Why it is changed — asked only once it is with accounts. */
  reason: string;
};
/** How many files are newly attached. */
export type NewFiles = { bills: number; proofs: number };

export type CourierExpense = Pick<PayDetail, 'id' | 'number' | 'status' | 'amount' | 'description' | 'payee' | 'order' | 'rev' | 'missing' | 'paidAlready' | 'courierPartner'>;

export function courierDraft(r?: CourierExpense | null): CourierExpenseDraft {
  const was = r?.paidAlready ?? null;
  return {
    partner: r?.courierPartner ? { id: r.courierPartner.id, name: r.payee?.name || 'Courier partner' } : null,
    amount: r?.amount ? String(r.amount) : '',
    order: r?.order ?? null,
    paid: r ? !!was : true,
    paidOn: was?.on ? istDate(Date.parse(was.on)) : '',
    method: was?.method ?? '',
    reference: was?.reference ?? '',
    remarks: richTextToPlain(r?.description),
    reason: '',
  };
}

/** Already with accounts: a change needs a reason, and it stays "already paid". */
export const needsReason = (r?: Pick<CourierExpense, 'status'> | null): boolean => !!r && r.status !== 'incomplete';

const plainAmount = (s: string) => s.replace(/,/g, '').trim();

/** What it is still missing before accounts can see it, in words ('' = nothing). */
export const courierMissing = (d: CourierExpenseDraft): string =>
  [!d.partner && 'courier partner', !(Number(plainAmount(d.amount)) > 0) && 'amount'].filter(Boolean).join(' and ');

/** Why it cannot be sent yet; '' = it can. */
export function courierExpenseProblem(d: CourierExpenseDraft, files: NewFiles, existing?: CourierExpense | null): string {
  const amount = plainAmount(d.amount);
  if (amount && !(/^\d*\.?\d+$|^\d+\.$/.test(amount) && Number(amount) > 0)) return 'Enter the amount in rupees, or leave it empty.';
  if (amount && Math.round(Number(amount) * 100) / 100 !== Number(amount)) return 'Rupees with at most two decimals (paise).';
  const paidGiven = d.paid && !!(d.paidOn || d.method || d.reference.trim() || files.proofs);
  if (!d.partner && !amount && !d.order && !paidGiven && !d.remarks.trim() && !files.bills) {
    return 'Fill at least one thing — the courier partner, the amount, or a remark.';
  }
  if (needsReason(existing)) {
    const missing = courierMissing(d);
    if (missing) return `It is already with accounts, so it needs its ${missing}.`;
    if (d.reason.trim().length < 3) return 'Say why you are changing it — accounts sees this.';
  }
  return '';
}

/**
 * The text fields of POST /courier-partners/expenses and PUT /courier-partners/expenses/:id
 * (the files go as `bill` and `proof`). `key` is one per form, so a retried or double-tapped
 * send is stored once. `team`: the admin only — staff are recorded under their own.
 */
export function courierExpenseFields(d: CourierExpenseDraft, key: string, o: { existing?: CourierExpense | null; team?: string } = {}): [string, string][] {
  const { existing, team } = o;
  const amount = plainAmount(d.amount);
  const f: [string, string][] = [
    ['courierPartnerId', d.partner?.id ?? ''],
    ['amount', amount ? String(Number(amount)) : ''],
    ['orderId', d.order?.id ?? ''],
    ['paid', String(d.paid)],
    ['paidOn', d.paid ? d.paidOn : ''],
    ['method', d.paid ? d.method : ''],
    ['reference', d.paid ? d.reference.trim() : ''],
  ];
  // Unchanged remarks are left out, so formatting written on RV web is kept.
  if (!existing || d.remarks.trim() !== richTextToPlain(existing.description).trim()) f.push(['description', d.remarks.trim()]);
  if (existing) {
    f.push(['rev', String(existing.rev ?? 0)], ['formKey', key]);
    if (needsReason(existing)) f.push(['reason', d.reason.trim()]);
  } else {
    f.push(['clientId', key]);
    if (team) f.push(['team', team]);
  }
  return f;
}

/** What happened, in words, after saving. */
export const courierSavedText = (r: Pick<CourierExpense, 'number' | 'status' | 'missing' | 'paidAlready'>): string => (r.status === 'incomplete'
  ? `Saved ${r.number}. Still missing: ${(r.missing ?? []).join(', ').toLowerCase()}. Find it in Courier partners → Payments → Details missing.`
  : r.paidAlready
    ? `Saved ${r.number}. Accounts will check it; it is marked as already paid.`
    : `Saved ${r.number}. Accounts approves it, then the admin pays.`);

/** A courier payment's amount and courier, when either may not be known yet. */
export const courierAmountText = (r: { status: string; amount: number }) => (r.status === 'incomplete' && !(r.amount > 0) ? 'Amount missing' : rupees(r.amount));
export const courierNameText = (r: { payee?: { name?: string } | null }) => r.payee?.name || 'Courier not chosen';

/** "UPI · ref 5566 · 27 Dec" for a payment made before accounts saw it. */
export function paidAlreadyLine(p: NonNullable<PayDetail['paidAlready']>, day: (iso: string) => string): string {
  const how = COURIER_PAID_METHODS.find((m) => m.value === p.method)?.label ?? 'method not given';
  return [how, p.reference ? `ref ${p.reference}` : 'no reference given', p.on ? day(p.on) : 'date not given'].join(' · ');
}
