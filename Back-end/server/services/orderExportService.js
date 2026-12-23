/**
 * Order export — every order in a date range, one row each, as CSV or Excel.
 *
 * Built for the report Operations sends the CEO ("every order from 2 Nov to 2 Dec,
 * ordered → paid → dispatched → delivered, with refunds, returns, corrections and
 * extras"), and offered on every staff orders list.
 *
 * What must hold:
 *   - WHO sees WHAT is the list's own rule, not a new one. Admin and Marketing see
 *     every order (their Orders screen); Accounts, Procurement, Operations and the
 *     GTM head see the paid team orders (the shared "Order processing" list); a GTM
 *     seller sees their own sales orders. HR, Developer and customers get 403. The
 *     GSTIN goes only to the people that list already shows it to.
 *   - MONEY is the order's SNAPSHOT — the price, tax, discount and fees written on
 *     the order when it was placed, and the refund / extra / correction records as
 *     they stand. Nothing is recomputed from today's catalogue. Refunds from the
 *     three places they live (whole order, cancelled lines, returns) are shown side
 *     by side, never added together, so nothing can be double-counted.
 *   - MEMORY stays flat: one MongoDB cursor in creation order, read in batches of
 *     BATCH_SIZE with `.lean()` and a projection; each batch's related records are
 *     fetched with one query per collection, written out, and dropped. No skip.
 *   - DATES are IST days: "to 2 Dec" means up to 23:59:59.999 IST on 2 Dec. The
 *     range is capped at MAX_RANGE_DAYS.
 */

import repo from '../repositories/orderExportRepository.js';
import AppError from '../utils/AppError.js';
import { STAFF_TEAMS, canSell } from '../config/staff.js';
import { istStartOfDay, istEndOfDay } from '../utils/datetime.js';
import { customerOrderRef } from '../utils/invoiceFormat.js';
import { publicEmail } from '../utils/customerContact.js';
import { isB2B } from '../utils/salesType.js';
import { payLaterLabel } from '../utils/payLater.js';
import { paidOrdersFilter, payLaterOrdersFilter, paymentGroupFor } from '../utils/teamOrderPayment.js';
import { readListFilters, orderQueryFor, withCustomerIds } from '../utils/orderListFilters.js';
import { and, plainQuery } from '../utils/listQuery.js';
import { PAID_ORDER_STAGES } from './salesOrderService.js';
import { CSV_BOM, csvHeader, csvLine } from '../utils/spreadsheetCells.js';
import { createXlsxStream } from '../utils/xlsxStreamWriter.js';

export const MAX_RANGE_DAYS = 366;
export const BATCH_SIZE = 200;
export const EXPORT_FORMATS = Object.freeze(['csv', 'xlsx']);

const fail = (message, status, code) => {
  const err = new AppError(message, status, { expose: true });
  if (code) err.code = code;
  return err;
};

// ── Who may export what ──────────────────────────────────────────────────────

const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const onTeam = (u, team) => isActiveStaff(u) && u.staff.team === team;
const isSalesHead = (u) => onTeam(u, STAFF_TEAMS.SALES) && u.staff.isHead === true;

const PAID = Object.freeze({ $in: ['paid', 'refunded'] });

/*
  Each scope is one or two BRANCHES — disjoint filters, each read on a named index
  that already returns it in date order. Measured (tests/orderExport.test.js): left
  to itself, MongoDB's trial run picks `status_1` / `paymentStatus_1` and then sorts
  every matching order in memory — whole documents, since the projection comes
  after the sort — and an $or cannot be hinted at all. So the paid list's two
  halves are read separately and merged by date in code. Every index named here is
  already in the schema; none is new.
*/
const branch = (filter, hint) => Object.freeze({ filter, hint });

/** Admin / Marketing: every order. `status $in every status` matches all and lets { status, createdAt } serve it. */
const ALL_ORDERS = () => [branch({ status: { $in: repo.orderStatuses() } }, 'status_1_createdAt_-1')];

/**
 * The paid-order list's own scope (salesOrderService.listPaidSalesOrders): paid or
 * refunded, and either a GTM order or one that entered the team workflow. The
 * second half leaves GTM orders out, so an order in both halves is listed once.
 */
