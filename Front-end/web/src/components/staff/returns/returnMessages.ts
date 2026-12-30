/**
 * What the Returns screens say once the server has saved a step. Pure functions.
 * `r` is the return as the server sent it back, so "cancelled after 2 failed pickups"
 * and "goes to the supplier" are what really happened.
 * Never a UTR or bank detail here.
 */
import { quoted, type ActionMessageInput } from '@/components/ui/ActionMessage';
import { rupees } from '@/components/staff/sales/types';
import { richTextToPlain } from '@/lib/richText';
import { SETTLEMENT_LABEL, type ReturnDetail } from './types';

type Body = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? richTextToPlain(v).trim() : '');
/** The server emails the customer's website account; a guest has none. */
const EMAILED = 'The customer gets an email if they have a website account.';

export function returnActionMessage(path: string, body: Body, r: ReturnDetail): ActionMessageInput | null {
  const msg = (title: string, detail?: string, next?: string): ActionMessageInput => ({ id: `return:${r.id}`, title, detail, next });
  const ref = `return ${r.ref}`;
  const toSupplier = r.destination === 'supplier';
  const supplier = r.supplierName || 'the supplier';
  const items = (r.items ?? []).map((i) => i.name).join(', ');
  const onOrder = `${items || 'The item'}${r.orderNumber ? `, order ${r.orderNumber}` : ''}.`;

  switch (path) {
    case '/review':
      return body.decision === 'reject'
        ? msg(`Return ${r.ref} rejected`, `${onOrder} Reason: ${quoted(text(body.rejectionReason))}. ${EMAILED}`)
        : msg(`Return ${r.ref} approved`, `${onOrder} It goes ${toSupplier ? `straight to ${supplier}` : 'to our warehouse'}. ${EMAILED}`,
          toSupplier ? 'procurement arranges the pickup.' : 'operations books the pickup.');
    case '/pickup':
      return msg(`Pickup saved for ${ref}`, `${text(body.provider)}, tracking number ${text(body.trackingNumber)}. ${EMAILED}`,
        toSupplier ? `procurement marks it when ${supplier} has it.` : 'operations marks it received when it reaches our warehouse.');
    case '/dropped-at-store':
      return msg(`Return ${r.ref} is at our store`, onOrder, 'operations inspects the item.');
    case '/received':
      return toSupplier
        ? msg(`Return ${r.ref} reached ${supplier}`, onOrder, 'procurement records what the supplier found.')
        : msg(`Return ${r.ref} received at our warehouse`, onOrder, 'operations inspects the item.');
    case '/pickup-failed':
      return r.status === 'cancelled'
        ? msg(`Return ${r.ref} cancelled after ${r.pickupAttempts} failed pickups`, `Reason: ${quoted(text(body.note))}. ${EMAILED}`)
        : msg(`Failed pickup recorded for ${ref}`, `Attempt ${r.pickupAttempts}. Reason: ${quoted(text(body.note))}.`,
          `${toSupplier ? 'procurement' : 'operations'} arranges the pickup again. A second failure cancels the return.`);
    case '/supplier-check':
      return msg(`Supplier’s check saved for ${ref}`, `${supplier} says the item ${body.passed ? 'passed' : 'failed'}: ${quoted(text(body.notes))}.`,
        'operations confirms the result. Nothing is refunded before that.');
    case '/inspection':
      return body.passed
        ? msg(`Return ${r.ref} passed inspection`, `${onOrder} The customer has not been paid yet.`, 'accounts sends the refund.')
        : msg(`Return ${r.ref} failed inspection`, `There is no refund. Reason: ${quoted(text(body.notes))}. ${EMAILED}`,
          body.failAction === 'hold' ? 'the item is held for 30 days, then disposed of.' : 'the item goes back to the customer at their cost.');
    case '/claims':
      return msg(`Supplier claim opened for ${ref}`, `With ${text(body.supplierName)}. The customer’s refund does not wait for it.`, 'procurement records the supplier’s answer.');
  }

  const claim = /^\/claims\/([^/]+)\/(answer|ship-back|settlement|received)$/.exec(path);
  if (!claim) return null;
  const c = (r.supplierClaims ?? []).find((x) => x._id === claim[1]);
  const who = c?.supplierName || 'The supplier';
  const kind = c?.settlement?.kind ?? (typeof body.kind === 'string' ? body.kind : null);
  const promised = `${SETTLEMENT_LABEL[kind ?? ''] ?? 'Settlement'}${c?.settlement?.amountPaise ? ` of ${rupees(c.settlement.amountPaise / 100)}` : ''}`;
  switch (claim[2]) {
    case 'answer':
      return body.accepted
        ? msg(`${who} accepted the claim for ${ref}`, body.reference ? `Their reference: ${text(body.reference)}.` : undefined, 'procurement records what they promise to give us.')
        : msg(`${who} rejected the claim for ${ref}`, `Reason: ${quoted(text(body.note))}.${c?.loss?.recorded ? ' It is recorded as a loss.' : ''} The customer’s refund does not change.`);
    case 'ship-back':
      return msg(`Item sent back to ${who} for ${ref}`, `${text(body.courier)}, tracking number ${text(body.trackingNumber)}.`);
    case 'settlement':
      return msg(`Promise from ${who} saved for ${ref}`, `${promised}. We have not received it yet.`,
        kind === 'free_replacement' ? 'procurement confirms it when the replacement arrives.' : 'accounts confirms it when the money arrives.');
    default:
      return msg(`Settlement from ${who} confirmed for ${ref}`, `${promised}, received. This claim is closed.`);
  }
}

export function returnEditedMessage(r: ReturnDetail, changed: string[]): ActionMessageInput {
  return {
    id: `return:${r.id}`, title: `Changes saved on return ${r.ref}`,
    detail: `Changed: ${changed.join(', ') || 'details'}.`,
  };
}
