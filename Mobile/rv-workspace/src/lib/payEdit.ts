/**
 * Editing a payment request, and correcting how a PAID one was paid — the same
 * fields, checks and words as RV web (EditPaymentRequest.tsx, EditPaidPayment.tsx).
 * The server decides who may edit, works every amount out again and refuses an old
 * version (`rev`). Pure; tested in tests/payEdit.test.ts.
 */
import type { ExpenseOptions } from '../api/teams';
import type { PayDetail } from '../api/payDesk';
import type { Frame } from '../api/types';
import { claimPayload, claimProblem, fuelPreview, type ClaimDraft } from './claims';
import { CUSTOM, customPayload, customProblem, draftFrom, emptyCustom, figures, rupeesText, type CustomDraft } from './customPayment';
import { rupees } from './format';
import { isMasked, payeeDraft, payeePayload, payeeProblem, type PayeeDraft } from './payee';
import type { SlipState } from './payProof';
import { richTextToPlain } from './richText';

export const REIMBURSEMENT = 'reimbursement';
const MONEY = /^\d+(\.\d{1,2})?$/;
export const cleanMoneyText = (v: string) => v.replace(/,/g, '').trim();
export const isMoney = (v: string) => MONEY.test(cleanMoneyText(v)) && Number(cleanMoneyText(v)) > 0;

export type EditDraft = {
  amount: string; foreignAmount: string; currency: string; category: string;
  /** Plain text on the phone; the saved (formatted) details go back untouched unless they were changed here. */
  description: string;
  claim: ClaimDraft; custom: CustomDraft;
  payee: PayeeDraft; supplier: { id: string; name: string } | null;
  removed: string[]; bills: Frame[]; qr: Frame[]; reason: string; marginReason: string;
};

export function editDraft(r: PayDetail, today: string): EditDraft {
  const credit = r.credit?.amount || 0;
  const inr = (r.currency || 'INR') === 'INR';
  const c = r.reimbursement;
  return {
    // With supplier credit the figures typed here are the BILL; the credit comes off it on the server.
    amount: r.rupeesPending ? '' : String(credit && r.bill != null && inr ? r.bill : r.amount),
    foreignAmount: r.foreignAmount != null ? String(credit && r.bill != null ? r.bill : r.foreignAmount) : '',
    currency: r.currency || 'INR',
    category: r.category || '',
    description: richTextToPlain(r.description),
    claim: c
      ? { type: c.type as ClaimDraft['type'], on: (c.on || '').slice(0, 10), km: c.km != null ? String(c.km) : '', from: c.from || '', to: c.to || '' }
      : { type: 'fuel', on: today, km: '', from: '', to: '' },
    custom: r.custom ? draftFrom(r.custom) : emptyCustom(),
    payee: payeeDraft(r.payee), supplier: null,
    removed: [], bills: [], qr: [], reason: '', marginReason: r.margin?.reason || '',
  };
}

export type EditMode = 'claim' | 'custom' | 'foreign' | 'rupees';
export function editMode(r: PayDetail, d: EditDraft, o: ExpenseOptions): EditMode {
  if (r.kind === 'expense' && d.category === REIMBURSEMENT && o.reimbursement) return 'claim';
  if (r.kind === 'expense' && d.category === CUSTOM && o.custom) return 'custom';
  return d.currency !== 'INR' ? 'foreign' : 'rupees';
}
/** A part of a supplier deal, or one that used supplier credit, stays in its currency. */
export const currencyLocked = (r: PayDetail) => Boolean(r.dealId || r.credit);

const figuresOf = (d: EditDraft, o: ExpenseOptions) => figures(d.custom, { maxRoundOffPaise: Math.round((o.custom?.maxRoundOff ?? 0.99) * 100) });

export function editNeedsDetails(r: PayDetail, d: EditDraft, o: ExpenseOptions): boolean {
  if (r.kind !== 'expense') return false;
  if (editMode(r, d, o) === 'claim') return d.claim.type === 'other';
  return o.categories.find((c) => c.value === d.category)?.noteRequired ?? true;
}

