/** "Add a payment already made" (accounts and the admin): RV web's AddManualPayment. Collects what was typed; the server checks every figure and refuses a UTR already used. Pure; tested. */
import type { Frame } from '../api/types';
import { cleanMoneyText, isMoney } from './payEdit';
import type { SlipState } from './payProof';

/** Never Razorpay: it records its own payments. */
export const MANUAL_METHODS = [
  { value: 'bank', label: 'Bank transfer' }, { value: 'upi', label: 'UPI' }, { value: 'cheque', label: 'Cheque' }, { value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }, { value: 'other', label: 'Other' },
] as const;
export const COURIER_TEAMS = ['procurement', 'operations'];
export const NEEDS_REFERENCE = ['bank', 'upi', 'cheque'];

type Ref = { id: string; name: string };
export type ManualDraft = {
  team: string; category: string; amount: string; method: string; reference: string; transactionAt: string; toCourier: boolean; courier: Ref | null; supplier: Ref | null; payeeName: string;
  order: { id: string; number: string } | null; related: string; paidFrom: string; paidBy: string; note: string; files: Frame[];
};
export const manualDraft = (now: string): ManualDraft => ({
  team: 'operations', category: '', amount: '', method: 'bank', reference: '', transactionAt: now, toCourier: false, courier: null, supplier: null, payeeName: '', order: null, related: '', paidFrom: '', paidBy: '', note: '', files: [],
});
export const forCourier = (d: ManualDraft) => d.toCourier && COURIER_TEAMS.includes(d.team);
export const manualPayee = (d: ManualDraft) => (forCourier(d) ? d.courier?.name : d.supplier?.name || d.payeeName.trim()) || '';

export function manualProblem(d: ManualDraft, slip: SlipState, now = Date.now()): string {
  if (!isMoney(d.amount)) return 'Enter the amount in ₹ as a number, e.g. 12500.';
  if (!d.transactionAt || Number.isNaN(Date.parse(d.transactionAt))) return 'Pick the date and time it was paid.';
  if (Date.parse(d.transactionAt) > now + 5 * 60_000) return 'The payment time cannot be in the future.';
  if (NEEDS_REFERENCE.includes(d.method) && !d.reference.trim()) return d.method === 'cheque' ? 'Enter the cheque number.' : 'Enter the UTR or transaction ID.';
  if (forCourier(d) ? !d.courier : !manualPayee(d)) return forCourier(d) ? 'Choose the courier partner from the list.' : 'Say who was paid.';
  if (!forCourier(d) && !d.category) return 'Choose what it was for.';
  if (!d.files.length && d.note.trim().length < 5) return 'No screenshot? Say why (for example: paid in cash) and what it was for.';
  if (d.files.length && slip === 'reading') return 'Wait a moment: the screenshot is still being read.';
  return '';
}

export function manualFields(d: ManualDraft, slipToken: string, clientId: string): [string, string][] {
  const courier = forCourier(d);
  const f: [string, string][] = [['clientId', clientId], ['team', d.team]];
  if (!courier) f.push(['category', d.category]);
  f.push(['amount', cleanMoneyText(d.amount)], ['method', d.method], ['reference', d.reference.trim()], ['transactionAt', new Date(d.transactionAt).toISOString()]);
  f.push(courier ? ['courierPartnerId', d.courier!.id] : d.supplier ? ['supplierId', d.supplier.id] : ['payee', JSON.stringify({ name: d.payeeName.trim() })]);
  if (d.order) f.push(['orderId', d.order.id]);
  if (d.related.trim()) f.push(['relatedPayment', d.related.trim()]);
  f.push(['paidFrom', d.paidFrom.trim()], ['paidBy', d.paidBy.trim()], ['description', d.note.trim()]);
  if (slipToken) f.push(['slipRead', slipToken]);
  return f;
}
