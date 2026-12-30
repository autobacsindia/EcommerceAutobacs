/**
 * What the team order screen says once the server has saved an action. Pure functions,
 * written from the order the SERVER sent back: approving an out-of-stock refund can be
 * saved while Razorpay refuses the money, and the message must say exactly that.
 */
import { quoted, type ActionMessageInput } from '@/components/ui/ActionMessage';
import { rupees } from '@/components/staff/sales/types';
import { PARCEL_STEP_OPTIONS, type WorkOrder } from './types';
import { formatEtaDay } from './ParcelEta';

type Body = Record<string, unknown>;
type Cancellation = WorkOrder['cancellations'][number];
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

const parcelOf = (o: WorkOrder, id: unknown) => (o.parcels ?? []).find((p) => p.id === id);

/** What became of the money: sent, on its way, or not sent. */
function refundMessage(o: WorkOrder, c: Cancellation | undefined, name: string): ActionMessageInput {
  const id = `order-refund:${o.id}:${c?.id ?? name}`;
  const what = `${c?.refundAmount != null ? `${rupees(c.refundAmount)} for ` : ''}${name}`;
  const on = `for order ${o.orderNumber}`;
  if (c?.refundStatus === 'completed') return { id, title: `Refund sent ${on}`, detail: `${what}. The refund is complete.` };
  if (c?.refundStatus === 'processing') {
    return { id, title: `Refund sent to Razorpay ${on}`, detail: `${what}.`, next: 'Razorpay returns it to the customer. This order shows when it is complete.' };
  }
  if (c?.refundStatus !== 'failed' && c?.refundStatus !== 'pending') {
    return { id, title: `Refund approved ${on}`, detail: `${what}.`, next: 'see Refunds on this order for where the money is.' };
  }
  return {
    id, tone: 'warning', title: `Refund approved, but the money has not gone out ${on}`,
    detail: `${what}.${c?.refundFailure ? ` ${c.refundFailure.replace(/\.?$/, '.')}` : ''}`,
    next: 'open Refunds on this order and send it again.',
  };
}

export function workActionMessage(path: string, body: Body, before: WorkOrder | undefined, o: WorkOrder): ActionMessageInput | null {
  const order = `order ${o.orderNumber}`;
  const line = /^\/lines\/([^/]+)\/(stock|undo-stock|decision|undo-decision|refund)$/.exec(path);
  if (line) {
    const [, itemId, action] = line;
    const name = (o.lines ?? []).find((l) => l.itemId === itemId)?.name || 'Item';
    const msg = (title: string, detail: string, next?: string): ActionMessageInput => ({ id: `order-line:${o.id}:${itemId}`, title, detail, next });
    if (action === 'stock') {
      if (body.stock === 'in_stock') return msg(`${name} is in stock`, `Saved on ${order}.`, 'procurement requests the supplier payment for it.');
      if (body.stock === 'own_stock') return msg(`${name} ships from our warehouse`, `Saved on ${order}. No supplier payment is needed.`, 'procurement dispatches it.');
      return msg(`${name} marked out of stock`, `Saved on ${order}. Nothing is refunded yet.`, 'the sales team asks the customer to wait or take a refund.');
    }
    if (action === 'undo-stock') return msg(`Stock decision undone for ${name}`, `It is back in New Order on ${order}.`, 'procurement checks the stock again.');
    if (action === 'undo-decision') return msg(`Customer’s decision undone for ${name}`, `Saved on ${order}.`, 'record it again when the customer decides.');
    if (action === 'decision') {
      return body.decision === 'wait'
        ? msg(`Customer will wait for ${name}`, `Saved on ${order}.`, 'procurement checks the stock again.')
        : msg(`Refund requested for ${name}`, `Saved on ${order}. Nothing is refunded yet.`, 'accounts approves it or sends it back.');
    }
    if (!body.approve) return msg(`Refund for ${name} sent back to sales`, `On ${order}. Reason: ${quoted(text(body.note))}. Nothing was refunded.`, 'the sales team speaks to the customer again.');
    const known = new Set((before?.cancellations ?? []).map((c) => c.id));
    return refundMessage(o, (o.cancellations ?? []).find((c) => !known.has(c.id)), name);
  }

  const refund = /^\/refunds\/([^/]+)\/(send|mark-not-refunded)$/.exec(path);
  if (refund) {
    const c = (o.cancellations ?? []).find((x) => x.id === refund[1]);
    const name = (c?.items ?? []).map((i) => i.name).join(', ') || 'the cancelled item';
    if (refund[2] === 'send') return refundMessage(o, c, name);
    return {
      id: `order-refund:${o.id}:${refund[1]}`, title: `Marked as not refunded on ${order}`,
      detail: `${c?.refundAmount != null ? `${rupees(c.refundAmount)} for ` : ''}${name}. Reason: ${quoted(text(body.reason))}.`,
      next: 'this refund is still owed to the customer.',
    };
  }

  const step = /^\/parcels\/([^/]+)\/steps$/.exec(path);
  const parcelId = step ? step[1] : body.shipmentId;
  const p = parcelOf(o, parcelId);
  const parcel = `Parcel${p ? ` ${p.sequence}` : ''} of ${order}`;
  const id = `parcel:${o.id}:${String(parcelId)}`;
  if (step) {
    const told = body.status === 'out_for_delivery' || body.status === 'delivery_failed';
    return {
      id, title: `${parcel}: ${PARCEL_STEP_OPTIONS.find((s) => s.value === body.status)?.label ?? 'updated'}`,
      detail: `${text(body.note) ? `Note: ${quoted(text(body.note))}. ` : ''}The customer sees this on their order page${told ? ', and gets a message about it' : ''}.`,
    };
  }
  if (path === '/delivered') return { id, title: `${parcel} delivered`, detail: 'The customer gets the delivered email.' };
  if (path === '/undo-delivered') {
    return { id, title: `${parcel} is back in transit`, detail: 'The customer keeps the email they already got.', next: 'operations marks it delivered when it really arrives.' };
  }
  return null;
}

