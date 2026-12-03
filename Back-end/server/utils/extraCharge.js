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
/** Records money the customer already paid outside the website: the admin and the Marketing head (owner, 2026-12-03). */
export const mayRecordReceived = (u) => isAdmin(u) || isMarketingHead(u);
/** Sees every "money already received" entry and the summary: admin, Accounts, the Marketing team. */
export const seesReceived = (u) => mayDecide(u) || onTeam(u, STAFF_TEAMS.MARKETING);
/** May read the extras on one order (GTM's own orders are checked by the caller). */
export const seesOrderExtras = (u) => seesAllExtras(u) || onTeam(u, STAFF_TEAMS.PROCUREMENT) || onTeam(u, STAFF_TEAMS.OPERATIONS)
  || onTeam(u, STAFF_TEAMS.MARKETING);
export const isReceivedOutside = (extra) => extra?.paidVia === 'received_outside';
/** The purpose rules of a received entry (an entry saved before purposes existed is product money). */
export const purposeOf = (extra) => RECEIVED_PURPOSES[extra?.received?.purpose] || RECEIVED_PURPOSES.product;

/** GST inside a GST-inclusive amount, in paise: 500 at 18% → { taxable: 42373, gst: 7627 }. */
export function gstSplitPaise(amountPaise, rate) {
  const total = Math.round(Number(amountPaise) || 0);
  if (!(rate > 0)) return { taxable: total, gst: 0 };
  const taxable = Math.round(total / (1 + rate));
  return { taxable, gst: total - taxable };
}

/** Still counts (paid, not voided, not refunded — a failed refund is still held). */
export const isKeptEntry = (e) => e?.status === 'paid' && (!e.refund || e.refund.status === 'failed');

/**
 * The order's GST with its kept extras (owner's example: ₹1,999 + ₹500 product money =
 * ₹2,499, GST ₹381.20 = ₹304.93 on the order + ₹76.27 on the extra). The order's own
 * figure is its snapshot (`order.tax`); only product money adds GST.
 */
export function gstWithExtras(order, extras = []) {
  const extraGst = extras.filter((e) => isReceivedOutside(e) && isKeptEntry(e))
    .reduce((s, e) => s + Math.round((Number(e.received?.gst) || 0) * 100), 0);
  const original = Math.round((Number(order?.tax) || 0) * 100);
  return { original: original / 100, extras: extraGst / 100, total: (original + extraGst) / 100 };
}

/** Product money received on the order (GST included), in paise — what the margin adds to the sale. */
export const productReceivedPaise = (extras = []) => extras
  .filter((e) => isReceivedOutside(e) && isKeptEntry(e) && purposeOf(e).margin)
  .reduce((s, e) => s + toPaise(e.amount), 0);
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
  return {
    orderTotal: original / 100,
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
