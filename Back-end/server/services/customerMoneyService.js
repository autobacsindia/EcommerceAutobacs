/**
 * Customer money for the Procurement head, to look at only (owner, 2026-12-24: "the
 * procurement head should see every payments"): what customers paid us and what we sent
 * back. Company payments are their "All payments" list (paymentRequestService, scope=all).
 *
 *   list    received — one row per order, by its payment status (latest payment first)
 *           refunds  — the same rows as the admin's Refunds screen (utils/refundRows.js)
 *   detail  one order's money: every payment, extra, refund and the history, oldest first
 *   file    a bank-transfer screenshot
 *
 * READ ONLY: nothing here writes, and no other service asks this one for a permission.
 * The Procurement head alone passes `allow`. Accounts and the admin have their own screens.
 *
 * WHAT IS LEFT OUT ON PURPOSE: phone, email, addresses and GSTIN; the customer's bank
 * details typed for a refund; what the order cost us and what it left (money.supplier*,
 * leftAfter*). A payment record needs the customer's name and the order, nothing more.
 */
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import orderRepository from '../repositories/orderRepository.js';
import userRepository from '../repositories/userRepository.js';
import paymentRepository from '../repositories/paymentRepository.js';
import bankTransferRepository from '../repositories/bankTransferRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import { readPrivateAsset } from './storage/privateUploads.js';
import { getOrderOverview } from './orderOverviewService.js';
import { refundRowsOf } from '../utils/refundRows.js';
import { orderNumber } from './invoiceService.js';
import { isProcurementHead } from '../config/staff.js';
import { offlineMethodLabel } from '../config/offlineRefund.js';
import { CORRECTION_REASONS, CORRECTION_STATUS, correctionPayoutLabel } from '../config/priceCorrection.js';
import { fromPaise } from '../utils/money.js';
import { MAX_SEARCH, amountOf, and, amountRange, escapeRegex, isObjectId, istRange, keysetPage, plainQuery } from '../utils/listQuery.js';

const PAGE_SIZE = 25;
const ROWS = 50; // per order: far above any real one
const SEARCH_IDS = 200;

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);

const allow = (actor) => {
  if (!isProcurementHead(actor)) throw fail('Not authorized.', 403);
};

// ── Received ─────────────────────────────────────────────────────────────────

export const RECEIVED_STATUSES = Object.freeze({
  paid: { paymentStatus: 'paid' },
  checking: { paymentStatus: { $ne: 'paid' }, bankTransferPendingAt: { $type: 'date' } },
  waiting: { paymentStatus: 'pending' },
  failed: { paymentStatus: { $in: ['failed', 'cancelled', 'expired'] } },
  refunded: { paymentStatus: 'refunded' },
  all: {},
});
const STATUS_LABELS = Object.freeze({
  pending: 'Not paid yet', paid: 'Paid', failed: 'Payment failed', refunded: 'Refunded', cancelled: 'Payment cancelled', expired: 'Never paid',
});
// listDate = when it was paid, or placed while unpaid (utils/orderListDate.js). Index order_list_date.
const SORTS = Object.freeze({
  newest: { field: 'listDate', dir: -1, type: 'date' },
  oldest: { field: 'listDate', dir: 1, type: 'date' },
});

/** Orders a search means: an order number, a payment id / UTR, a customer's name, or an amount. */
async function searchClause(raw) {
  const text = String(raw || '').trim().slice(0, MAX_SEARCH);
  if (!text) return null;
  const refKey = text.toUpperCase().replace(/[\s\-/]/g, '');
  const [byNumber, online, transfers, users] = await Promise.all([
    orderRepository.findIdsByNumber(text, 5),
    paymentRepository.findByGatewayPaymentId(text),
    bankTransferRepository.model.find({ $or: [{ referenceKey: refKey }, { 'payments.referenceKey': refKey }] }).select('order').limit(SEARCH_IDS).lean(),
    userRepository.findIdsByNameOrEmail(text, { limit: SEARCH_IDS }),
  ]);
  const ids = [...byNumber, online?.order, ...transfers.map((t) => t.order)].filter(Boolean);
  const amount = amountOf(text);
  return {
    $or: [
      { 'shippingAddress.fullName': new RegExp(escapeRegex(text), 'i') },
      ...(ids.length ? [{ _id: { $in: ids } }] : []),
      ...(users.length ? [{ user: { $in: users } }] : []),
      ...(amount ? [{ totalAmount: amount }] : []),
    ],
  };
}

