/**
 * Admin → Payments → "To pay": ONE list of everything the admin has to pay
 * (owner, 2026-12-08 — "every payment that only the admin has to pay, and its status").
 *
 * READ-ONLY. It adds no way to pay and no state of its own: every row is a record that
 * already waits in its own queue, and the row only says where to go to pay it.
 *
 *   type            what waits                                         paid on
 *   supplier        payment requests, approved / on hold               Payments → the request
 *   expense         (kind expense; `reimbursement` and `subscription`
 *   reimbursement    are expenses shown under their own name)
 *   subscription
 *   refund_bank     return refunds Accounts sent to pay by bank        Waiting for approval → Customer refunds to pay
 *   refund_order    order / cancelled-item refunds pending or failed   Refunds
 *   refund_extra    extra-charge refunds due or failed                 Refunds → Extra charges to refund
 *   affiliate       affiliate payout batches not yet paid              Affiliates → Payouts
 *
 * Each queue is read with the SAME query its own screen uses (so the two cannot
 * disagree), newest first and bounded (CAPS). The merged list is ordered newest first by
 * when each record was created and paged by a keyset cursor over that order. Counts and totals
 * are worked out here, from the same rows — never in the browser.
 *
 * Amounts are the figures the records already hold; nothing is priced here.
 */
import AppError from '../utils/AppError.js';
import paymentRequestRepository from '../repositories/paymentRequestRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import affiliatePayoutRepository from '../repositories/affiliatePayoutRepository.js';
import { QUEUES as RETURN_QUEUES } from './returnService.js';
import { rupeesPending, foreignLine, creditCovers } from './paymentRequestService.js';
import { refundRowsOf } from '../utils/refundRows.js';
import { plainQuery } from '../utils/listQuery.js';
import { fromPaise } from '../utils/money.js';
import { formatEtaDay } from '../utils/parcelEta.js';
import { PAYOUT_STATUS } from '../config/affiliate.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const iso = (d) => (d ? new Date(d).toISOString() : null);

/** How many rows of each queue are read — far above a real queue; hitting one sets `truncated`. */
export const CAPS = Object.freeze({ requests: 500, returns: 100, orderRefunds: 100, extras: 100, affiliates: 100 });
export const PAGE_SIZE = 50;

export const TYPES = Object.freeze({
  supplier: 'Supplier payment',
  expense: 'Expense',
  reimbursement: 'Reimbursement',
  subscription: 'Subscription / due',
  refund_bank: 'Customer refund — bank transfer',
  refund_order: 'Customer refund — order / cancelled item',
  refund_extra: 'Customer refund — extra charge',
  affiliate: 'Affiliate payout',
});

/** `to_pay` is ready to send; the others say why it is listed but needs a look first. */
export const STATUSES = Object.freeze({
  to_pay: 'To pay',
  on_hold: 'On hold',
  failed: 'Failed — needs action',
});

const shortId = (id) => idOf(id).slice(-8).toUpperCase();
const orderRefOf = (order) => order?.orderNumber || (order?.wpId ? `#${order.wpId}` : `#${shortId(order?._id ?? order)}`);

// ── One mapper per queue. Each returns the common row. ────────────────────────

const requestType = (r) => {
  if (r.kind === 'supplier') return 'supplier';
  if (r.subscription?.number) return 'subscription';
  return r.category === 'reimbursement' ? 'reimbursement' : 'expense';
};

function requestRow(r) {
  const noRupees = rupeesPending(r);
  return {
    key: `request:${idOf(r._id)}`,
    type: requestType(r),
    id: idOf(r._id),
    ref: r.number,
    who: r.payee?.name || r.subscription?.name || r.requestedByName || '',
    detail: [r.orderNumber, r.customer?.name].filter(Boolean).join(' · ') || (r.requestedByName ? `Raised by ${r.requestedByName}` : ''),
    // A foreign bill has no rupee figure until the bank debits it: say what was billed.
    amount: noRupees ? null : round2(r.amount),
    amountNote: noRupees ? `${foreignLine(r) || 'Foreign bill'} — rupees known when paid` : (creditCovers(r) ? 'Covered by supplier credit'
      : r.payLater?.at ? `Supplier ships first, paid later${r.payLater.payBy ? ` — pay by ${formatEtaDay(r.payLater.payBy)}` : ''}` : ''),
    status: r.status === 'on_hold' ? 'on_hold' : 'to_pay',
    waitingSince: iso(r.approvedAt || r.createdAt),
    createdAt: iso(r.createdAt),
  };
}