export function editProblem(r: PayDetail, d: EditDraft, o: ExpenseOptions, today: string): string {
  const mode = editMode(r, d, o);
  const kept = r.files.filter((f) => !d.removed.includes(f.id));
  if (mode === 'rupees' && !isMoney(d.amount)) return 'Enter the amount in ₹ as a number, e.g. 1800 or 1800.50.';
  if (mode === 'foreign' && !isMoney(d.foreignAmount)) return `Enter the ${d.currency} bill as a number, e.g. 22950.`;
  if (mode === 'claim') {
    const p = claimProblem(d.claim, o.reimbursement!, {
      amount: Number(cleanMoneyText(d.amount)), details: d.description, bills: kept.filter((f) => f.kind === 'bill').length + d.bills.length, today,
    });
    if (p) return p;
  }
  if (mode === 'custom') {
    const p = customProblem(d.custom, figuresOf(d, o)) || (!d.supplier && d.payee.name.trim().length < 2 ? 'Say who was paid — fill in “Pay to”.' : '');
    if (p) return p;
  }
  const qrKept = kept.some((f) => f.kind === 'qr');
  if (!d.supplier) {
    const p = payeeProblem(d.payee, { optional: r.kind === 'expense', hasQr: qrKept || d.qr.length > 0 });
    if (p) return p;
  }
  if (editNeedsDetails(r, d, o) && d.description.trim().length < 3) return 'Add details — say what it was for.';
  if (d.qr.length && qrKept) return 'Remove the old QR code before attaching a new one.';
  if (d.reason.trim().length < 3) return 'Say why you are changing it — accounts sees this.';
  return '';
}

/** Every text field of PUT /payment-requests/:id, as RV web sends them. */
export function editFields(r: PayDetail, d: EditDraft, o: ExpenseOptions, formKey: string, withMargin: boolean): [string, string][] {
  const mode = editMode(r, d, o);
  const unchanged = d.description.trim() === richTextToPlain(r.description).trim();
  const f: [string, string][] = [
    ['description', (unchanged ? r.description || '' : d.description).trim()], ['reason', d.reason.trim()], ['rev', String(r.rev ?? 0)], ['formKey', formKey],
  ];
  const locked = currencyLocked(r);
  if (mode === 'custom') f.push(['currency', 'INR'], ['custom', JSON.stringify(customPayload(d.custom, figuresOf(d, o)))]);
  else if (mode === 'claim') {
    // Fuel sends km only: the server works the amount out.
    f.push(['reimbursement', JSON.stringify(claimPayload(d.claim))]);
    if (d.claim.type !== 'fuel') f.push(['amount', cleanMoneyText(d.amount)]);
  } else {
    if (!locked) f.push(['currency', d.currency]);
    f.push(mode === 'foreign' ? ['foreignAmount', cleanMoneyText(d.foreignAmount)] : ['amount', cleanMoneyText(d.amount)]);
  }
  if (r.kind === 'expense') f.push(['category', d.category]);
  if (d.supplier) f.push(['supplierId', d.supplier.id]);
  // A hidden account number is never sent back: the saved bank details stay as they are.
  else if (!(d.payee.method === 'bank' && isMasked(d.payee))) f.push(['payee', JSON.stringify(payeePayload(d.payee))]);
  if (d.removed.length) f.push(['removeFileIds', JSON.stringify(d.removed)]);
  if (withMargin && d.marginReason.trim()) f.push(['marginReason', d.marginReason.trim()]);
  return f;
}

/** What the confirmation says: the amount as it will be sent, and who is paid. */
export function editQuestion(r: PayDetail, d: EditDraft, o: ExpenseOptions): string {
  const mode = editMode(r, d, o);
  const money = mode === 'custom' ? rupeesText(figuresOf(d, o).totalPaise)
    : mode === 'claim' && d.claim.type === 'fuel'
      ? `${d.claim.km.trim()} km (about ${rupees(fuelPreview(Number(d.claim.km), r.reimbursement?.type === 'fuel' && r.reimbursement.ratePerKm ? r.reimbursement.ratePerKm : o.reimbursement!.fuelRatePerKm))})`
      : mode === 'foreign' ? `${d.currency} ${Number(cleanMoneyText(d.foreignAmount)).toLocaleString('en-IN')}` : rupees(Number(cleanMoneyText(d.amount)));
  const who = d.supplier?.name || d.payee.name.trim() || 'nobody named yet';
  return `Save ${r.number} as ${r.credit ? `a bill of ${money}` : money} to ${who}?`;
}