const HOW = Object.freeze({ razorpay: 'Online (Razorpay)', bank_transfer: 'Bank transfer' });
const receivedRow = (o) => {
  const bank = o.offlinePayment;
  return {
    id: idOf(o),
    orderNumber: orderNumber(o),
    customer: o.shippingAddress?.fullName || o.user?.name || '',
    // What the customer was charged: less than the total when a Razorpay offer applied.
    amount: o.gatewayOffer?.amountPaid ?? o.totalAmount ?? 0,
    status: o.paymentStatus,
    statusLabel: o.paymentStatus !== 'paid' && o.bankTransferPendingAt
      ? 'Accounts is checking the bank' : STATUS_LABELS[o.paymentStatus] || o.paymentStatus,
    placedAt: o.createdAt,
    paidAt: o.paidAt || null,
    method: o.freeCheckout?.confirmedAt ? 'Free with coupon' : HOW[o.paymentVerification?.source] || (bank ? HOW.bank_transfer : ''),
    reference: o.paymentVerification?.reference || bank?.reference || '',
    confirmedBy: bank?.confirmedByName || '',
  };
};

async function received(f) {
  const status = Object.hasOwn(RECEIVED_STATUSES, f.status) ? f.status : 'paid';
  const amount = amountRange(f.min, f.max);
  const range = istRange(f.from, f.to);
  const { items, ...page } = await keysetPage({
    query: and(RECEIVED_STATUSES[status], range ? { listDate: range } : null, amount ? { totalAmount: amount } : null, await searchClause(f.q)),
    sorts: SORTS, sortName: SORTS[f.sort] ? f.sort : 'newest', cursor: f.cursor, pageSize: PAGE_SIZE,
    find: orderRepository.moneyPage,
  });
  return { ...page, rows: items.map(receivedRow) };
}

// ── Refunds ──────────────────────────────────────────────────────────────────

const REFUND_STATUSES = Object.freeze(['pending', 'processing', 'completed', 'failed']);
const REFUND_LABELS = Object.freeze({
  pending: 'To be refunded', due: 'To be refunded', processing: 'Being sent', completed: 'Refunded', failed: 'Refund failed',
});

/** "<ISO time>_<order id>": the refunds query pages by when the order was placed. */
function refundCursor(raw) {
  const [at, id] = String(raw || '').split('_');
  return isObjectId(id) && !Number.isNaN(Date.parse(at)) ? { createdAt: at, id } : null;
}

async function refunds(f) {
  const status = REFUND_STATUSES.includes(f.status) ? f.status : 'all';
  const { orders, nextCursor } = await orderRepository.findWithRefunds(status, {
    search: String(f.q || '').trim().slice(0, MAX_SEARCH), limit: PAGE_SIZE, from: f.from, to: f.to, sort: f.sort, cursor: refundCursor(f.cursor),
  });
  const byId = new Map(orders.map((o) => [idOf(o), o]));
  return {
    nextCursor: nextCursor ? `${new Date(nextCursor.createdAt).toISOString()}_${nextCursor.id}` : null,
    rows: refundRowsOf(orders, status).map((r) => {
      const o = byId.get(idOf(r.order._id));
      return {
        key: String(r._id) + r.kind,
        id: idOf(r.order._id),
        orderNumber: orderNumber(o),
        customer: o.shippingAddress?.fullName || o.user?.name || '',
        amount: r.amount, // null: not priced until Accounts records it
        items: r.items || [],
        status: r.status,
        statusLabel: REFUND_LABELS[r.status] || r.status,
        method: r.offlineMethod ? offlineMethodLabel(r.offlineMethod) : r.status === 'completed' ? 'Razorpay' : '',
        reference: r.offlineReference || '',
        at: r.requestedAt || null,
      };
    }),
  };
}

