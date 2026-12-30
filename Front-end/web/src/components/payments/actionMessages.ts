/**
 * What the money screens say once the server has saved an action. Pure functions, so
 * every sentence is tested on its own. Each is written from the record the SERVER sent
 * back: approving can also close a payment as paid, for example.
 * Never a UTR, account number or UPI ID here.
 */
import { quoted, type ActionMessageInput } from '@/components/ui/ActionMessage';
import { amountText, categoryName, rupees, type PaymentRequest } from './api';
import type { CreditEntry } from './credit';
import type { ExtraCharge } from './extras/api';

type Msg = ActionMessageInput;

const whatFor = (r: PaymentRequest) => [
  r.kind === 'supplier' ? 'Supplier payment' : categoryName(r),
  ' of ', amountText(r),
  r.payee?.name ? ` to ${r.payee.name}` : '',
  r.order?.number ? ` for order ${r.order.number}` : '',
].join('');

export type PaymentAction = 'approve' | 'decline' | 'hold' | 'release' | 'cancel' | 'pay';

export function paymentActionMessage(action: PaymentAction, r: PaymentRequest, note = ''): Msg {
  const id = `payment:${r.id}`;
  const detail = `${whatFor(r)}.`;
  const why = note.trim() ? ` Reason: ${quoted(note)}.` : '';
  const asker = r.requestedBy || 'The person who raised it';
  switch (action) {
    case 'approve':
      if (r.status === 'paid') {
        return {
          id, title: `${r.number} approved and closed as paid`, detail,
          next: r.paidAlready ? 'nothing. It was already paid, so nobody pays it again.' : 'nothing. No money needs to be sent.',
        };
      }
      return {
        id, title: `${r.number} approved`, detail,
        next: r.can?.pay ? 'pay it, then open it and choose “Record payment”.' : 'the admin pays it and records the payment.',
      };
    case 'decline':
      return { id, title: `${r.number} declined`, detail: `${detail}${why}`, next: `it will not be paid. ${asker} can see your reason on the request.` };
    case 'hold':
      return { id, title: `${r.number} put on hold`, detail: `${detail}${why}`, next: 'it cannot be paid until accounts or the admin releases the hold.' };
    case 'release':
      return { id, title: `Hold released on ${r.number}`, detail, next: 'it is approved again, and the admin can pay it.' };
    case 'cancel':
      return { id, title: `${r.number} cancelled`, detail, next: 'nobody has to approve or pay it.' };
    case 'pay':
      return { id, title: `Payment recorded for ${r.number}`, detail: `${whatFor(r)}. It now shows as paid.`, next: `${asker} can see that it is paid. The receipt is on the request.` };
  }
}

/** Where a saved request stands now. */
const standing = (r: PaymentRequest): string | undefined => ({
  submitted: 'accounts checks it and approves or declines it.',
  approved: 'the admin pays it.',
  on_hold: 'it stays on hold until accounts or the admin releases it.',
} as Partial<Record<string, string>>)[r.status];

export const paymentEditedMessage = (r: PaymentRequest): Msg => ({
  id: `payment:${r.id}`, title: `Changes saved on ${r.number}`, detail: `${whatFor(r)}. The change is in its history.`, next: standing(r),
});

export const paymentCreditMessage = (r: PaymentRequest): Msg => ({
  id: `payment:${r.id}`,
  title: r.status === 'paid' ? `${r.number} closed as paid from supplier credit` : `Supplier credit updated on ${r.number}`,
  detail: `${whatFor(r)}. The change is in its history.`,
  next: standing(r),
});

export const paymentOrderLinkMessage = (r: PaymentRequest, was: string | null): Msg => ({
  id: `payment:${r.id}`,
  title: r.order ? `${r.number} linked to order ${r.order.number}` : `${r.number} is no longer linked to an order`,
  detail: `${r.order ? 'This cost now shows on that order.' : was ? `It was removed from order ${was}.` : ''} The amount and approval did not change.`.trim(),
});

export const paymentLinksMessage = (r: PaymentRequest): Msg => ({
  id: `payment:${r.id}`,
  title: `Links saved on ${r.number}`,
  detail: `${[
    r.project ? `Project ${r.project.code}` : 'No project',
    r.task ? `task ${r.task.code}` : 'no task',
    r.reference ? `other ID ${r.reference}` : 'no other ID',
  ].join(', ')}. The amount and approval did not change.`,
});

export const movedToCourierMessage = (r: PaymentRequest, courier: string): Msg => ({
  id: `payment:${r.id}`,
  title: `${r.number} moved to ${courier || 'the courier partner'}`,
  detail: `${amountText(r)}. The amount and approval did not change.`,
  next: 'it can be paid together with their other payments.',
});

// ── Supplier credit and supplier changes ─────────────────────────────────────

export function creditActionMessage(action: 'approve' | 'decline' | 'cancel', e: CreditEntry, note = ''): Msg {
  const id = `credit:${e.id}`;
  const about = `${e.kindLabel}: ${e.amountText}, ${e.supplier.name}${e.order?.number ? `, order ${e.order.number}` : ''}.`;
  if (action === 'approve') return { id, title: `Supplier entry approved for ${e.supplier.name}`, detail: about, next: 'the supplier’s balance is updated.' };
  if (action === 'decline') {
    return { id, title: `Supplier entry declined for ${e.supplier.name}`, detail: `${about} Reason: ${quoted(note)}.`, next: 'the supplier’s balance did not change. Procurement can see your reason on the entry.' };
  }
  return { id, title: `Supplier entry cancelled for ${e.supplier.name}`, detail: about, next: 'the supplier’s balance did not change.' };
}