// ── a paid payment's record ──────────────────────────────────────────────────

export type PaidDraft = {
  method: string; reference: string; transactionAt: string; rupees: string; accountLabel: string; removed: string[]; add: Frame[]; reason: string;
};
/** RV web's list. A payment added by hand was never paid through Razorpay. */
export const paidMethods = (r: Pick<PayDetail, 'manual'>) => [
  { value: 'bank', label: 'Bank transfer' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }, { value: 'cheque', label: 'Cheque' }, { value: 'cash', label: 'Cash' },
  ...(r.manual ? [] : [{ value: 'razorpay', label: 'Razorpay' }]), { value: 'other', label: 'Other' },
];
export const paidForeign = (r: PayDetail) => Boolean(r.currency && r.currency !== 'INR' && r.foreignAmount != null && !r.paidFrom);

export function paidDraft(r: PayDetail): PaidDraft {
  return {
    method: r.payment?.method || 'bank', reference: r.payment?.reference || '', transactionAt: r.payment?.transactionAt || r.payment?.paidAt || '',
    rupees: paidForeign(r) ? String(r.amount) : '', accountLabel: r.paidFrom?.label || '', removed: [], add: [], reason: '',
  };
}

export function paidProblem(r: PayDetail, d: PaidDraft, slip: SlipState, now = Date.now()): string {
  const was = paidDraft(r);
  const same = d.method === was.method && d.reference.trim() === was.reference && d.transactionAt === was.transactionAt && !d.removed.length && !d.add.length
    && (!paidForeign(r) || Number(cleanMoneyText(d.rupees)) === r.amount) && (!r.paidFrom || d.accountLabel.trim() === (r.paidFrom.label || ''));
  if (same) return 'Nothing to save yet: how it was paid, the reference, the date and the screenshots are the same as before.';
  if (!d.transactionAt || Number.isNaN(Date.parse(d.transactionAt))) return 'Pick the date and time the money was sent.';
  if (Date.parse(d.transactionAt) > now + 5 * 60_000) return 'The transaction time cannot be in the future.';
  if (paidForeign(r) && !isMoney(d.rupees)) return 'Enter the rupees debited as a number, e.g. 56227 or 56227.50.';
  if (d.add.length && slip === 'reading') return 'Wait a moment: the screenshot is still being read.';
  if (d.reason.trim().length < 3) return 'Say why you are changing it. It is kept in the history, and whoever raised it is told.';
  return '';
}

/** Every text field of PUT /payment-requests/:id/payment. The amount and the payee are never among them. */
export function paidFields(r: PayDetail, d: PaidDraft, slipToken: string, formKey: string): [string, string][] {
  const f: [string, string][] = [
    ['method', d.method], ['reference', d.reference.trim()], ['transactionAt', new Date(d.transactionAt).toISOString()], ['reason', d.reason.trim()], ['formKey', formKey],
  ];
  if (paidForeign(r) && Number(cleanMoneyText(d.rupees)) !== r.amount) f.push(['rupees', cleanMoneyText(d.rupees)]);
  if (r.paidFrom && d.accountLabel.trim() !== (r.paidFrom.label || '')) f.push(['accountLabel', d.accountLabel.trim()]);
  if (d.removed.length) f.push(['removeFileIds', JSON.stringify(d.removed)]);
  if (slipToken) f.push(['slipRead', slipToken]);
  return f;
}

// ── what it is linked to ─────────────────────────────────────────────────────

/** POST /payment-requests/:id/links. The task goes only when changed: the server checks the person may still see it. */
export function linksBody(r: Pick<PayDetail, 'task'>, d: { project: string; task: string; reference: string }) {
  return {
    project: d.project.trim(), reference: d.reference.trim(),
    ...(d.task.trim() !== (r.task?.code ?? '') ? { task: d.task.trim() } : {}),
  };
}