/** The parcel(s) this dispatch added. */
export function dispatchedMessage(before: WorkOrder | undefined, o: WorkOrder): ActionMessageInput {
  const known = new Set((before?.parcels ?? []).map((p) => p.id));
  const p = (o.parcels ?? []).find((x) => !known.has(x.id));
  const items = (p?.items ?? []).map((i) => `${i.name} × ${i.quantity}`).join(', ');
  const courier = [p?.courier, p?.trackingNumber && `tracking number ${p.trackingNumber}`].filter(Boolean).join(', ');
  return {
    id: `parcel:${o.id}:${p?.id ?? 'new'}`, title: `Parcel${p ? ` ${p.sequence}` : ''} dispatched for order ${o.orderNumber}`,
    detail: `${[items, courier].filter(Boolean).join('. ')}${items || courier ? '. ' : ''}The customer gets the shipped email.`,
    next: 'operations follows the delivery.',
  };
}

export function parcelEditedMessage(o: WorkOrder, parcelId: string): ActionMessageInput {
  const p = parcelOf(o, parcelId);
  return {
    id: `parcel:${o.id}:${parcelId}`, title: `Dispatch details saved for parcel${p ? ` ${p.sequence}` : ''} of order ${o.orderNumber}`,
    detail: `Courier: ${p?.courier || 'not known yet'}. Tracking number: ${p?.trackingNumber || 'not known yet'}. The customer is emailed if what they see has changed.`,
  };
}

export function etaMessage(o: WorkOrder, parcelId: string, date: string, previous: string): ActionMessageInput {
  const p = parcelOf(o, parcelId);
  return {
    id: `parcel:${o.id}:${parcelId}`, title: `Expected delivery date saved for parcel${p ? ` ${p.sequence}` : ''} of order ${o.orderNumber}`,
    detail: `${previous ? `${formatEtaDay(previous)} to ${formatEtaDay(date)}` : formatEtaDay(date)}.${previous && date > previous ? ' The customer is told if this is later than they already know.' : ''}`,
    next: 'team chat reminds you on that morning if it is still in transit.',
  };
}

/** Suppliers on one item. `path` is what was sent after …/parts. */
export function supplierPartMessage(path: string, body: Body, order: WorkOrder, itemId: string, itemName: string): ActionMessageInput {
  const id = `supplier-part:${order.id}:${itemId}`;
  const on = `${itemName}, order ${order.orderNumber}`;
  const parts = (order.lines ?? []).find((l) => l.itemId === itemId)?.supplierParts ?? [];
  const partId = path.split('/')[1];
  const part = parts.find((p) => p.id === partId);
  const supplier = text(body.supplierName) || part?.supplierName || 'the supplier';
  const what = text(body.what) ? ` for ${text(body.what)}` : '';
  if (path === '') return { id, title: `${supplier} added as a supplier`, detail: `${on}${what ? `, ${what.trim()}` : ''}.`, next: 'request the payment to them when you are ready.' };
  if (path.endsWith('/change')) {
    return {
      id, title: `Supplier changed to ${supplier}`, detail: `${on}. Before: ${part?.supplierName || 'no supplier'}.`,
      next: 'accounts reviews the change. The payment to the new supplier needs its own approval.',
    };
  }
  if (path.endsWith('/review')) {
    return body.decision === 'approve'
      ? { id, title: 'Supplier change approved', detail: `${on}.`, next: 'procurement continues with the new supplier.' }
      : { id, title: 'Supplier change rejected', detail: `${on}. Reason: ${quoted(text(body.note))}.`, next: 'procurement sorts it out. The new supplier stays on the order until they change it.' };
  }
  if (path.endsWith('/remove')) return { id, title: `${part?.supplierName || 'Supplier'} removed from this item`, detail: `${on}. It stays in the history.` };
  return { id, title: 'Supplier part changed', detail: `${on}: ${[text(body.what), supplier].filter(Boolean).join(' from ')}.` };
}
