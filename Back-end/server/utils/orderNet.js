/**
 * What an order comes to AFTER money was sent back — the one figure every screen,
 * list and report shows as the order's final amount.
 *
 *   order total (snapshot, never rewritten)
 *   + price changes the customer paid afterwards (the caller's figure, when it has one)
 *   − price corrections   money sent back on a live order (Order.priceCorrections,
 *                         approved or paid — the same states refundMathService counts)
 *   − refunds completed   line cancellations, returns, a whole-order refund
 *   = final amount
 *
 * Example: ₹11,950 order, ₹800 sent back for a missed offer on one product →
 * `{ orderTotal: 11950, corrections: 800, sentBack: 800, finalAmount: 11150 }` and that
 * product's line carries `reduced: 800`.
 *
 * Pure, integer paise inside, rupees out. Derived every time from the order's own
 * records: nothing here is stored, and nothing comes from the client.
 *
 * RETURNS. A return's refund lives on the ReturnRequest. A caller that has the order's
 * returns passes them (`returns`) and gets the exact sum. A list page that has only the
 * order row passes nothing, and the figure falls back to the copy a return refund leaves
 * on `order.refundDetails` (notes "Return <id>") — exact for an order with one refunded
 * return, and the LATEST return only for the rare order with several. The detail page is
 * always exact.
 */
import { CORRECTION_REASONS, CORRECTION_STATUS } from '../config/priceCorrection.js';
import { committedCorrections, isFeeCorrection } from './priceCorrection.js';

const toPaise = (rupees) => Math.round((Number(rupees) || 0) * 100);
const fromPaise = (paise) => Math.round(paise) / 100;
const wholePaise = (n) => Math.max(0, Math.floor(Number(n) || 0));
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const isReturnMirror = (rd) => typeof rd?.notes === 'string' && rd.notes.startsWith('Return ');

/** Refunds that have actually gone back (status completed), in paise. Corrections apart. */
export function completedRefundsPaise(order, returns) {
  let paise = 0;
  for (const c of order?.cancellations || []) {
    if (c?.refund?.status === 'completed') paise += wholePaise(c.refund.amountPaise);
  }
  const rd = order?.refundDetails;
  const mirror = isReturnMirror(rd);
  if (Array.isArray(returns)) {
    for (const r of returns) {
      if (r?.refund?.status === 'completed') paise += Math.max(0, toPaise(r.refund.finalAmount));
    }
    if (rd?.status === 'completed' && !mirror) paise += Math.max(0, toPaise(rd.amount));
  } else if (rd?.status === 'completed') {
    // No returns in hand: the mirror stands in for the return it copies (see the header).
    paise += Math.max(0, toPaise(rd.amount));
  }
  return paise;
}

/** The customer-safe form of one correction: no staff names, no internal notes. */
const correctionRow = (c) => ({
  id: idOf(c._id),
  amount: fromPaise(wholePaise(c.amountPaise)),
  reason: c.reason || 'other',
  reasonLabel: CORRECTION_REASONS[c.reason] || CORRECTION_REASONS.other,
  status: c.status,
  paid: c.status === CORRECTION_STATUS.PAID,
  paidAt: c.paidAt || null,
});

/**
 * @param {object} order
 * @param {object} [options]
 * @param {Array}  [options.returns]     the order's ReturnRequests, when the caller has them
 * @param {number} [options.priceChange] rupees the customer paid on top later (price
 *                                       changes — utils/extraCharge.js orderCollection)
 * @returns {null | {
 *   orderTotal:number, priceChange:number, corrections:number, correctionsPaid:number,
 *   correctionsOwed:number, refunded:number, sentBack:number, finalAmount:number,
 *   fullyRefunded:boolean, lines:Array, feeCorrections:Array }}
 *   `null` when no money went back — an ordinary order's response is unchanged.
 */
export function orderNet(order, { returns, priceChange = 0 } = {}) {
  if (!order) return null;
  const committed = committedCorrections(order);
  const total = toPaise(order.totalAmount) + Math.max(0, toPaise(priceChange));
  const fullyRefunded = order.paymentStatus === 'refunded';

  const correctionsPaise = committed.reduce((s, c) => s + wholePaise(c.amountPaise), 0);
  const paidPaise = committed.filter((c) => c.status === CORRECTION_STATUS.PAID)
    .reduce((s, c) => s + wholePaise(c.amountPaise), 0);
  // Never more than the order came to. A fully refunded order comes to nothing, whatever
  // its older records carry (a legacy refund with no amount on it).
  const corrections = Math.min(correctionsPaise, total);
  const refunded = fullyRefunded
    ? total - corrections
    : Math.min(completedRefundsPaise(order, returns), total - corrections);
  const sentBack = corrections + refunded;
  if (sentBack <= 0) return null;

  const byLine = new Map();
  for (const c of committed) {
    if (isFeeCorrection(c)) continue; // delivery fees: `feeCorrections` below, not a product line
    const key = idOf(c.lineId);
    if (!key) continue;
    if (!byLine.has(key)) byLine.set(key, { reduced: 0, name: c.lineName || '', corrections: [] });
    const row = byLine.get(key);
    row.reduced += wholePaise(c.amountPaise);
    row.corrections.push(correctionRow(c));
  }
  const lines = [];
  for (const [lineId, row] of byLine) {
    const item = (order.items || []).find((it) => idOf(it._id) === lineId);
    const quantity = Math.max(1, Number(item?.quantity) || 1);
    const original = item ? toPaise(item.price) * quantity : null;
    lines.push({
      lineId,
      name: item?.name || row.name,
      // The line as the order recorded it, and after the money sent back for it. A price
      // change the customer PAID on this line is added by the screen (priceUpdate.lines).
      original: original == null ? null : fromPaise(original),
      reduced: fromPaise(row.reduced),
      total: original == null ? null : fromPaise(Math.max(0, original - row.reduced)),
      corrections: row.corrections,
    });
  }

  return {
    orderTotal: fromPaise(toPaise(order.totalAmount)),
    priceChange: fromPaise(Math.max(0, toPaise(priceChange))),
    corrections: fromPaise(corrections),
    correctionsPaid: fromPaise(Math.min(paidPaise, corrections)),
    // Approved, money not sent yet: already off the final amount, shown as "on its way".
    correctionsOwed: fromPaise(corrections - Math.min(paidPaise, corrections)),
    refunded: fromPaise(refunded),
    sentBack: fromPaise(sentBack),
    finalAmount: fromPaise(total - sentBack),
    fullyRefunded,
    lines,
    // Money sent back from the order's delivery fees (no product line).
    feeCorrections: committed.filter(isFeeCorrection).map(correctionRow),
  };
}

/**
 * A response copy of an order row for someone who is NOT staff: the raw corrections
 * (staff names, internal notes, bank references) are dropped; `net` carries what they
 * may see.
 */
export function withoutRawCorrections(order) {
  if (!order || !('priceCorrections' in order)) return order;
  const { priceCorrections: _raw, ...rest } = order;
  return rest;
}

export default { orderNet, completedRefundsPaise, withoutRawCorrections };