/** One page: `view` is 'received' (default) or 'refunds'. */
export async function list(actor, params = {}) {
  allow(actor);
  const f = plainQuery(params);
  return f.view === 'refunds' ? refunds(f) : received(f);
}

// ── One order ────────────────────────────────────────────────────────────────

const refundLine = (label, amount, r, extra = {}) => ({
  label,
  amount,
  status: r.status,
  statusLabel: REFUND_LABELS[r.status] || r.status,
  method: r.offlineMethod ? offlineMethodLabel(r.offlineMethod) : r.razorpayRefundId ? 'Razorpay' : '',
  reference: r.offlineReference || r.reference || r.razorpayRefundId || '',
  paidAt: r.paidAt || r.completedAt || null,
  problem: r.failureReason || '',
  // A refund recorded by mistake and taken back.
  undoneAt: r.revertedAt || null,
  by: '',
  ...extra,
});

/** Every refund on the order, whichever way it was raised. Display only: prices nothing. */
function refundLines(order, returns, extras, nameOf) {
  const out = [];
  for (const c of order.cancellations || []) {
    const r = c.refund;
    if (!r?.status || r.status === 'not_applicable') continue;
    out.push(refundLine(`Cancelled items (${c.sequence})`, fromPaise(r.amountPaise || r.productValuePaise || 0), r, { by: nameOf(r.offlineRecordedBy || c.cancelledBy) }));
  }
  const rd = order.refundDetails;
  // "Return …" is a copy of a return's refund, listed below from the return itself.
  if (rd?.requestedAt && rd.status && !String(rd.notes || '').startsWith('Return ')) {
    out.push(refundLine('Whole order', rd.amount || 0, { ...rd, razorpayRefundId: rd.transactionId, completedAt: rd.processedAt }, { by: nameOf(rd.offlineRecordedBy || rd.processedBy) }));
  }
  for (const r of returns) {
    if (!r.refund?.initiatedAt && r.refund?.status !== 'completed') continue;
    out.push(refundLine('Returned items', r.refund.finalAmount || 0, r.refund, { by: nameOf(r.refund.initiatedBy) }));
  }
  for (const e of extras) {
    if (e.refund?.status) out.push(refundLine(`Extra ${e.sequence}`, e.refund.amountPaise ? fromPaise(e.refund.amountPaise) : e.amount, e.refund, { by: e.refund.byName || '' }));
  }
  for (const c of order.priceCorrections || []) {
    const paid = c.status === CORRECTION_STATUS.PAID;
    if (!paid && c.status !== CORRECTION_STATUS.APPROVED) continue;
    out.push(refundLine(CORRECTION_REASONS[c.reason] || 'Price correction', fromPaise(c.amountPaise), { status: paid ? 'completed' : 'pending', paidAt: c.paidAt }, {
      method: c.payoutMethod ? correctionPayoutLabel(c.payoutMethod) : '', reference: c.payoutReference || '', by: c.payoutRecordedByName || c.decidedByName || '',
    }));
  }
  return out;
}

const moved = (order) => [...(order.transfersOut || []).map((t) => ['out', t]), ...(order.transfersIn || []).map((t) => ['in', t])]
  .map(([way, t]) => ({
    way, orderNumber: t.otherOrderNumber || '', amount: fromPaise(t.amountPaise), reason: t.reason || '',
    by: t.createdByName || '', at: t.createdAt, undoneAt: t.status === 'undone' ? t.undoneAt || t.createdAt : null,
  }));