function bankRefundRow(rr) {
  return {
    key: `return:${idOf(rr._id)}`,
    type: 'refund_bank',
    id: idOf(rr._id),
    ref: shortId(rr._id),
    who: rr.order?.shippingAddress?.fullName || '',
    detail: [rr.order ? orderRefOf(rr.order) : '', rr.payout?.requestedByName ? `Sent by ${rr.payout.requestedByName}` : ''].filter(Boolean).join(' · '),
    amount: round2(rr.payout?.amount ?? rr.refund?.finalAmount),
    amountNote: '',
    status: 'to_pay',
    waitingSince: iso(rr.payout?.requestedAt || rr.createdAt),
    createdAt: iso(rr.createdAt),
  };
}

function orderRefundRow(row) {
  return {
    key: `refund:${row._id}`,
    type: 'refund_order',
    id: idOf(row.order?._id),
    ref: `#${shortId(row.order?._id)}`,
    who: row.user?.name || '',
    detail: row.kind === 'order' ? 'Whole order' : (row.items || []).join(', '),
    // A "repair" row is priced by the server only when its refund is recorded.
    amount: row.amount == null ? null : round2(row.amount),
    amountNote: row.amount == null ? 'Worked out when you record it' : (row.failureReason || ''),
    status: row.status === 'failed' ? 'failed' : 'to_pay',
    waitingSince: iso(row.requestedAt),
    createdAt: iso(row.requestedAt),
  };
}

function extraRefundRow(x) {
  return {
    key: `extra:${idOf(x._id)}`,
    type: 'refund_extra',
    id: idOf(x.order),
    ref: x.orderNumber || `#${shortId(x.order)}`,
    who: x.customer?.name || '',
    detail: [`Extra ${x.sequence}`, x.refund?.dueReason].filter(Boolean).join(' · '),
    amount: round2(x.refund?.amountPaise > 0 ? fromPaise(x.refund.amountPaise) : x.amount),
    amountNote: x.refund?.status === 'failed' ? (x.refund.failureReason || '') : '',
    status: x.refund?.status === 'failed' ? 'failed' : 'to_pay',
    waitingSince: iso(x.updatedAt || x.createdAt),
    createdAt: iso(x.createdAt),
  };
}

function affiliateRow(p) {
  return {
    key: `affiliate:${idOf(p._id)}`,
    type: 'affiliate',
    id: idOf(p._id),
    ref: shortId(p._id),
    who: p.affiliate?.name || p.affiliate?.code || '',
    detail: p.affiliate?.code ? `Code ${p.affiliate.code}` : '',
    amount: round2(fromPaise(p.netPaise || 0)),
    amountNote: '',
    status: 'to_pay',
    waitingSince: iso(p.createdAt),
    createdAt: iso(p.createdAt),
  };
}

// ── Reads ─────────────────────────────────────────────────────────────────────

/** Order / cancellation refunds: the Refunds screen's Pending and Failed lanes, same rows. */
async function orderRefunds() {
  const [pending, failed] = await Promise.all(['pending', 'failed'].map(async (status) => {
    const { orders, nextCursor } = await orderRepository.findWithRefunds(status, { limit: CAPS.orderRefunds, sort: 'newest' });
    return { rows: refundRowsOf(orders, status), capped: Boolean(nextCursor) };
  }));
  return { rows: [...pending.rows, ...failed.rows].map(orderRefundRow), capped: pending.capped || failed.capped };
}

const full = (rows, cap, toRow) => ({ rows: rows.map(toRow), capped: rows.length >= cap });

