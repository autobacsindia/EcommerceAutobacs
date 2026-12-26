/**
 * B2B / B2C approvals and "ship before payment" (RV web components/payments/payLater).
 * Pure, tested. Who, when and which orders is the server's; these only decide what to
 * ask for and which part of its answer to show.
 */
import type { PayLaterState, SalesTypeInfo } from '../api/queues';

export type SalesTypeView = 'check' | 'b2b_unpaid' | 'approved';
export type PayLaterTab = SalesTypeView | 'due' | 'paid';

/** RV web's tabs, in its order. */
export const PAY_LATER_TABS: { value: PayLaterTab; label: string }[] = [
  { value: 'check', label: 'B2B / B2C to approve' },
  { value: 'b2b_unpaid', label: 'Not paid yet' },
  { value: 'approved', label: 'Approved, change type' },
  { value: 'due', label: 'Pay later, still owed' },
  { value: 'paid', label: 'Paid after dispatch' },
];
export const isTypeView = (t: PayLaterTab): t is SalesTypeView => t === 'check' || t === 'b2b_unpaid' || t === 'approved';
export const tabOf = (v: unknown): PayLaterTab => PAY_LATER_TABS.find((t) => t.value === v)?.value ?? 'check';

export const VIEW_HINT: Record<SalesTypeView, string> = {
  check: 'GTM marked these orders B2B (business, B2B item prices) or B2C (retail, offers allowed). Check the reason and approve with a note.',
  b2b_unpaid: 'Approved orders that are not paid yet. Accounts or the admin can let one ship before payment, with a reason.',
  approved: 'Every approved order, newest first. Approved the wrong type? Change it here with a reason. Every change is kept.',
};

/** The server's reason and note length (3 to 300). */
export const NOTE_MAX = 300;
export const noteReady = (note: string) => note.trim().length >= 3;

export type BuyerDraft = { legalName: string; gstin: string; addressLine1: string; city: string; postalCode: string };
export const BLANK_BUYER: BuyerDraft = { legalName: '', gstin: '', addressLine1: '', city: '', postalCode: '' };

/** What is still missing before the type can be changed; '' = ready. */
export function typeChangeProblem(to: 'b2b' | 'b2c', reason: string, b: BuyerDraft): string {
  if (to === 'b2b') {
    if (b.legalName.trim().length < 2) return 'Enter the company name.';
    if (b.gstin.trim().length !== 15) return 'The GSTIN has 15 letters and numbers.';
    if (!b.addressLine1.trim() || !b.city.trim()) return 'Enter the billing address and city.';
    if (!/^\d{6}$/.test(b.postalCode)) return 'The PIN code has 6 digits.';
  }
  return noteReady(reason) ? '' : 'Say why you are changing it.';
}

export function typeChangeBody(to: 'b2b' | 'b2c', reason: string, b: BuyerDraft) {
  return {
    to, reason: reason.trim(),
    ...(to === 'b2b' ? { buyer: { legalName: b.legalName.trim(), gstin: b.gstin.trim().toUpperCase(), billingAddress: { addressLine1: b.addressLine1.trim(), city: b.city.trim(), postalCode: b.postalCode.trim() } } } : {}),
  };
}

const who = (name: string | undefined | null, role?: string) => name || (role === 'admin' ? 'the admin' : 'accounts');
/** Where accounts' check stands, in one line; null on orders made before the check existed. */
export function checkLine(info: SalesTypeInfo, when: (iso: string) => string): string | null {
  const c = info.check;
  if (!c) return null;
  if (c.status === 'pending') return `Waiting for accounts to approve ${info.label}.`;
  return `${c.changes?.length ? 'First approved' : `${info.label} approved`} by ${who(c.byName, c.role)}${c.at ? ` on ${when(c.at)}` : ''}${c.note ? `: “${c.note}”` : ''}`;
}

/** The due date and reminders of an order that shipped before payment. */
export function payLaterLine(p: PayLaterState, day: (iso: string) => string): string | null {
  if (!p.due) return null;
  const late = p.overdueDays > 0 ? `, ${p.overdueDays} day${p.overdueDays === 1 ? '' : 's'} late` : '';
  const due = p.dueAt ? `Pay by ${day(p.dueAt)}${late}.` : 'The due date starts when the parcel is sent.';
  return p.reminders > 0 ? `${due} Reminded ${p.reminders} time${p.reminders === 1 ? '' : 's'}.` : due;
}

/** No payment link went out, and why. */
export const linkBlockedText = (code: string | null | undefined): string | null => (!code ? null
  : code === 'part_cancelled' ? 'Part of this order was cancelled, so no link went out for the old total. Settle the amount with the customer.'
    : 'No payment link went out. Check this order.');

/** Colour for the label the server sends (RV web payLaterTone). */
export function payLaterTone(label: string): 'bad' | 'ok' | 'grey' | 'warn' {
  if (/overdue/i.test(label)) return 'bad';
  if (/^Paid/.test(label)) return 'ok';
  return /closed/i.test(label) ? 'grey' : 'warn';
}
