/**
 * Matching Razorpay's refunds against what an order still owes. Pure functions — no I/O —
 * so every case is unit-testable; services/refundReconcileService.js does the reads and
 * the writes.
 *
 * WHY THIS EXISTS. A refund issued by hand in the Razorpay dashboard writes nothing
 * here: it carries no order / cancellation note, so its webhook resolves to no order and
 * is dropped. The order page then shows "Refund due" for money that has already gone
 * back, and the Refund button would send it again. This module answers two questions
 * from Razorpay's own list:
 *   - which refunds on the payment have no record here (block any new refund), and
 *   - which owed item each such refund settles (so Check Razorpay can record it).
 *
 * ⚠️ KEYED ON THE RAZORPAY REFUND ID. A refund id already stored anywhere on the order
 * (a cancellation, the order-level refund, a return, an offline reference) is "known"
 * and is never matched again, which is what makes a second Check Razorpay a no-op.
 *
 * ⚠️ EXACT AMOUNTS ONLY. A note-less refund is matched to an owed item only when its
 * amount is exactly that item's amount — or, once Razorpay has processed it, exactly the
 * sum of EVERY cancelled line still owed (one dashboard refund for several lines). A partial refund (₹10,000 back against ₹32,000
 * owed) is reported, never guessed at: splitting it across items, or calling the item
 * settled, would each be wrong in a way nobody notices.
 */

import { refundableValuePaise } from './orderTransfer.js';

const str = (v) => (v == null ? '' : String(v._id ?? v));

/** Cancellation refund states that still owe the customer money. */
export const DUE_STATUSES = new Set(['pending', 'failed']);

/** A refund that moved, or is moving, money. `failed` refunds moved nothing. */
export const isLiveRefund = (r) => !!r?.id && r.status !== 'failed';

/** Σ amount (paise) of Razorpay refund entities. */
export const sumPaise = (refunds) =>
  (refunds || []).reduce((n, r) => n + (Number(r?.amount) || 0), 0);

/**
 * Every Razorpay refund id this order already accounts for.
 * @param {object} order
 * @param {Array<object>} [siblingReturns] - ReturnRequests on the order (`refund` selected)
 * @returns {Set<string>}
 */
export function knownGatewayRefundIds(order, siblingReturns = []) {
  const ids = new Set();
  const add = (v) => { if (v && /^rfnd_/.test(String(v).trim())) ids.add(String(v).trim()); };

  add(order?.refundDetails?.transactionId);
  add(order?.refundDetails?.offlineReference);
  // A price-correction payout (#949) made as a Razorpay refund is money this order already
  // accounts for. Without this the check could place it on an owed cancellation line too.
  for (const pc of order?.priceCorrections || []) add(pc?.payoutReference);
  for (const c of order?.cancellations || []) {
    add(c?.refund?.razorpayRefundId);
    add(c?.refund?.offlineReference);
  }
  for (const rr of siblingReturns || []) {
    add(rr?.refund?.razorpayRefundId);
    add(rr?.refund?.offlineReference);
  }
  return ids;
}

/**
 * Live refunds on the payment that this order has no record of.
 * @param {Array<object>} refunds - Razorpay refund entities for the payment
 * @param {Set<string>|Array<string>} knownIds
 */
export function unrecordedGatewayRefunds(refunds, knownIds) {
  const known = knownIds instanceof Set ? knownIds : new Set(knownIds || []);
  return (refunds || []).filter((r) => isLiveRefund(r) && !known.has(r.id));
}

/** What a cancellation record is owed, in paise. */
export const cancellationOwedPaise = (c) => {
  const claimed = Math.floor(Number(c?.refund?.amountPaise) || 0);
  return claimed > 0 ? claimed : refundableValuePaise(c);
};

/** Our status for a Razorpay refund status. */
export const localStatusFor = (gatewayStatus) => (gatewayStatus === 'processed' ? 'completed' : 'processing');

/**
 * Work out what Check Razorpay should record.
 *
 * @param {object} order
 * @param {Array<object>} refunds - Razorpay refund entities for the order's payment
 * @param {Set<string>} knownIds - from knownGatewayRefundIds
 * @param {object} opts
 * @param {number} opts.orderOwedPaise - what a whole-order refund would send (the capture)
 * @returns {{
 *   adopt: Array<{ kind: 'cancellation', cancellationId: string, refund: object }
 *              | { kind: 'cancellations', lines: Array<{ cancellationId: string, amountPaise: number }>, refund: object }
 *              | { kind: 'order', refund: object }>,
 *   settle: Array<{ cancellationId: string, refund: object, status: 'completed'|'failed' }>,
 *   unmatched: Array<object>,
 * }}
 */