const PAID_TEAM_ORDERS = () => [
  branch({ salesUser: { $type: 'objectId' }, paymentStatus: PAID }, 'staff_sales_by_payment'),
  branch({ 'workflow.enteredAt': { $type: 'date' }, salesUser: { $not: { $type: 'objectId' } }, paymentStatus: PAID }, 'team_workflow_paid'),
];

/** A seller's own orders; `$type` alongside the id is what lets the partial index serve it. */
const OWN_ORDERS = (actor) => [branch({ salesUser: { $eq: actor._id, $type: 'objectId' } }, 'salesUser_1_createdAt_-1__id_-1')];

/**
 * @returns {{ name: 'all'|'paid'|'own', branches: Array<{filter: object, hint: string}>, seesGst: boolean }}
 * @throws 403 for anyone whose panel has no orders list
 */
export function exportScopeFor(actor) {
  if (actor?.role === 'admin') return { name: 'all', branches: ALL_ORDERS(), seesGst: true };
  // Marketing: the view-only Orders screen (canViewAllOrders) — every order, as the admin sees it.
  if (onTeam(actor, STAFF_TEAMS.MARKETING)) return { name: 'all', branches: ALL_ORDERS(), seesGst: true };
  if (onTeam(actor, STAFF_TEAMS.ACCOUNTS) || isSalesHead(actor)) {
    return { name: 'paid', branches: PAID_TEAM_ORDERS(), seesGst: true };
  }
  // Procurement and Operations read the same list with the GSTIN blanked.
  if (onTeam(actor, STAFF_TEAMS.PROCUREMENT) || onTeam(actor, STAFF_TEAMS.OPERATIONS)) {
    return { name: 'paid', branches: PAID_TEAM_ORDERS(), seesGst: false };
  }
  if (isActiveStaff(actor) && canSell(actor)) return { name: 'own', branches: OWN_ORDERS(actor), seesGst: true };
  throw fail('Your panel has no order list to export.', 403);
}

// ── The date range (IST days) ────────────────────────────────────────────────

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** A real calendar date in YYYY-MM-DD (2026-02-30 is not). */
const isRealDate = (ymd) => YMD.test(ymd) && new Date(`${ymd}T00:00:00Z`).toISOString().slice(0, 10) === ymd;

/**
 * @returns {{ start: Date, end: Date, from: string, to: string, days: number }}
 * @throws 400 with a plain-English message
 */
export function parseExportRange({ from, to } = {}) {
  const f = String(from ?? '').trim();
  const t = String(to ?? '').trim();
  if (!f || !t) throw fail('Choose a From and a To date.', 400);
  if (!isRealDate(f) || !isRealDate(t)) throw fail('Dates must be real days, written YYYY-MM-DD.', 400);
  const start = istStartOfDay(f);
  const end = istEndOfDay(t);
  if (start > end) throw fail('The From date is after the To date.', 400);
  const days = Math.round((istStartOfDay(t) - start) / DAY_MS) + 1;
  if (days > MAX_RANGE_DAYS) {
    throw fail(`That is ${days} days. Export at most ${MAX_RANGE_DAYS} days at a time — split it into smaller ranges.`, 400);
  }
  return { start, end, from: f, to: t, days };
}

export function parseExportFormat(value) {
  const fmt = String(value ?? 'csv').trim().toLowerCase();
  if (!EXPORT_FORMATS.includes(fmt)) throw fail('Format must be csv or xlsx.', 400);
  return fmt;
}

// ── The query ────────────────────────────────────────────────────────────────

/** The scope's branches, each narrowed to the IST date range. */
export function exportQuery(scope, range) {
  const createdAt = { $gte: range.start, $lte: range.end };
  return scope.branches.map((b) => ({ filter: { ...b.filter, createdAt }, hint: b.hint }));
}

/**
 * "The orders on this list": the same orders Order processing / Delivered shows with
 * these filters (salesOrderService.listPaidSalesOrders), in this date range. The dates
 * mean what they mean on that list — the day the order was paid, or placed while it is
 * still unpaid — so the file and the screen agree.
 */
