/**
 * An order's money in RV web's words (components/staff/work/OrderMoney, OrderNetSummary,
 * WorkOrderPanel). Read only: every figure is the server's own, laid out here and never
 * added, split or worked out. Tested in tests/orderFacts.test.ts.
 */
import type { OrderNet, WorkCollection, WorkMoney, WorkMoneyLine, WorkOrder } from '../api/types';
import { rupees } from './format';

export type MoneyRow = { label: string; value: string; strong?: boolean };
export const NO_PRICE = 'Price not saved';
const amount = (n: number | null | undefined) => (n == null ? NO_PRICE : rupees(n));

/** The order's totals, top to bottom, as the customer was charged. */
export function moneyRows(m: WorkMoney, itemCount: number): MoneyRow[] {
  const rows: MoneyRow[] = [{ label: `Items (${itemCount})`, value: amount(m.subtotal) }];
  if (m.discount > 0) {
    rows.push({ label: m.couponCode ? `Discount (${m.couponCode})` : 'Discount', value: `−${rupees(m.discount)}` });
    if (m.itemsPaid != null) rows.push({ label: 'Items after discount', value: rupees(m.itemsPaid) });
    if (m.rounding != null && m.rounding > 0) rows.push({ label: 'Paise rounding', value: rupees(m.rounding) });
  }
  rows.push({ label: 'Delivery', value: m.shipping > 0 ? rupees(m.shipping) : 'Free' });
  if (m.priceChange) {
    rows.push(
      { label: 'Order total at checkout', value: amount(m.total) },
      { label: 'Price change paid after ordering', value: `+${rupees(m.priceChange.priceChange)}` },
      { label: 'Order total', value: rupees(m.priceChange.total), strong: true },
    );
  } else rows.push({ label: 'Order total', value: amount(m.total), strong: true });
  const gst = m.priceChange ? m.priceChange.tax : m.tax;
  if (gst > 0) rows.push({ label: 'Includes GST of', value: rupees(gst) });
  if (m.gatewayOffer) {
    rows.push({ label: `Bank offer at payment${m.gatewayOffer.name ? ` (${m.gatewayOffer.name})` : ''}`, value: `−${rupees(m.gatewayOffer.discount)}` });
    if (m.gatewayOffer.amountPaid != null) rows.push({ label: 'Customer paid', value: rupees(m.gatewayOffer.amountPaid), strong: true });
  }
  return rows;
}

/** What to look at before trusting the sum; '' when the items and the order agree. */
export function moneyWarning(m: WorkMoney): string {
  if (m.itemsTotal == null) return 'Some items on this older order have no saved price, so the items cannot be added up.';
  if (m.subtotal != null && m.itemsTotal !== m.subtotal) return `The items add up to ${rupees(m.itemsTotal)}, but the order's items amount is ${rupees(m.subtotal)}.`;
  return '';
}

/** One item's price, a line per fact: its price, its discount share, its price change, the GST inside. */
export function linePriceTexts(l: WorkMoneyLine): string[] {
  if (l.price == null) return [NO_PRICE];
  const out = [`${rupees(l.price)} × ${l.quantity} = ${amount(l.lineTotal)}${l.listPrice != null ? ` (listed at ${rupees(l.listPrice)})` : ''}`];
  if (l.discountShare != null && l.discountShare > 0 && l.paid != null) out.push(`Discount share −${rupees(l.discountShare)}, after discount ${rupees(l.paid)}`);
  if (l.priceChange) {
    // The server sends the two GST parts apart; they are shown apart, not added here.
    out.push(`+ ${rupees(l.priceChange.added)} price change = ${rupees(l.priceChange.total)}`);
    if (l.gst) out.push(`Includes GST of ${rupees(l.gst)} on the first price`);
    if (l.priceChange.gst > 0) out.push(`Includes GST of ${rupees(l.priceChange.gst)} on the price change`);
  } else if (l.gst != null && l.gst > 0) out.push(`Includes GST of ${rupees(l.gst)}`);
  return out;
}

/** What is to collect and what is still due. Never calls an unpaid order paid. */
export function collectionText(o: Pick<WorkOrder, 'totalAmount' | 'paymentStatus'> & { collection?: WorkCollection | null }): { text: string; due: boolean } {
  const c = o.collection;
  const extra = c ? c.otherExtrasAdded ?? c.extrasAdded : 0;
  if (c && (extra > 0 || (c.priceChange ?? 0) > 0)) {
    const due = c.balanceDue > 0;
    const sum = extra > 0
      ? `${rupees(c.orderTotalNow ?? c.orderTotal)} order + ${rupees(extra)} extra = ${rupees(c.totalToCollect)}`
      : `${rupees(c.totalToCollect)} (incl. ${rupees(c.priceChange)} price change)`;
    return { text: `${sum} · ${due ? `${rupees(c.balanceDue)} still due` : 'all paid'}`, due };
  }
  const paid = o.paymentStatus === 'paid' || o.paymentStatus === 'refunded';
  return { text: `${rupees(o.totalAmount)} ${paid ? 'paid' : '· not paid yet'}`, due: !paid };
}

/** Money sent back and what the order came to. [] on an ordinary order. */
export function netRows(net: OrderNet | null | undefined): MoneyRow[] {
  if (!net || !(net.sentBack > 0)) return [];
  const rows: MoneyRow[] = [];
  if (netCorrections(net).length) rows.push({ label: 'Price corrections sent back', value: `−${rupees(net.corrections)}` });
  if (net.refunded > 0) rows.push({ label: 'Refunded', value: `−${rupees(net.refunded)}` });
  rows.push({ label: net.fullyRefunded ? 'Final amount paid (fully refunded)' : 'Final amount paid', value: rupees(net.finalAmount), strong: true });
  return rows;
}

/** Each correction with the product it was for ('' for a delivery fee). */
export const netCorrections = (net: OrderNet) => [
  ...net.lines.flatMap((l) => l.corrections.map((c) => ({ ...c, item: l.name }))),
  ...(net.feeCorrections ?? []).map((c) => ({ ...c, item: '' })),
];

/** The summary PDF exists once the order was paid (it is not a tax invoice). */
export const hasSummaryPdf = (o: { paymentStatus: string }) => o.paymentStatus === 'paid' || o.paymentStatus === 'refunded';