export function planReconcile(order, refunds, knownIds, { orderOwedPaise = 0 } = {}) {
  const adopt = [];
  const settle = [];
  const unmatched = [];
  const cancellations = order?.cancellations || [];

  // 1. Refunds we already hold as `processing` that Razorpay has since finished. The
  //    webhook normally does this; a note-less (dashboard) refund has no webhook route.
  //    Also a Refund press whose REPLY was lost: the record is `processing` with no
  //    refund id, and Razorpay holds a refund whose notes name this cancellation.
  const claimedIds = new Set();
  for (const c of cancellations) {
    if (c?.refund?.status !== 'processing') continue;
    let r;
    if (c.refund.razorpayRefundId) {
      r = (refunds || []).find((x) => x?.id === c.refund.razorpayRefundId);
    } else {
      r = unrecordedGatewayRefunds(refunds, knownIds)
        .find((x) => !claimedIds.has(x.id) && String(x?.notes?.cancellationId || '') === str(c._id));
      if (!r) continue;
      claimedIds.add(r.id);
      if (r.status !== 'processed' && r.status !== 'failed') {
        // Still settling at Razorpay: record its id now, so it is never matched elsewhere.
        settle.push({ cancellationId: str(c._id), refund: r, status: 'processing' });
        continue;
      }
    }
    if (r?.status === 'processed') settle.push({ cancellationId: str(c._id), refund: r, status: 'completed' });
    else if (r?.status === 'failed') settle.push({ cancellationId: str(c._id), refund: r, status: 'failed' });
  }

  // 2. Refunds with no record here, oldest first so the earliest settles the earliest.
  const fresh = unrecordedGatewayRefunds(refunds, knownIds)
    .filter((r) => !claimedIds.has(r.id))
    .sort((a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0));

  const taken = new Set();
  const due = cancellations
    .filter((c) => DUE_STATUSES.has(c?.refund?.status))
    .sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0));
  const orderDue = !cancellations.length
    && order?.status === 'cancelled'
    && order?.paymentStatus === 'paid'
    && (!order.refundDetails?.status || DUE_STATUSES.has(order.refundDetails.status));
  let orderTaken = false;

  for (const r of fresh) {
    const notes = r.notes || {};

    // Another record's refund (a return, an extra charge) — its own flow owns it.
    if (notes.returnId || notes.extraChargeId) { unmatched.push(r); continue; }

    // Our own API refund whose reply was lost: it names its record.
    if (notes.cancellationId) {
      const c = due.find((x) => str(x._id) === String(notes.cancellationId) && !taken.has(str(x._id)));
      if (c) { taken.add(str(c._id)); adopt.push({ kind: 'cancellation', cancellationId: str(c._id), refund: r }); }
      else unmatched.push(r);
      continue;
    }

    // Note-less (dashboard) or order-level: exact amount match only.
    const amount = Number(r.amount) || 0;
    const c = due.find((x) => !taken.has(str(x._id)) && cancellationOwedPaise(x) === amount);
    if (c) {
      taken.add(str(c._id));
      adopt.push({ kind: 'cancellation', cancellationId: str(c._id), refund: r });
      continue;
    }
    if (orderDue && !orderTaken && orderOwedPaise > 0 && amount === orderOwedPaise) {
      orderTaken = true;
      adopt.push({ kind: 'order', refund: r });
      continue;
    }

    // ONE dashboard refund for SEVERAL lines: staff pressed Refund on each cancelled
    // line, Razorpay refused, and Accounts then refunded the total in one go. Still
    // exact: it must equal what EVERY line still owed adds up to — never a subset, which
    // could be ambiguous — and Razorpay must have finished it, because a refund still
    // settling would have its webhook later act on one line with the whole amount.
    const open = due.filter((x) => !taken.has(str(x._id)));
    if (r.status === 'processed' && open.length > 1
      && open.every((x) => cancellationOwedPaise(x) > 0)
      && open.reduce((n, x) => n + cancellationOwedPaise(x), 0) === amount) {
      for (const x of open) taken.add(str(x._id));
      adopt.push({
        kind: 'cancellations',
        lines: open.map((x) => ({ cancellationId: str(x._id), amountPaise: cancellationOwedPaise(x) })),
        refund: r,
      });
      continue;
    }
    unmatched.push(r);
  }

  return { adopt, settle, unmatched };
}

export default {
  DUE_STATUSES, isLiveRefund, sumPaise, knownGatewayRefundIds, unrecordedGatewayRefunds,
  cancellationOwedPaise, localStatusFor, planReconcile,
};
