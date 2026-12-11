/**
 * Extra charges: the pure rules. No database, so every rule is directly testable.
 * Money is added in integer paise; rupees only at the edges.
 */
import { STAFF_TEAMS, canSell } from '../config/staff.js';
import { CLOSED_ORDER_STATUSES, RECEIVED_PURPOSES } from '../config/extraCharges.js';

export const toPaise = (rupees) => Math.round(Number(rupees) * 100);
export const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);

const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const onTeam = (u, team) => isActiveStaff(u) && u.staff.team === team;
export const isAdmin = (u) => u?.role === 'admin';
export const isSalesHead = (u) => onTeam(u, STAFF_TEAMS.SALES) && u.staff.isHead === true;
/** Accounts decides; the admin too. */
export const mayDecide = (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS);
export const seesAllExtras = (u) => mayDecide(u) || isSalesHead(u);
export const isMarketingHead = (u) => onTeam(u, STAFF_TEAMS.MARKETING) && u.staff.isHead === true;
/**
 * Records, edits and voids money the customer already paid outside the website: the
 * admin, the Marketing head and Accounts (owner, 2026-12-04; was admin + Marketing head).
 */
export const mayRecordReceived = (u) => mayDecide(u) || isMarketingHead(u);
/** Sees every "money already received" entry and the summary: admin, Accounts, the Marketing team. */
export const seesReceived = (u) => mayDecide(u) || onTeam(u, STAFF_TEAMS.MARKETING);
/** May read the extras on one order (GTM's own orders are checked by the caller). */
export const seesOrderExtras = (u) => seesAllExtras(u) || onTeam(u, STAFF_TEAMS.PROCUREMENT) || onTeam(u, STAFF_TEAMS.OPERATIONS)
  || onTeam(u, STAFF_TEAMS.MARKETING);
export const isReceivedOutside = (extra) => extra?.paidVia === 'received_outside';
/**
 * Carries the "received" details: an entry recorded as money already received, or a
 * paid extra charge staff turned into a price change (owner, 2026-12-05: the customer
 * had already paid, but it was entered with "Add extra charge"). Such a charge keeps its
 * own paidVia (bank transfer / Razorpay), so its refund still goes the way it came.
 */
export const hasReceivedDetails = (extra) => isReceivedOutside(extra) || !!extra?.received;
/** The purpose rules of a received entry (an entry saved before purposes existed is product money). */
export const purposeOf = (extra) => RECEIVED_PURPOSES[extra?.received?.purpose] || RECEIVED_PURPOSES.product;

/** GST inside a GST-inclusive amount, in paise: 500 at 18% → { taxable: 42373, gst: 7627 }. */
export function gstSplitPaise(amountPaise, rate) {
  const total = Math.round(Number(amountPaise) || 0);
  if (!(rate > 0)) return { taxable: total, gst: 0 };
  const taxable = Math.round(total / (1 + rate));
  return { taxable, gst: total - taxable };
}

/**
 * The order's product lines at today's price: each line's own snapshot plus the price
 * changes the customer paid for it (owner, 2026-12-04: "the product amount should show
 * the new amount"). The order itself is never rewritten — this is derived, every time,
 * from the order snapshot + the kept price-change entries. Pure; paise inside.
 *
 * A price change names its line (`received.item.lineId`). An older entry with no line
 * is spread over the lines by value, the same way the margin does.
 *
 * @returns {Map<string, { original:number, added:number, total:number, unitPrice:number, changes:Array }>}
 *          keyed by line id; only lines that changed are present.
 */
export function linePricesWithExtras(order, extras = []) {
  const lines = (order?.items || []).map((it) => ({
    id: idOf(it._id), qty: Math.max(1, Number(it.quantity) || 1), value: toPaise(Number(it.price) || 0) * Math.max(1, Number(it.quantity) || 1),
  })).filter((l) => l.id);
  const out = new Map();
  if (!lines.length) return out;
  const add = (line, paise, e) => {
    if (!out.has(line.id)) out.set(line.id, { line, added: 0, changes: [] });
    const row = out.get(line.id);
    row.added += paise;
    row.changes.push({ id: idOf(e._id), amount: paise / 100, on: e.received?.on || e.paidAt || null, reference: e.received?.reference || '' });
  };
  for (const e of extras) {
    if (!isPriceChange(e) || !isKeptEntry(e)) continue;
    const paise = toPaise(e.amount);
    const named = e.received?.item?.lineId ? lines.find((l) => l.id === idOf(e.received.item.lineId)) : null;
    if (named) { add(named, paise, e); continue; }
    if (lines.length === 1) { add(lines[0], paise, e); continue; }
    // No line named (entry from before lines were picked): share by value, remainder to the last.
    const total = lines.reduce((s, l) => s + l.value, 0) || lines.length;
    let left = paise;
    lines.forEach((l, i) => {
      const part = i === lines.length - 1 ? left : Math.round((paise * (l.value || 1)) / total);
      left -= part;
      if (part) add(l, part, e);
    });
  }
  const result = new Map();
  for (const [id, { line, added, changes }] of out) {
    const total = line.value + added;
    result.set(id, {
      original: line.value / 100, added: added / 100, total: total / 100, unitPrice: Math.round(total / line.qty) / 100, changes,
    });
  }
  return result;
}