const MONEY_FIELDS = Object.freeze([
  'orderTotal', 'priceChange', 'extrasPaid', 'totalToCollect', 'received', 'refunded', 'refundInProgress', 'corrections', 'toCollect', 'finalAmount',
]);
/** Kept from the order's story: its money and what caused it. Not sales credit, supplier payments or team work. */
const TIMELINE_KINDS = Object.freeze(['order', 'money', 'extra', 'return']);

export async function detail(actor, orderId) {
  allow(actor);
  if (!isObjectId(orderId)) throw fail('Order not found.', 404);
  const id = new mongoose.Types.ObjectId(orderId);
  // The overview answers 404 for an order that does not exist.
  const [o, order, transfers, returns, extras] = await Promise.all([
    getOrderOverview(actor, orderId),
    orderRepository.model.findById(id)
      .select('wpId shippingAddress.fullName createdAt paidAt paymentStatus cancellations refundDetails priceCorrections transfersOut transfersIn paymentAttempts').lean(),
    bankTransferRepository.model.find({ order: id }).sort({ createdAt: 1 }).limit(ROWS)
      .select('files recordedByName createdAt reviewedByName reviewedAt reviewNote payments').lean(),
    returnRequestRepository.findRefundsForOrder(id, ROWS),
    orderExtraChargeRepository.findByOrder(id),
  ]);
  if (!order) throw fail('Order not found.', 404);

  const people = [...new Set([
    order.refundDetails?.offlineRecordedBy, order.refundDetails?.processedBy,
    ...(order.cancellations || []).flatMap((c) => [c.refund?.offlineRecordedBy, c.cancelledBy]),
    ...returns.map((r) => r.refund?.initiatedBy),
  ].filter(Boolean).map(String))];
  const users = people.length ? await userRepository.model.find({ _id: { $in: people } }).select('name').limit(people.length).lean() : [];
  const names = new Map(users.map((u) => [String(u._id), u.name || '']));
  const nameOf = (u) => (u ? names.get(String(u)) || '' : '');
  const transferOf = new Map(transfers.map((t) => [idOf(t), t]));

  return {
    id: idOf(order),
    orderNumber: orderNumber(order),
    customer: order.shippingAddress?.fullName || o.customer.name || '',
    orderStatusLabel: o.statusLabel,
    status: order.paymentStatus,
    statusLabel: STATUS_LABELS[order.paymentStatus] || order.paymentStatus,
    placedAt: order.createdAt,
    paidAt: order.paidAt || null,
    money: Object.fromEntries(MONEY_FIELDS.map((k) => [k, o.money[k]])),
    payments: o.payments.map((p) => {
      const t = transferOf.get(p.id);
      return {
        ...p,
        // A bank transfer: who said it was paid, who found it in the bank, the screenshots.
        ...(t ? {
          recordedBy: t.recordedByName || '', recordedAt: t.createdAt, checkedBy: t.reviewedByName || '', checkedAt: t.reviewedAt || null, note: t.reviewNote || '',
          files: (t.files || []).map((x) => ({ id: idOf(x._id), contentType: x.contentType || '' })),
        } : {}),
      };
    }),
    attempts: (order.paymentAttempts || []).map((a) => ({ at: a.at, amount: a.amount ?? null, method: a.method || '', why: a.errorDescription || a.errorReason || '' })),
    extras: o.extras,
    refunds: refundLines(order, returns, extras, nameOf),
    moved: moved(order),
    timeline: o.timeline.filter((e) => TIMELINE_KINDS.includes(e.kind)),
  };
}

/** One bank-transfer screenshot, streamed through us (never a public link). */
export async function file(actor, transferId, fileId) {
  allow(actor);
  const t = isObjectId(transferId) ? await bankTransferRepository.findById(transferId) : null;
  const f = (t?.files || []).find((x) => idOf(x._id) === String(fileId));
  if (!f) throw fail('File not found.', 404);
  const buffer = await readPrivateAsset(f, async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`File fetch failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  });
  return { buffer, contentType: f.contentType, name: f.name || `${t.orderNumber}-transfer` };
}
