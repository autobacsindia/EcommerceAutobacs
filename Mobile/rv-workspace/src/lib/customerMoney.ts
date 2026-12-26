/** All payments (Procurement head, view only): RV web's filters and words. Pure, tested. Every figure is the server's. */
import type { MoneyRow, MoneyView, OrderMoney } from '../api/customerMoney';

export type AllView = 'out' | MoneyView;
export const ALL_VIEWS: { value: AllView; label: string }[] = [
  { value: 'out', label: 'Paid by us' }, { value: 'received', label: 'Received' }, { value: 'refunds', label: 'Refunds' },
];
/** The first of each list is what the tab opens on. */
export const ALL_STATUSES: Record<AllView, { value: string; label: string }[]> = {
  out: [
    { value: 'all', label: 'All' }, { value: 'to_approve', label: 'Waiting for accounts' }, { value: 'to_pay', label: 'With admin to pay' }, { value: 'on_hold', label: 'On hold' },
    { value: 'paid', label: 'Paid' }, { value: 'declined', label: 'Declined' }, { value: 'cancelled', label: 'Cancelled' },
  ],
  received: [
    { value: 'paid', label: 'Paid' }, { value: 'checking', label: 'Accounts checking the bank' }, { value: 'waiting', label: 'Not paid yet' }, { value: 'failed', label: 'Failed or left' },
    { value: 'refunded', label: 'Refunded' }, { value: 'all', label: 'All' },
  ],
  refunds: [
    { value: 'all', label: 'All' }, { value: 'pending', label: 'To be refunded' }, { value: 'processing', label: 'Being sent' }, { value: 'completed', label: 'Refunded' }, { value: 'failed', label: 'Failed' },
  ],
};

export function moneyTone(status: string): 'ok' | 'bad' | 'grey' | 'warn' {
  if (['paid', 'completed', 'confirmed'].includes(status)) return 'ok';
  if (['failed', 'expired', 'cancelled', 'declined', 'rejected', 'withdrawn'].includes(status)) return 'bad';
  return status === 'refunded' ? 'grey' : 'warn';
}

const joined = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');
export function moneyLine(r: MoneyRow, view: MoneyView, day: (iso: string) => string): string {
  const ref = r.reference && `Ref ${r.reference}`;
  if (view === 'refunds') return joined(r.items?.join(', '), r.at && `Asked ${day(r.at)}`, r.method, ref);
  return joined(r.paidAt ? `Paid ${day(r.paidAt)}` : r.placedAt && `Ordered ${day(r.placedAt)}`, r.method, ref, r.confirmedBy && `Checked by ${r.confirmedBy}`);
}

/** The totals worth a line: the order total and what came in always, the rest when there is any. */
export function moneyTotals(m: OrderMoney['money']): [string, number][] {
  const all: [string, number][] = [
    ['Order total', m.orderTotal], ['Extra charges paid', m.extrasPaid], ['Received', m.received], ['Still to collect', m.toCollect], ['Refund being sent', m.refundInProgress], ['Refunded', m.refunded],
  ];
  return all.filter(([label, n]) => n > 0 || label === 'Order total' || label === 'Received');
}

const PAYMENT_STATUS: Record<string, string> = {
  completed: 'Paid', pending: 'Waiting', processing: 'Waiting', failed: 'Failed', refunded: 'Refunded', cancelled: 'Cancelled', confirmed: 'Confirmed', rejected: 'Rejected', withdrawn: 'Withdrawn',
};
const METHOD: Record<string, string> = {
  credit_card: 'Credit card', debit_card: 'Debit card', upi: 'UPI', net_banking: 'Net banking', wallet: 'Wallet', cod: 'Cash on delivery', emi: 'EMI', other: 'Other',
};
export const paymentStatusWord = (s: string) => PAYMENT_STATUS[s] ?? s;
export const methodWord = (m: string) => METHOD[m] ?? m;