async function readAll(actor) {
  const sources = await Promise.all([
    paymentRequestRepository.findToPay(CAPS.requests).then((r) => full(r, CAPS.requests, requestRow)),
    returnRequestRepository.findPayoutsToPay(RETURN_QUEUES.payout.query(actor), CAPS.returns).then((r) => full(r, CAPS.returns, bankRefundRow)),
    orderRefunds(),
    orderExtraChargeRepository.page(
      { 'refund.status': { $in: ['due', 'failed'], $type: 'string' } },
      { sort: { createdAt: -1, _id: -1 }, limit: CAPS.extras },
    ).then((r) => full(r, CAPS.extras, extraRefundRow)),
    affiliatePayoutRepository.page(
      { status: { $in: [PAYOUT_STATUS.DRAFT, PAYOUT_STATUS.PROCESSING] } },
      { sort: { createdAt: -1, _id: -1 }, limit: CAPS.affiliates },
    ).then((r) => full(r, CAPS.affiliates, affiliateRow)),
  ]);
  return { rows: sources.flatMap((s) => s.rows), truncated: sources.some((s) => s.capped) };
}

// ── Order, cursor, totals ─────────────────────────────────────────────────────

/**
 * Newest first, by when each record was created (owner, 2026-12-10: "newest on top,
 * oldest at the bottom", on every staff list). The key breaks ties so the order is
 * total (a stable cursor). `waitingSince` is still shown on the row; it no longer orders it.
 */
export const byNewest = (a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.key.localeCompare(a.key);

const encodeCursor = (row) => Buffer.from(JSON.stringify(['n', row.createdAt || '', row.key])).toString('base64url');
function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    // A cursor from the old "longest waiting" order has no 'n' tag: refused, so the
    // list restarts instead of skipping or repeating rows.
    const [tag, createdAt, key] = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    if (tag !== 'n' || typeof createdAt !== 'string' || typeof key !== 'string') throw new Error('shape');
    return { createdAt, key };
  } catch {
    throw fail('That page link is no longer valid. Refresh the list.', 400);
  }
}

/**
 * Counts and totals, per type and overall. `total` is rupees READY to send: held money
 * is counted apart (a hold means "don't pay this yet"), and a row with no rupee figure
 * yet (a foreign bill, a refund priced on record) is counted in `unpriced`, not as ₹0.
 */
export function summarize(rows) {
  const blank = () => ({ count: 0, total: 0, onHold: 0, onHoldTotal: 0, failed: 0, unpriced: 0 });
  const all = blank();
  const byType = {};
  for (const r of rows) {
    const t = byType[r.type] || (byType[r.type] = { type: r.type, label: TYPES[r.type], ...blank() });
    for (const s of [all, t]) {
      s.count += 1;
      if (r.status === 'failed') s.failed += 1;
      if (r.status === 'on_hold') {
        s.onHold += 1;
        s.onHoldTotal = round2(s.onHoldTotal + (r.amount || 0));
      } else if (r.amount == null) {
        s.unpriced += 1;
      } else {
        s.total = round2(s.total + r.amount);
      }
    }
  }
  return { ...all, byType: Object.keys(TYPES).filter((k) => byType[k]).map((k) => byType[k]) };
}

/**
 * One page of the admin's "To pay" list. `type` narrows to one kind (the summary stays
 * the whole picture, so the chips keep their counts); `cursor` continues after a row.
 * Admins only: they are the only ones who pay.
 */
export async function toPayList(actor, params = {}) {
  if (actor?.role !== 'admin') throw fail('Not authorized.', 403);
  const f = plainQuery(params);
  const after = decodeCursor(f.cursor);
  const { rows, truncated } = await readAll(actor);
  rows.sort(byNewest);
  const type = TYPES[f.type] ? f.type : '';
  const shown = type ? rows.filter((r) => r.type === type) : rows;
  const rest = after ? shown.filter((r) => byNewest(r, after) > 0) : shown;
  const items = rest.slice(0, PAGE_SIZE).map((r) => ({ ...r, typeLabel: TYPES[r.type], statusLabel: STATUSES[r.status] }));
  return {
    items,
    nextCursor: rest.length > PAGE_SIZE ? encodeCursor(items[items.length - 1]) : null,
    type,
    // Only on the first page, like every other list here.
    ...(after ? {} : { summary: summarize(rows) }),
    truncated,
  };
}

export default { toPayList, summarize, TYPES, STATUSES, CAPS, PAGE_SIZE };