/** The plain-JSON form an order response carries: `[{ lineId, original, added, total, unitPrice, changes }]`. */
export const priceChangesOf = (order, extras = []) => [...linePricesWithExtras(order, extras)]
  .map(([lineId, v]) => ({ lineId, ...v }));

/** A "price change" entry: money received outside the website for a product (not a charge). */
export function isPriceChange(e) { return hasReceivedDetails(e) && purposeOf(e).margin; }

/**
 * The order as it stands after price changes, for every screen and the order summary
 * (owner, 2026-12-04: "match that amount to the actual amount"). Null when the order
 * has none — then nothing on the page changes. GST is the GST inside each price change
 * (18% of the new amount's difference), added to the order's own GST snapshot.
 *
 * @param {number} subtotalBeforeTax the order's own "Subtotal (before GST)" figure
 */
export function priceUpdateOf(order, extras = [], subtotalBeforeTax = null) {
  const kept = extras.filter((e) => isPriceChange(e) && isKeptEntry(e));
  if (!kept.length) return null;
  const added = kept.reduce((s, e) => s + toPaise(e.amount), 0);
  const gst = kept.reduce((s, e) => s + toPaise(e.received?.gst || 0), 0);
  const taxable = added - gst;
  return {
    lines: priceChangesOf(order, kept),
    added: added / 100,
    taxable: taxable / 100,
    gst: gst / 100,
    subtotalBeforeTax: subtotalBeforeTax == null ? null : (toPaise(subtotalBeforeTax) + taxable) / 100,
    tax: (toPaise(order?.tax || 0) + gst) / 100,
    totalAmount: (toPaise(order?.totalAmount || 0) + added) / 100,
  };
}

/**
 * A DISPLAY COPY of the order with its price changes in (the order summary PDF):
 * changed lines carry the new unit price and `lineTotal`; subtotal, tax and total move
 * by the same amounts. The stored order is never touched. Returns the order itself
 * when it has no price change.
 */
export function orderAtCurrentPrice(order, extras = []) {
  const update = priceUpdateOf(order, extras);
  if (!update) return order;
  const byLine = new Map(update.lines.map((l) => [l.lineId, l]));
  const plain = typeof order.toObject === 'function' ? order.toObject() : order;
  return {
    ...plain,
    items: (plain.items || []).map((it) => {
      const l = byLine.get(idOf(it._id));
      return l ? { ...it, price: l.unitPrice, lineTotal: l.total } : it;
    }),
    subtotal: (toPaise(plain.subtotal || 0) + toPaise(update.added)) / 100,
    tax: update.tax,
    totalAmount: update.totalAmount,
  };
}

/** Still counts (paid, not voided, not refunded — a failed refund is still held). */
export const isKeptEntry = (e) => e?.status === 'paid' && (!e.refund || e.refund.status === 'failed');

/**
 * The order's GST with its kept extras (owner's example: ₹1,999 + ₹500 product money =
 * ₹2,499, GST ₹381.20 = ₹304.93 on the order + ₹76.27 on the extra). The order's own
 * figure is its snapshot (`order.tax`); only product money adds GST.
 */
export function gstWithExtras(order, extras = []) {
  const extraGst = extras.filter((e) => hasReceivedDetails(e) && isKeptEntry(e))
    .reduce((s, e) => s + Math.round((Number(e.received?.gst) || 0) * 100), 0);
  const original = Math.round((Number(order?.tax) || 0) * 100);
  return { original: original / 100, extras: extraGst / 100, total: (original + extraGst) / 100 };
}

/**
 * The order's total with its kept price changes, and the GST inside it — the figures
 * every order screen and list shows (Fathima, Accounts head, 2026-12-11: "15000 + 5000 =
 * 20000, in the order total and the GST"). Voided and refunded price changes drop out
 * (isKeptEntry). Other extra charges are NOT in here: they stay apart, as before.
 * Pure; the order snapshot is never rewritten.
 */
export function orderTotalWithPriceChanges(order, extras = []) {
  const kept = extras.filter((e) => isPriceChange(e) && isKeptEntry(e));
  const added = kept.reduce((s, e) => s + toPaise(e.amount), 0);
  const gst = kept.reduce((s, e) => s + toPaise(e.received?.gst || 0), 0);
  const original = toPaise(order?.totalAmount || 0);
  const originalTax = toPaise(order?.tax || 0);
  return {
    originalTotal: original / 100,
    originalTax: originalTax / 100,
    priceChange: added / 100,
    priceChangeGst: gst / 100,
    total: (original + added) / 100,
    tax: (originalTax + gst) / 100,
  };
}