export function supplierChangeMessage(decision: 'approve' | 'reject', c: { orderNumber: string; itemName: string; partId: string; from: string; to: string }, note = ''): Msg {
  const id = `supplier-change:${c.partId}`;
  const change = `${c.itemName}: ${c.from || 'No supplier'} to ${c.to}.`;
  return decision === 'approve'
    ? { id, title: `Supplier change approved on order ${c.orderNumber}`, detail: change, next: `procurement continues with ${c.to}. The payment to them is approved separately.` }
    : { id, title: `Supplier change rejected on order ${c.orderNumber}`, detail: `${change} Reason: ${quoted(note)}.`, next: 'procurement sorts it out. The new supplier stays on the order until they change it.' };
}

// ── Bank transfers ───────────────────────────────────────────────────────────

type Transfer = { id: string; orderNumber: string; amount: number; customer: { name: string }; salesPerson: string; extraChargeId?: string | null; status?: string };

export function transferMessage(action: 'confirm' | 'reject' | 'edit' | 'withdraw', t: Transfer, note = ''): Msg {
  const id = `transfer:${t.id}`;
  const subject = t.extraChargeId ? 'The extra charge' : 'The order';
  const money = `${rupees(t.amount)} from ${t.customer.name || 'the customer'}`;
  const seller = t.salesPerson || 'GTM';
  switch (action) {
    case 'confirm':
      return {
        id, title: `Bank transfer confirmed for ${t.orderNumber}`, detail: `${money}. ${subject} is now paid.`,
        next: t.extraChargeId ? 'nothing more for accounts on this payment.' : 'if the order has not shipped yet, Procurement checks stock.',
      };
    case 'reject':
      return { id, title: `Bank transfer rejected for ${t.orderNumber}`, detail: `${money}. Reason: ${quoted(note)}. ${subject} is unpaid again.`, next: `${seller} checks with the customer.` };
    case 'withdraw':
      return { id, title: `Bank transfer withdrawn for ${t.orderNumber}`, detail: `${money}. ${subject} is unpaid again.`, next: 'accounts has nothing to check. Record the payment again when the customer pays.' };
    case 'edit':
      return { id, title: `Bank transfer corrected for ${t.orderNumber}`, detail: `${money}. The change and your reason are in its history.`, next: t.status === 'pending' ? 'accounts checks it in the bank.' : undefined };
  }
}

// ── Extra charges ────────────────────────────────────────────────────────────

export type ExtraAction = 'approve' | 'reject' | 'payment-link' | 'bank-transfer' | 'cancel' | 'refund' | 'edit' | 'price-change' | 'void' | 'received' | 'received-edit';

/** `x` is the extra as the server sent it back, or as it was shown when the answer carries none. */
export function extraMessage(action: ExtraAction, x: Pick<ExtraCharge, 'id' | 'orderNumber' | 'amount' | 'salesPerson' | 'refund' | 'received'>, note = ''): Msg {
  const id = `extra:${x.id}`;
  const money = rupees(x.amount);
  const on = x.orderNumber ? ` on order ${x.orderNumber}` : '';
  const why = note.trim() ? ` Reason: ${quoted(note)}.` : '';
  const seller = x.salesPerson || 'GTM';
  switch (action) {
    case 'approve':
      return { id, title: `Extra charge approved${on}`, detail: `${money}.`, next: `${seller} sends the payment link or records the customer’s bank transfer.` };
    case 'reject':
      return { id, title: `Extra charge rejected${on}`, detail: `${money}.${why}`, next: `the customer is not asked to pay it. ${seller} can see your reason.` };
    case 'payment-link':
      return { id, title: `Payment link ready${on}`, detail: `Razorpay link for ${money}. Razorpay sends it to the customer’s phone or email, if the order has one.`, next: 'you can also copy the link and share it yourself. The extra is unpaid until the customer pays.' };
    case 'bank-transfer':
      return { id, title: `Bank transfer sent to accounts${on}`, detail: `${money} for the extra charge.`, next: 'accounts checks the bank and confirms it. The extra is unpaid until then.' };
    case 'cancel':
      return { id, title: `Extra charge cancelled${on}`, detail: `${money}.`, next: 'the customer does not have to pay it.' };
    case 'refund':
      if (x.refund?.status === 'completed') return { id, title: `Refund recorded${on}`, detail: `${money} for the extra charge. The refund is complete.` };
      return { id, title: `Refund sent to Razorpay${on}`, detail: `${money} for the extra charge.`, next: 'Razorpay returns it to the customer. This page shows when it is complete.' };
    case 'edit':
      return { id, title: `Extra charge changed${on}`, detail: `It is now ${money}. The change is in its history.`, next: 'accounts checks it.' };
    case 'price-change':
      return { id, title: `Extra charge is now a price change${on}`, detail: `${money}${x.received?.item?.name ? ` on ${x.received.item.name}` : ''}. The payment and receipt did not change.` };
    case 'void':
      return { id, title: `Entry voided${on}`, detail: `${money} no longer counts.${why}` };
    case 'received':
      return { id, title: `Payment recorded${on}`, detail: `${money} the customer had already paid. It counts in the order now.`, next: 'nothing. This entry does not need approval.' };
    case 'received-edit':
      return { id, title: `Payment entry changed${on}`, detail: `It is now ${money}. The change is in its history.` };
  }
}