export async function exportListQuery(actor, scope, range, params = {}) {
  if (scope.name === 'own' || (scope.name === 'all' && actor?.role !== 'admin')) {
    throw fail('Your panel does not have this list.', 403);
  }
  const { stage, payment, q, source, min, max } = plainQuery(params);
  const f = await withCustomerIds(readListFilters({ q, source, min, max }), repo.customerIds);
  const statuses = PAID_ORDER_STAGES[stage];
  const narrowed = [
    { listDate: { $gte: range.start, $lte: range.end } },
    statuses ? { status: { $in: statuses } } : null,
    orderQueryFor(f),
  ];
  const group = paymentGroupFor(actor, payment);
  const read = (filter, hint) => ({ filter: and(filter, ...narrowed), hint, sortBy: 'listDate' });
  return [
    // Disjoint, like PAID_TEAM_ORDERS: an order is written once.
    ...(group === 'pay_later' ? [] : [
      read(and({ salesUser: { $type: 'objectId' } }, paidOrdersFilter()), 'staff_sales_by_payment_list_date'),
      read(and({ 'workflow.enteredAt': { $type: 'date' }, salesUser: { $not: { $type: 'objectId' } } }, paidOrdersFilter()), 'team_workflow_paid_list_date'),
    ]),
    ...(group === 'paid' ? [] : [read(payLaterOrdersFilter(), 'order_pay_later')]),
  ];
}

const ORDER_FIELDS = [
  'user', 'guestEmail', 'source', 'wpId', 'salesUser', 'createdAt', 'paidAt', 'listDate', 'status', 'paymentStatus',
  'payLater.approvedAt', 'payLater.dispatchedAt', 'payLater.dueAt',
  'items._id', 'items.name', 'items.variantLabel', 'items.quantity', 'items.price', 'items.listPrice', 'items.custom',
  'shippingAddress.fullName', 'shippingAddress.phone', 'shippingAddress.city', 'shippingAddress.state', 'shippingAddress.postalCode',
  'buyer.type', 'buyer.legalName', 'buyer.gstin',
  'subtotal', 'discount', 'couponCode', 'couponDiscount', 'karmaDiscount', 'salesDiscount.percent', 'salesDiscount.amount',
  'tax', 'shippingCost', 'deliveryFees.total', 'deliveryFees.offer', 'totalAmount', 'gatewayOffer.discount', 'gatewayOffer.amountPaid',
  'payment', 'razorpayOrderId', 'paymentVerification.source', 'paymentVerification.reference', 'offlinePayment.method', 'offlinePayment.reference',
  'shipments.createdAt', 'shipments.shippedAt', 'shipments.deliveredAt', 'shipments.status', 'shipments.trackingNumber', 'shipments.carrier.name',
  'trackingNumber', 'carrier.name', 'deliveredAt', 'cancelledAt', 'cancellationReason',
  'statusHistory.status', 'statusHistory.timestamp',
  'cancellations.sequence', 'cancellations.cancelledAt', 'cancellations.reason', 'cancellations.refund.amountPaise', 'cancellations.refund.status',
  'priceCorrections.sequence', 'priceCorrections.amountPaise', 'priceCorrections.status', 'priceCorrections.lineName', 'priceCorrections.reason', 'priceCorrections.paidAt',
  'refundDetails.amount', 'refundDetails.status', 'refundDetails.refundType', 'refundDetails.processedAt', 'refundDetails.requestedAt',
  'notes',
].join(' ');