/** Product money received on the order (GST included), in paise — what the margin adds to the sale. */
export const productReceivedPaise = (extras = []) => extras
  .filter((e) => isPriceChange(e) && isKeptEntry(e))
  .reduce((s, e) => s + toPaise(e.amount), 0);
/**
 * The same money, by product line: a price change that names its line goes to that
 * line; an older entry with no line is `spread` over the lines by value. Paise.
 * @returns {{ byLine: Map<string, number>, spread: number }}
 */
export function productReceivedByLine(extras = []) {
  const byLine = new Map();
  let spread = 0;
  for (const e of extras) {
    if (!isPriceChange(e) || !isKeptEntry(e)) continue;
    const line = idOf(e.received?.item?.lineId);
    if (line) byLine.set(line, (byLine.get(line) || 0) + toPaise(e.amount));
    else spread += toPaise(e.amount);
  }
  return { byLine, spread };
}

/** The seller on this order, the GTM head, or the admin. */
export const sellsThisOrder = (u, salesUser) => isAdmin(u) || isSalesHead(u)
  || (canSell(u) && !!salesUser && idOf(salesUser) === idOf(u?._id));

export const isOrderClosed = (order) => CLOSED_ORDER_STATUSES.includes(order?.status);

const UNPAID = ['awaiting_accounts', 'approved'];
export const isUnpaid = (extra) => UNPAID.includes(extra?.status);

export function liveLink(extra, now = Date.now()) {
  return (extra?.links || []).find((l) => l.status === 'pending' && new Date(l.expiresAt).getTime() > now) || null;
}

/** Plain-English state, the same on every screen. */
export function statusLabel(extra, now = Date.now()) {
  const refund = extra?.refund?.status;
  if (refund === 'due') return 'Refund due';
  if (refund === 'processing') return 'Refund in progress';
  if (refund === 'completed') return 'Refunded';
  if (refund === 'failed') return 'Refund failed';
  switch (extra?.status) {
    case 'awaiting_accounts': return 'Waiting for Accounts';
    case 'rejected': return 'Rejected by Accounts';
    case 'cancelled': return 'Cancelled';
    case 'voided': return 'Voided — entry was wrong';
    case 'paid': return isReceivedOutside(extra) ? 'Received outside the website' : 'Paid';
    case 'approved':
      if (extra.bankTransferPendingAt) return 'Bank transfer waiting for Accounts';
      if (liveLink(extra, now)) return 'Payment link sent — waiting for customer';
      if ((extra.links || []).some((l) => l.status === 'pending' || l.status === 'expired')) return 'Payment link expired';
      return 'Approved — ask the customer to pay';
    default: return '';
  }
}

/** The money an extra still represents: paid and not refunded (a failed refund is still held). */
export function isKept(extra) {
  return extra?.status === 'paid' && (!extra.refund || extra.refund.status === 'failed');
}

/**
 * The server's sum for one order. `order.totalAmount` is the untouched original;
 * unpaid, rejected and cancelled extras add nothing.
 */
export function extraTotals(order, extras = []) {
  let paid = 0; let refunded = 0; let waiting = 0; let refundDue = 0;
  for (const e of extras) {
    const p = toPaise(e.amount);
    if (e.status === 'paid') {
      paid += p;
      if (e.refund?.status === 'completed') refunded += p;
      else if (e.refund) refundDue += p;
    } else if (e.status === 'approved') {
      waiting += p;
    }
  }
  const original = toPaise(order?.totalAmount || 0);
  return {
    original: original / 100,
    extrasPaid: paid / 100,
    extrasRefunded: refunded / 100,
    extrasRefundDue: refundDue / 100,
    extrasWaiting: waiting / 100,
    finalAmount: (original + paid) / 100,
  };
}

/**
 * The money to collect on one order, the SAME everywhere it is shown (order page
 * header, lists, the Admin overview). All arithmetic in paise.
 *
 *   original order (snapshot, never rewritten)
 *   − card offer Razorpay gave at checkout (the customer owed less)
 *   + extras Accounts approved (paid or still to pay)
 *   = total to collect
 *   paid so far = the order's own payment + paid extras
 *   balance due = what is still owed (0 once the order is closed)
 *
 * Extras still waiting for Accounts are not owed yet: reported apart, never added.
 * A refunded extra stays in both totals (it WAS collected); the refund is its own figure.
 */
