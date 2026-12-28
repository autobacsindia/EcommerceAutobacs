/**
 * Pure reads of Order.productChanges — no I/O, integer paise.
 *
 * "Current amount" of a line is never stored. It is what the line was charged at, plus
 * the price changes the customer paid for it, less the money sent back on it. A change
 * compares the new product with THAT figure, so changing a changed product again works.
 */
import { linePricesWithExtras } from './extraCharge.js';
import { committedCorrections } from './priceCorrection.js';
import { variantDisplayName } from './orderLines.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const toPaise = (rupees) => Math.round((Number(rupees) || 0) * 100);
const wholePaise = (n) => Math.max(0, Math.floor(Number(n) || 0));

/** The changes that still stand (one taken back is kept, but counts for nothing). */
export const activeChanges = (order) => (order?.productChanges || []).filter((c) => !c.undoneAt);

/** What the line was charged at, in paise: its own snapshot, nothing added or sent back. */
export const lineValuePaise = (item) => toPaise(item?.price) * Math.max(1, Number(item?.quantity) || 1);

/** What the line comes to today, in paise. */
export function currentLinePaise(order, item, extras = []) {
  const changed = linePricesWithExtras(order, extras).get(idOf(item._id));
  const charged = changed ? toPaise(changed.total) : lineValuePaise(item);
  const sentBack = committedCorrections(order)
    .filter((c) => idOf(c.lineId) === idOf(item._id))
    .reduce((sum, c) => sum + wholePaise(c.amountPaise), 0);
  return Math.max(0, charged - sentBack);
}

/**
 * Unit price for a line of `quantity` that must still come to `valuePaise`. Rounded
 * down: a line never reads as more than the customer was charged for it.
 */
export const unitPriceFor = (valuePaise, quantity) => Math.floor(wholePaise(valuePaise) / Math.max(1, quantity)) / 100;

/** Was this supplier payment made for a product that has since been changed on `itemId`? */
export const isSupersededFor = (order, request, itemId) => activeChanges(order)
  .some((c) => idOf(c.lineId) === idOf(itemId) && (c.supplierRequests || []).some((id) => idOf(id) === idOf(request?._id)));

/** … on any of the items the payment covers. */
export const isSuperseded = (order, request) => (request?.itemIds || []).some((id) => isSupersededFor(order, request, id));

export const snapshotName = (s) => (s ? variantDisplayName(s.name, s.variantLabel) : '');

/** What a customer may know about it: the two names and the day. No staff, reasons or files. */
export const customerProductChanges = (order) => activeChanges(order).map((c) => ({
  lineId: idOf(c.lineId), from: snapshotName(c.from), to: snapshotName(c.to), at: c.at,
}));
