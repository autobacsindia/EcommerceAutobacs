/** Pure helpers for the order screens — tested in tests/orders.test.ts. */
import type { LineStage, OrderRow } from '../api/types';
import type { OrderList } from '../api/orders';
import type { Tone } from '../ui';

/** The colour of a workflow stage — the same families as the panel's pills. */
export function stageTone(stage: LineStage | null | undefined): Tone {
  switch (stage) {
    case 'delivered':
      return 'ok';
    case 'shipped':
    case 'with_supplier':
    case 'to_ship':
    case 'own_stock':
      return 'info';
    case 'stock_check':
    case 'payment_pending':
    case 'customer_decision':
    case 'customer_payment':
    case 'preorder_wait':
    case 'accounts_approval':
      return 'warn';
    case 'cancelled':
      return 'bad';
    default:
      return 'grey';
  }
}

/** Paid / Not paid yet / Refunded… as a chip. */
export function paymentChip(o: Pick<OrderRow, 'paymentStatus' | 'bankTransferPending' | 'payLater'>): { label: string; tone: Tone } {
  if (o.bankTransferPending) return { label: 'Bank transfer to check', tone: 'warn' };
  if (o.payLater?.due) return { label: 'Pay later · not paid', tone: 'warn' };
  switch (o.paymentStatus) {
    case 'paid':
      return { label: 'Paid', tone: 'ok' };
    case 'refunded':
      return { label: 'Refunded', tone: 'grey' };
    case 'failed':
      return { label: 'Payment failed', tone: 'bad' };
    case 'expired':
      return { label: 'Link expired', tone: 'bad' };
    default:
      return { label: 'Not paid yet', tone: 'warn' };
  }
}

/**
 * Which server read opens an order from a list:
 *   paid lists → the work order (lines, parcels, tracking, history)
 *   a seller's lists → the sales order (still being sold); a paid one also
 *   shows its parcels from the work order.
 */
export function detailKind(list: OrderList): 'work' | 'sales' {
  return list === 'processing' || list === 'delivered' ? 'work' : 'sales';
}

/** "B2B" / "B2C" on a list row; '' when the server did not say. */
export function buyerTag(o: Pick<OrderRow, 'salesType' | 'buyerType'>): string {
  const type = o.salesType?.type ?? o.buyerType;
  return o.salesType?.label || (type === 'b2b' ? 'B2B' : type === 'b2c' ? 'B2C' : '');
}

/** "1 item" / "3 items" from the order's own lines. */
export function itemCount(items: { quantity: number }[]): string {
  const n = items.reduce((s, i) => s + (Number.isFinite(i.quantity) ? i.quantity : 0), 0);
  return `${n} item${n === 1 ? '' : 's'}`;
}