export function orderCollection(order, extras = []) {
  const totals = extraTotals(order, extras);
  const original = toPaise(order?.totalAmount || 0);
  const offer = toPaise(order?.gatewayOffer?.discount || 0);
  const extrasPaid = toPaise(totals.extrasPaid);
  const extrasUnpaid = toPaise(totals.extrasWaiting);
  const awaitingAccounts = extras.filter((e) => e.status === 'awaiting_accounts').reduce((s, e) => s + toPaise(e.amount), 0);
  const fullyPaid = ['paid', 'refunded'].includes(order?.paymentStatus) || Boolean(order?.paidAt);
  const partsPaid = (order?.paymentParts || []).filter((p) => p.status === 'paid').reduce((s, p) => s + toPaise(p.amount), 0);
  const orderDue = Math.max(0, original - offer);
  const orderPaid = fullyPaid ? orderDue : Math.min(orderDue, partsPaid);
  const totalToCollect = orderDue + extrasPaid + extrasUnpaid;
  const paidSoFar = orderPaid + extrasPaid;
  // Price changes are part of the order's price now (shown on the product line), so
  // the screens show them inside the order total and apart from other extras. The
  // figures above are unchanged: these three only split what is already counted.
  // A voided or refunded price change is no longer part of the order's price (owner,
  // 2026-12-11), the same rule as the order page and the summary (priceUpdateOf).
  const paidPriceChange = extras.filter((e) => isPriceChange(e) && e.status === 'paid').reduce((s, e) => s + toPaise(e.amount), 0);
  const priceChange = productReceivedPaise(extras);
  return {
    orderTotal: original / 100,
    priceChange: priceChange / 100,
    orderTotalNow: (original + priceChange) / 100,
    otherExtrasAdded: (extrasPaid + extrasUnpaid - paidPriceChange) / 100,
    gatewayOffer: offer / 100,
    extrasAdded: (extrasPaid + extrasUnpaid) / 100,
    extrasPaid: extrasPaid / 100,
    extrasUnpaid: extrasUnpaid / 100,
    extrasAwaitingAccounts: awaitingAccounts / 100,
    totalToCollect: totalToCollect / 100,
    orderPaid: orderPaid / 100,
    paidSoFar: paidSoFar / 100,
    // A closed order owes nothing: its unpaid extras are cancelled by closeExtrasForOrder.
    balanceDue: isOrderClosed(order) ? 0 : Math.max(0, totalToCollect - paidSoFar) / 100,
  };
}

/**
 * The short form a list row carries. `null` when the order has no live extras, so
 * a row for an ordinary order is exactly what it was before.
 */
export function rowExtras(order, extras = []) {
  if (!extras.some((e) => ['approved', 'paid', 'awaiting_accounts'].includes(e.status))) return null;
  const c = orderCollection(order, extras);
  return {
    added: c.extrasAdded,
    paid: c.extrasPaid,
    unpaid: c.extrasUnpaid,
    awaitingAccounts: c.extrasAwaitingAccounts,
    totalToCollect: c.totalToCollect,
    balanceDue: c.balanceDue,
  };
}

/** Group extra rows by order id (a list page reads them in one query). */
export function groupByOrder(extras = []) {
  const m = new Map();
  for (const e of extras) {
    const k = idOf(e.order);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(e);
  }
  return m;
}

/** What a customer may see: no staff names or notes, and nothing before Accounts approved. */
export function customerView(extra, now = Date.now()) {
  const link = extra.status === 'approved' ? liveLink(extra, now) : null;
  return {
    id: idOf(extra._id),
    sequence: extra.sequence,
    amount: extra.amount,
    reason: extra.reason,
    status: extra.status,
    statusLabel: extra.status === 'approved' ? 'Waiting for your payment'
      : extra.status === 'paid' && !extra.refund ? 'Paid' : statusLabel(extra, now),
    payUrl: link?.url || null,
    payBy: link?.expiresAt || null,
    paidAt: extra.paidAt || null,
    hasReceipt: extra.status === 'paid',
    refundStatus: extra.refund?.status || null,
  };
}

/** Adds paid extras to a revenue-by-period series; a period with only extras gets a row with 0 orders. */
export function mergeRevenueSeries(series, extraBuckets = []) {
  const byBucket = new Map(series.map((row) => [new Date(row.bucket).getTime(), { ...row }]));
  for (const b of extraBuckets) {
    const key = new Date(b._id).getTime();
    const row = byBucket.get(key) || { bucket: b._id, revenue: 0, orders: 0, aov: 0 };
    row.revenue = (toPaise(row.revenue) + toPaise(b.total)) / 100;
    row.aov = row.orders > 0 ? Math.round((row.revenue / row.orders) * 100) / 100 : 0;
    byBucket.set(key, row);
  }
  return [...byBucket.values()].sort((a, b) => new Date(a.bucket) - new Date(b.bucket));
}

export const VISIBLE_TO_CUSTOMER = Object.freeze(['approved', 'paid']);