/** One indexed read per collection for a batch of orders. */
async function loadRelated(orders) {
  const ids = orders.map((o) => o._id);
  const userIds = [...new Set(orders.flatMap((o) => [o.user, o.salesUser]).filter(Boolean).map(String))];
  const paymentIds = orders.map((o) => o.payment).filter(Boolean);
  const [users, payments, extras, returns] = await Promise.all([
    repo.usersByIds(userIds),
    repo.paymentsByIds(paymentIds),
    repo.liveExtrasForOrders(ids),
    repo.returnsForOrders(ids),
  ]);
  const group = (rows) => {
    const m = new Map();
    for (const r of rows) {
      const k = String(r.order);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  return {
    users: new Map(users.map((u) => [String(u._id), u])),
    payments: new Map(payments.map((p) => [String(p._id), p])),
    extras: group(extras),
    returns: group(returns),
  };
}

// ── One order → one row ──────────────────────────────────────────────────────

const rupees = (n) => `₹${(Math.round(Number(n || 0) * 100) / 100).toLocaleString('en-IN')}`;
const paise = (p) => (Number(p) || 0) / 100;
const minDate = (dates) => dates.filter(Boolean).map((d) => new Date(d)).sort((a, b) => a - b)[0] || null;
const maxDate = (dates) => dates.filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0] || null;
const historyAt = (o, status) => minDate((o.statusHistory || []).filter((h) => h.status === status).map((h) => h.timestamp));
const SOURCE_LABEL = { web: 'Website', woocommerce: 'Old website (WooCommerce)', offline: 'Offline sale' };

/** Exported for tests: the row the writers format. */
export function orderRow(o, rel, { seesGst }) {
  const id = String(o._id);
  const customer = o.user ? rel.users.get(String(o.user)) : null;
  const seller = o.salesUser ? rel.users.get(String(o.salesUser)) : null;
  const payment = o.payment ? rel.payments.get(String(o.payment)) : null;
  const extras = rel.extras.get(id) || [];
  const returns = rel.returns.get(id) || [];
  const shipments = o.shipments || [];
  const items = o.items || [];
  const corrections = (o.priceCorrections || []).filter((c) => c.status !== 'cancelled' && c.status !== 'rejected');
  const cancellations = o.cancellations || [];
  const lastReturn = returns[returns.length - 1] || null;

  const paidStatus = ['paid', 'refunded'].includes(o.paymentStatus);
  const capturedAtCheckout = paidStatus ? (o.gatewayOffer?.amountPaid ?? o.totalAmount) : 0;
  const extrasPaid = extras.filter((e) => e.status === 'paid').reduce((s, e) => s + (e.amount || 0), 0);

  return {
    id,
    orderRef: o.wpId ? `#${o.wpId}` : customerOrderRef(o._id),
    source: o.salesUser ? 'GTM (sales panel)' : (SOURCE_LABEL[o.source] || o.source || ''),
    createdAt: o.createdAt,
    customerName: customer?.name || o.shippingAddress?.fullName || '',
    customerPhone: o.shippingAddress?.phone || customer?.phone || '',
    customerEmail: publicEmail(customer?.email || o.guestEmail || ''),
    city: o.shippingAddress?.city || '',
    state: o.shippingAddress?.state || '',
    pin: o.shippingAddress?.postalCode || '',
    orderType: isB2B(o) ? 'B2B' : 'B2C',
    company: isB2B(o) ? (o.buyer?.legalName || '') : '',
    gstin: seesGst && isB2B(o) ? (o.buyer?.gstin || '') : '',
    items: items.map((i) => `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''} × ${i.quantity} @ ${rupees(i.price)}`).join('; '),
    units: items.reduce((s, i) => s + (i.quantity || 0), 0),
    subtotal: o.subtotal,
    discount: o.discount,
    couponCode: o.couponCode || '',
    couponDiscount: o.couponDiscount || null,
    pointsDiscount: o.karmaDiscount || null,
    salesDiscount: o.salesDiscount?.percent ? `${o.salesDiscount.percent}% (${rupees(o.salesDiscount.amount)})` : '',
    gst: o.tax,
    deliveryFee: o.shippingCost,
    deliveryWaived: o.deliveryFees?.offer?.applied ? o.deliveryFees.offer.saving : null,
    total: o.totalAmount,
    gatewayOffer: o.gatewayOffer?.discount ?? null,
    paidAtCheckout: capturedAtCheckout,
    extrasCount: extras.length,
    extrasPaid,
    extras: extras.map((e) => `Extra ${e.sequence}: ${rupees(e.amount)} ${e.status.replace('_', ' ')}${e.refund?.status ? ` (refund ${e.refund.status})` : ''} — ${e.reason || ''}`).join('; '),
    totalReceived: capturedAtCheckout + extrasPaid,
    corrections: corrections.map((c) => `Correction ${c.sequence}: ${rupees(paise(c.amountPaise))} ${c.status.replace(/_/g, ' ')}${c.lineName ? ` — ${c.lineName}` : ''}`).join('; '),
    correctionsTotal: corrections.length ? corrections.reduce((s, c) => s + paise(c.amountPaise), 0) : null,
    paymentMethod: payment?.paymentMethod || (o.offlinePayment?.method ? o.offlinePayment.method.replace('_', ' ') : (o.paymentVerification?.source === 'bank_transfer' ? 'bank transfer' : '')),
    paymentStatus: o.paymentStatus,
    payLater: payLaterLabel(o),
    payLaterDueAt: o.payLater?.dueAt || null,
    status: o.status,
    razorpayOrderId: o.razorpayOrderId || '',
    paymentRef: o.paymentVerification?.reference || payment?.gatewayPaymentId || o.offlinePayment?.reference || '',
    paidAt: o.paidAt || null,
    packedAt: minDate(shipments.map((s) => s.createdAt)),
    dispatchedAt: minDate(shipments.map((s) => s.shippedAt)) || historyAt(o, 'shipped'),
    deliveredAt: o.deliveredAt || maxDate(shipments.map((s) => s.deliveredAt)) || historyAt(o, 'delivered'),
    cancelledAt: o.cancelledAt || historyAt(o, 'cancelled'),
    cancelReason: o.cancellationReason || '',
    courier: [...new Set([...shipments.map((s) => s.carrier?.name), o.carrier?.name].filter(Boolean))].join('; '),
    awb: [...new Set([...shipments.map((s) => s.trackingNumber), o.trackingNumber].filter(Boolean))].join('; '),
    orderRefund: o.refundDetails?.amount ?? null,
    orderRefundStatus: o.refundDetails?.status || '',
    orderRefundAt: o.refundDetails?.processedAt || null,
    lineCancellations: cancellations.map((c) => `Cancel ${c.sequence}: refund ${rupees(paise(c.refund?.amountPaise))} ${c.refund?.status || ''}${c.reason ? ` — ${c.reason}` : ''}`).join('; '),
    lineCancelRefund: cancellations.length ? cancellations.reduce((s, c) => s + paise(c.refund?.amountPaise), 0) : null,
    returnStatus: lastReturn?.status || '',
    returnCount: returns.length || null,
    returnRequestedAt: lastReturn?.createdAt || null,
    returnRefund: returns.length ? returns.reduce((s, r) => s + (r.refund?.finalAmount || 0), 0) : null,
    returnRefundStatus: lastReturn?.refund?.status || '',
    returnRefundAt: lastReturn ? (lastReturn.refund?.paidAt || lastReturn.refund?.completedAt || null) : null,
    soldBy: seller?.name || '',
    notes: o.notes || '',
    lines: items,
  };
}

// ── Columns ──────────────────────────────────────────────────────────────────

const col = (header, key, type = 'text', width = 14) => ({ header, type, width, get: (r) => r[key] });

/** The Orders sheet / CSV. `seesGst` drops the GSTIN column for roles that never see it. */
export function orderColumns({ seesGst }) {
  return [
    col('Order ID', 'orderRef', 'text', 14),
    col('Internal ID', 'id', 'text', 26),
    col('Source', 'source', 'text', 18),
    col('Ordered (IST)', 'createdAt', 'date', 17),
    col('Customer', 'customerName', 'text', 24),
    col('Phone', 'customerPhone', 'text', 14),
    col('Email', 'customerEmail', 'text', 28),
    col('City', 'city', 'text', 14),
    col('State', 'state', 'text', 14),
    col('PIN', 'pin', 'text', 8),
    col('B2B / B2C', 'orderType', 'text', 9),
    col('Company', 'company', 'text', 22),
    ...(seesGst ? [col('GSTIN', 'gstin', 'text', 17)] : []),
    col('Items', 'items', 'text', 60),
    col('Units', 'units', 'int', 7),
    col('Subtotal (₹)', 'subtotal', 'money'),
    col('Discount (₹)', 'discount', 'money'),
    col('Coupon', 'couponCode', 'text', 12),
    col('Coupon discount (₹)', 'couponDiscount', 'money'),
    col('Roav points discount (₹)', 'pointsDiscount', 'money'),
    col('GTM discount', 'salesDiscount', 'text', 16),
    col('GST (₹)', 'gst', 'money'),
    col('Delivery fee charged (₹)', 'deliveryFee', 'money'),
    col('Delivery fee waived (₹)', 'deliveryWaived', 'money'),
    col('Order total (₹)', 'total', 'money'),
    col('Card/bank offer at payment (₹)', 'gatewayOffer', 'money'),
    col('Paid at checkout (₹)', 'paidAtCheckout', 'money'),
    col('Extra charges (count)', 'extrasCount', 'int', 9),
    col('Extra charges paid (₹)', 'extrasPaid', 'money'),
    col('Extra charges detail', 'extras', 'text', 40),
    col('Total received (₹)', 'totalReceived', 'money'),
    col('Price corrections (₹)', 'correctionsTotal', 'money'),
    col('Price corrections detail', 'corrections', 'text', 40),
    col('Payment method', 'paymentMethod', 'text', 14),
    col('Payment status', 'paymentStatus', 'text', 12),
    col('Ship before payment', 'payLater', 'text', 28),
    col('Payment due (IST)', 'payLaterDueAt', 'date', 17),
    col('Order status', 'status', 'text', 14),
    col('Razorpay order ID', 'razorpayOrderId', 'text', 22),
    col('Payment ID / UTR', 'paymentRef', 'text', 22),
    col('Paid (IST)', 'paidAt', 'date', 17),
    col('Packed (IST)', 'packedAt', 'date', 17),
    col('Dispatched (IST)', 'dispatchedAt', 'date', 17),
    col('Delivered (IST)', 'deliveredAt', 'date', 17),
    col('Cancelled (IST)', 'cancelledAt', 'date', 17),
    col('Cancellation reason', 'cancelReason', 'text', 24),
    col('Courier', 'courier', 'text', 16),
    col('AWB / tracking', 'awb', 'text', 20),
    col('Order refund (₹)', 'orderRefund', 'money'),
    col('Order refund status', 'orderRefundStatus', 'text', 12),
    col('Order refund date (IST)', 'orderRefundAt', 'date', 17),
    col('Line cancellation refunds (₹)', 'lineCancelRefund', 'money'),
    col('Line cancellations detail', 'lineCancellations', 'text', 40),
    col('Return status', 'returnStatus', 'text', 14),
    col('Returns (count)', 'returnCount', 'int', 8),
    col('Return requested (IST)', 'returnRequestedAt', 'date', 17),
    col('Return refund (₹)', 'returnRefund', 'money'),
    col('Return refund status', 'returnRefundStatus', 'text', 12),
    col('Return refunded (IST)', 'returnRefundAt', 'date', 17),
    col('Sold by', 'soldBy', 'text', 18),
    col('Notes', 'notes', 'text', 40),
  ];
}

/** The Excel "Items" sheet: one row per order line, linked to Orders by Order ID. */
export const ITEM_COLUMNS = Object.freeze([
  col('Order ID', 'orderRef', 'text', 14),
  col('Ordered (IST)', 'createdAt', 'date', 17),
  col('Customer', 'customerName', 'text', 24),
  col('Order status', 'status', 'text', 14),
  col('Item', 'name', 'text', 48),
  col('Option', 'variant', 'text', 18),
  col('Custom item', 'custom', 'text', 8),
  col('Qty', 'quantity', 'int', 6),
  col('Unit price (₹)', 'price', 'money'),
  col('List price (₹)', 'listPrice', 'money'),
  col('Line total (₹)', 'lineTotal', 'money'),
]);

export function itemRows(row) {
  return row.lines.map((i) => ({
    orderRef: row.orderRef,
    createdAt: row.createdAt,
    customerName: row.customerName,
    status: row.status,
    name: i.name || '',
    variant: i.variantLabel || '',
    custom: i.custom ? 'Yes' : '',
    quantity: i.quantity,
    price: i.price,
    listPrice: i.listPrice ?? null,
    // Snapshot unit price × quantity, as charged — not today's catalogue price.
    lineTotal: Number.isFinite(i.price) && Number.isFinite(i.quantity) ? i.price * i.quantity : null,
  }));
}

// ── Reading ──────────────────────────────────────────────────────────────────

/** True when at least one order matches (checked before any byte is sent). */
export async function hasOrders(queries) {
  for (const q of queries) if (await repo.exists(q.filter)) return true;
  return false;
}

/**
 * One branch's orders in date order, on its named index. If that index is not on
 * this cluster (prod builds indexes by migration, not on deploy) the read goes
 * ahead unhinted — slower, never wrong — and says so in the log.
 */
async function* branchDocs({ filter, hint, sortBy = 'createdAt' }, batchSize) {
  let cursor = repo.cursor(filter, ORDER_FIELDS, batchSize, hint, sortBy);
  let first;
  try {
    first = await cursor.next();
  } catch (err) {
    await cursor.close().catch(() => {});
    if (!/hint/i.test(String(err?.message))) throw err;
    console.warn(`[order-export] index ${hint} missing — reading without it (check npm run audit-index-drift)`);
    cursor = repo.cursor(filter, ORDER_FIELDS, batchSize, null, sortBy);
    first = await cursor.next();
  }
  try {
    for (let doc = first; doc; doc = await cursor.next()) yield doc;
  } finally {
    await cursor.close().catch(() => {});
  }
}

const before = (a, b, sortBy) => {
  const d = new Date(a[sortBy]) - new Date(b[sortBy]);
  return d !== 0 ? d < 0 : String(a._id) < String(b._id);
};

/** Merge already date-sorted branch streams (one or two) into one date-sorted stream. */
async function* mergedDocs(queries, batchSize) {
  const streams = queries.map((q) => branchDocs(q, batchSize));
  const sortBy = queries[0]?.sortBy || 'createdAt'; // the same on every branch
  try {
    const heads = await Promise.all(streams.map((s) => s.next()));
    for (;;) {
      let pick = -1;
      for (let i = 0; i < heads.length; i += 1) {
        if (!heads[i].done && (pick < 0 || before(heads[i].value, heads[pick].value, sortBy))) pick = i;
      }
      if (pick < 0) return;
      yield heads[pick].value;
      heads[pick] = await streams[pick].next();
    }
  } finally {
    await Promise.all(streams.map((s) => s.return()));
  }
}

/**
 * Yields the export rows in creation order, BATCH_SIZE orders at a time. No skip;
 * each batch's related records are one query per collection.
 */
export async function* exportRowBatches(queries, scope, { batchSize = BATCH_SIZE } = {}) {
  let batch = [];
  for await (const doc of mergedDocs(queries, batchSize)) {
    batch.push(doc);
    if (batch.length >= batchSize) {
      const rel = await loadRelated(batch);
      yield batch.map((o) => orderRow(o, rel, scope));
      batch = [];
    }
  }
  if (batch.length) {
    const rel = await loadRelated(batch);
    yield batch.map((o) => orderRow(o, rel, scope));
  }
}

/** "autobacs-orders-2026-11-02-to-2026-12-02.xlsx" */
export const exportFileName = (range, format) => `autobacs-orders-${range.from}-to-${range.to}.${format}`;

// ── Writing ──────────────────────────────────────────────────────────────────

/**
 * Write the whole export to `out` (an HTTP response), honouring backpressure: when
 * the client reads slowly we wait for 'drain' between batches instead of piling
 * the file up in memory.
 *
 * CSV: the Orders columns only (items summarised in one cell).
 * Excel: an Orders sheet, then an Items sheet — two passes over the cursor, because
 * a zip entry must be finished before the next one starts.
 *
 * @returns {Promise<{ orders: number, items: number }>}
 */
export async function writeOrderExport(out, { queries, scope, format }) {
  const drain = () => (out.writableNeedDrain
    ? new Promise((resolve, reject) => {
      const onDrain = () => { out.off('close', onClose); resolve(); };
      const onClose = () => { out.off('drain', onDrain); reject(new Error('Client went away during the export.')); };
      out.once('drain', onDrain);
      out.once('close', onClose);
    })
    : Promise.resolve());
  const columns = orderColumns(scope);
  let orders = 0;
  let items = 0;

  if (format === 'csv') {
    out.write(CSV_BOM + csvHeader(columns));
    for await (const rows of exportRowBatches(queries, scope)) {
      out.write(rows.map((r) => csvLine(columns, r)).join(''));
      orders += rows.length;
      await drain();
    }
    out.end();
    return { orders, items };
  }

  const xlsx = createXlsxStream((chunk) => out.write(chunk), ['Orders', 'Items']);
  try {
    xlsx.startSheet(columns);
    for await (const rows of exportRowBatches(queries, scope)) {
      for (const r of rows) xlsx.addRow(r);
      orders += rows.length;
      await drain();
    }
    xlsx.endSheet();
    xlsx.startSheet(ITEM_COLUMNS);
    for await (const rows of exportRowBatches(queries, scope)) {
      for (const r of rows) for (const line of itemRows(r)) { xlsx.addRow(line); items += 1; }
      await drain();
    }
    await xlsx.finish();
  } catch (err) {
    xlsx.abort();
    throw err;
  }
  out.end();
  return { orders, items };
}
