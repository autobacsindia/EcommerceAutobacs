/**
 * Team workflow — where each order line stands, derived, never stored.
 *
 * `Order.workflow` records only the TEAMS' decisions (stock check, the customer's
 * choice, accounts' approval). What physically happened lives where it always has:
 * `shipments[]` (what left, what arrived) and `cancellations[]` (what was cancelled
 * and refunded). A line's stage is computed from all three every time, so an admin
 * shipping or cancelling from the admin panel moves the team view along with no
 * extra write — the two panels cannot drift apart.
 *
 * Pure functions: no I/O.
 */

import { inCancelWindow } from './preOrder.js';
import { shippedQuantityByItem, deliveredQuantityByItem, SHIPMENT_STATUS, remainingForPart, committedTally } from './orderFulfilment.js';
import { cancelledQuantityByItem } from './orderCancellation.js';
import { isSplit, partsState, partsView, waitingText, activeParts, shipsBeforePay } from './supplierParts.js';

export const STOCK = Object.freeze({
  PENDING: 'pending',
  IN_STOCK: 'in_stock',
  // We hold it ourselves: no supplier, no supplier payment — procurement packs and
  // dispatches it with a courier + tracking number, then operations follows it.
  OWN_STOCK: 'own_stock',
  ORDERED: 'ordered',
  OUT_OF_STOCK: 'out_of_stock',
});

/** Every stage a line can be in, in the order the team works through them. */
export const STAGE = Object.freeze({
  // procurement: a pre-order the customer can still cancel for free (config/preOrder.js)
  PRE_ORDER_WAIT: 'preorder_wait',
  STOCK_CHECK: 'stock_check',           // procurement: is it available?
  TO_SHIP: 'to_ship',                   // procurement: in stock — order it / upload proof
  OWN_STOCK: 'own_stock',               // procurement: our warehouse — pack it, add courier + tracking
  PAYMENT_PENDING: 'payment_pending',   // supplier payment raised, waiting for accounts / admin to pay
  WITH_SUPPLIER: 'with_supplier',       // procurement: ordered, waiting for the supplier's proof
  CUSTOMER_DECISION: 'customer_decision', // sales: out of stock — wait or refund?
  // sales / marketing head: the product was changed to a dearer one, the customer has to pay first
  CUSTOMER_PAYMENT: 'customer_payment',
  ACCOUNTS_APPROVAL: 'accounts_approval', // accounts: approve the refund
  SHIPPED: 'shipped',                   // in transit (operations follows up)
  DELIVERED: 'delivered',
  CANCELLED: 'cancelled',               // refunded / cancelled
  // The customer sent it back (Order.status 'returned'). After Delivered, so the
  // journey up to it stays on screen; its label says whether the refund has gone out.
  RETURNED: 'returned',
});

export const STAGE_LABELS = Object.freeze({
  [STAGE.PRE_ORDER_WAIT]: 'Pre-order — do not buy yet',
  [STAGE.STOCK_CHECK]: 'New Order',
  [STAGE.TO_SHIP]: 'In Stock',
  [STAGE.OWN_STOCK]: 'Our Warehouse',
  [STAGE.PAYMENT_PENDING]: 'Payment Pending',
  [STAGE.WITH_SUPPLIER]: 'Ordered From Supplier',
  [STAGE.CUSTOMER_DECISION]: 'Out of stock — ask customer',
  [STAGE.CUSTOMER_PAYMENT]: 'Product changed — customer to pay first',
  [STAGE.ACCOUNTS_APPROVAL]: 'Refund — waiting for accounts',
  [STAGE.SHIPPED]: 'Dispatched',
  [STAGE.DELIVERED]: 'Delivered',
  // Plain fallback for screens that do not read the refund (see cancelledLabel). It never
  // says "refunded": a line is cancelled the moment Accounts approves, which is before
  // any money has moved.
  [STAGE.CANCELLED]: 'Cancelled',
  // Plain fallback for screens that do not read the return's refund (see returnedLabel).
  [STAGE.RETURNED]: 'Returned',
});

/**
 * Where the refund of a returned order stands. Only `refunded` may ever be shown as
 * "refunded": it means the money has actually gone out.
 */
export const RETURN_REFUND = Object.freeze({
  PENDING: 'pending',
  REFUNDED: 'refunded',
  UNKNOWN: 'unknown', // a legacy return with nothing recorded about its refund
});

const RETURNED_LABELS = Object.freeze({
  [RETURN_REFUND.PENDING]: 'Returned — refund pending',
  [RETURN_REFUND.REFUNDED]: 'Returned — refunded',
  [RETURN_REFUND.UNKNOWN]: STAGE_LABELS[STAGE.RETURNED],
});

export const returnedLabel = (refund) => RETURNED_LABELS[refund] || STAGE_LABELS[STAGE.RETURNED];

/**
 * Where the refund of a CANCELLED line stands. As with returns, only `refunded` may be
 * shown as "refunded": Razorpay processed it, or an offline payout was recorded.
 */
export const CANCEL_REFUND = Object.freeze({
  NONE: 'none',             // nothing was owed, or nothing is known about a refund
  PENDING: 'pending',       // owed, not sent yet
  PROCESSING: 'processing', // sent to Razorpay, not confirmed yet
  FAILED: 'failed',         // the last attempt failed
  REFUNDED: 'refunded',     // the money has gone back
});

const CANCELLED_LABELS = Object.freeze({
  [CANCEL_REFUND.NONE]: STAGE_LABELS[STAGE.CANCELLED],
  [CANCEL_REFUND.PENDING]: 'Cancelled — refund not sent yet',
  [CANCEL_REFUND.PROCESSING]: 'Cancelled — refund on its way',
  [CANCEL_REFUND.FAILED]: 'Cancelled — refund failed',
  [CANCEL_REFUND.REFUNDED]: 'Cancelled — refunded',
});

export const cancelledLabel = (refund) => CANCELLED_LABELS[refund] || STAGE_LABELS[STAGE.CANCELLED];

// Worst first: one unpaid refund among several is what the label must say.
const CANCEL_REFUND_ORDER = [CANCEL_REFUND.FAILED, CANCEL_REFUND.PENDING, CANCEL_REFUND.PROCESSING, CANCEL_REFUND.REFUNDED];
const REFUND_STATUS_STATE = Object.freeze({
  failed: CANCEL_REFUND.FAILED,
  pending: CANCEL_REFUND.PENDING,
  processing: CANCEL_REFUND.PROCESSING,
  completed: CANCEL_REFUND.REFUNDED,
});

/** The least-settled of several refund states (NONE when there are none). */
export const worstCancelRefund = (states) =>
  CANCEL_REFUND_ORDER.find((s) => (states || []).includes(s)) || CANCEL_REFUND.NONE;

/**
 * The refund state of one cancelled line (or, with no `itemId`, of the whole order),
 * read from records that already exist — nothing is computed about money here.
 *
 * Per-line cancellation records (`cancellations[].refund`) win. A whole-order cancel
 * has none, so it falls back to the order-level refund (`refundDetails`, and
 * `paymentStatus` 'refunded'); a cancelled order that was paid and has no refund record
 * at all still owes its refund. An order that was never paid owes nothing.
 */
export function cancelRefundState(order, itemId = null) {
  const id = itemId == null ? null : idOf(itemId);
  const records = (order?.cancellations || [])
    .filter((c) => c.refund?.status && (id == null || (c.lines || []).some((l) => idOf(l.itemId) === id)));
  // A record that says nothing was owed ('not_applicable') settles it: never "pending".
  if (records.length) return worstCancelRefund(records.map((c) => REFUND_STATUS_STATE[c.refund.status]).filter(Boolean));

  // `requestedAt` marks a real refund record; legacy orders carry a phantom status without it.
  const whole = order?.refundDetails?.requestedAt ? order.refundDetails.status : null;
  if (order?.paymentStatus === 'refunded' || whole === 'completed') return CANCEL_REFUND.REFUNDED;
  if (REFUND_STATUS_STATE[whole]) return REFUND_STATUS_STATE[whole];
  return order?.paymentStatus === 'paid' ? CANCEL_REFUND.PENDING : CANCEL_REFUND.NONE;
}

/** Return requests that never took the goods back: they carry no refund either way. */
const DEAD_RETURN_STATUSES = new Set(['rejected', 'cancelled']);

/**
 * The refund state of a returned order, from its ReturnRequests (`status`,
 * `refund.status`). Refunded only when EVERY live return's refund has completed —
 * Razorpay confirmed it, or the offline payout (bank transfer: the admin paid and
 * recorded the UTR, returnPayoutService) was recorded. `processing`, a payout
 * waiting for the admin, or a rejected payout are all still pending.
 *
 * `order.refundDetails` mirrors only the latest return's refund, so it is read only
 * for a legacy order with no ReturnRequest at all.
 */
export function returnRefundState(order, returns = []) {
  const live = (returns || []).filter((r) => !DEAD_RETURN_STATUSES.has(r?.status));
  if (live.length) {
    return live.every((r) => r.refund?.status === 'completed') ? RETURN_REFUND.REFUNDED : RETURN_REFUND.PENDING;
  }
  const legacy = order?.refundDetails?.status;
  if (legacy === 'completed') return RETURN_REFUND.REFUNDED;
  if (legacy) return RETURN_REFUND.PENDING;
  return RETURN_REFUND.UNKNOWN;
}

/** Which team's queue each open stage lands in. */
export const STAGE_TEAM = Object.freeze({
  [STAGE.PRE_ORDER_WAIT]: 'procurement',
  [STAGE.STOCK_CHECK]: 'procurement',
  [STAGE.TO_SHIP]: 'procurement',
  [STAGE.OWN_STOCK]: 'procurement',
  // Accounts approves and the admin pays, but procurement follows it up with them.
  [STAGE.PAYMENT_PENDING]: 'procurement',
  [STAGE.WITH_SUPPLIER]: 'procurement',
  [STAGE.CUSTOMER_DECISION]: 'sales',
  [STAGE.CUSTOMER_PAYMENT]: 'sales',
  [STAGE.ACCOUNTS_APPROVAL]: 'accounts',
});

/**
 * Stages that wait on the CUSTOMER. A website order has no seller, so there the
 * marketing head chases them; a seller's order stays with sales.
 */
export const CUSTOMER_STAGES = Object.freeze(new Set([STAGE.CUSTOMER_DECISION, STAGE.CUSTOMER_PAYMENT]));

/** Order states after which no team has anything left to do. */
const FINISHED_ORDER_STATUSES = new Set(['cancelled', 'returned', 'delivered']);

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** How the first history entry starts when the order was let ship before payment (older entries too). */
export const SHIP_BEFORE_PAYMENT_NOTE = 'Ship before payment';
/** Did this order reach the teams unpaid? Its first entry must then never read "Paid". */
export const enteredUnpaid = (entry) => entry?.action === 'entered' && String(entry.note || '').startsWith(SHIP_BEFORE_PAYMENT_NOTE);

/** A fresh workflow for an order that has just been paid: every line awaits a stock check. */
export const initialWorkflow = (order, now = new Date()) => ({
  enteredAt: now,
  open: true,
  lines: (order?.items || []).map((item) => ({ itemId: item._id, stock: STOCK.PENDING })),
  history: [{ at: now, action: 'entered', note: 'Paid — waiting for a stock check' }],
});

/**
 * The stage of one workflow line.
 *
 * Physical facts win over team decisions: a line that has been cancelled, delivered or
 * shipped is in that stage whatever the stock check said, because that is what the
 * customer actually has. Only units still owed are steered by the workflow.
 */
export function lineStage(order, wfLine, quantities = null) {
  const q = quantities || {
    shipped: shippedQuantityByItem(order),
    delivered: deliveredQuantityByItem(order),
    cancelled: cancelledQuantityByItem(order),
  };
  const id = idOf(wfLine.itemId);
  const item = (order?.items || []).find((i) => idOf(i._id) === id);
  const ordered = item?.quantity || 0;
  const live = ordered - (q.cancelled.get(id) || 0);

  if (live <= 0) return STAGE.CANCELLED;
  const committed = q.shipped.get(id) || 0;
  if (committed >= live) {
    return (q.delivered.get(id) || 0) >= live ? STAGE.DELIVERED : STAGE.SHIPPED;
  }

  // The product was changed and the customer still owes the difference: no team may buy
  // or ship it. No action is offered in this stage, so every existing check refuses it.
  if (wfLine.customerPaymentAt) return STAGE.CUSTOMER_PAYMENT;

  // Nor may anyone buy for a pre-order while the customer can still cancel it free. The
  // clock alone ends this stage: the line is then an ordinary new order.
  if (inCancelWindow(order)) return STAGE.PRE_ORDER_WAIT;

  // Bought from several suppliers (utils/supplierParts.js): the line follows its
  // active parts — any payment waiting → Payment Pending; every part paid →
  // Ordered From Supplier; otherwise still to order. Our warehouse / out of stock
  // override the parts, which then stay only as history.
  if (isSplit(wfLine) && wfLine.stock !== STOCK.OWN_STOCK && wfLine.stock !== STOCK.OUT_OF_STOCK) {
    const parts = partsState(wfLine.parts);
    if (parts.paymentPending) return STAGE.PAYMENT_PENDING;
    if (parts.allOrdered) return STAGE.WITH_SUPPLIER;
    return STAGE.TO_SHIP;
  }

  // A supplier payment raised and not yet paid (paymentRequestService sets and
  // clears this). Once paid, the line is ordered from that supplier.
  // When the supplier agreed to ship first and be paid later, it counts as ordered now.
  if (wfLine.supplierPaymentAt && wfLine.stock !== STOCK.OUT_OF_STOCK) {
    return wfLine.supplierPayLaterAt ? STAGE.WITH_SUPPLIER : STAGE.PAYMENT_PENDING;
  }

  switch (wfLine.stock) {
    case STOCK.IN_STOCK: return STAGE.TO_SHIP;
    case STOCK.OWN_STOCK: return STAGE.OWN_STOCK;
    case STOCK.ORDERED: return STAGE.WITH_SUPPLIER;
    case STOCK.OUT_OF_STOCK:
      if (!wfLine.refundRequestedAt) return STAGE.CUSTOMER_DECISION;
      // Approval claimed: the cancellation is being recorded (or failed and will be
      // released). Either way it is still accounts' line until it resolves.
      return STAGE.ACCOUNTS_APPROVAL;
    default:
      return STAGE.STOCK_CHECK;
  }
}

/** Does any supplier of this line ship before it is paid — is its payment still open? */
export const supplierUnpaid = (wfLine) => (isSplit(wfLine)
  ? activeParts(wfLine.parts).some(shipsBeforePay)
  : Boolean(wfLine?.supplierPaymentAt && wfLine.supplierPayLaterAt));

/**
 * Have the goods a supplier payment is for already left (in any parcel handed over, lost
 * ones too — the supplier did its part)? `partId` narrows a part-shipped item to one supplier.
 */
export const goodsLeft = (order, itemIds = [], partId = null) => {
  const ids = new Set(itemIds.map(idOf));
  return (order?.shipments || []).some((s) => s.status !== SHIPMENT_STATUS.PACKED
    && (s.lines || []).some((l) => ids.has(idOf(l.itemId)) && (!partId || !l.partId || idOf(l.partId) === idOf(partId))));
};

/**
 * Bought from two or more suppliers at once: each supplier ships its own part, so
 * the line is dispatched PART BY PART — one parcel per part, with its own proof,
 * courier and tracking number. A line split once but now down to one active part
 * (a supplier changed) ships like any other line.
 */
export const shipsByPart = (wfLine) => isSplit(wfLine) && activeParts(wfLine.parts).length > 1;

/**
 * Each active part's parcel on a part-shipped line: partId → the newest parcel that
 * carries it and is not lost (null when it has none yet).
 */
export function partParcels(order, itemId) {
  const id = idOf(itemId);
  const out = new Map();
  for (const s of order?.shipments || []) {
    if (s.status === SHIPMENT_STATUS.LOST) continue;
    for (const l of s.lines || []) {
      if (!l.partId || idOf(l.itemId) !== id) continue;
      const prev = out.get(idOf(l.partId));
      if (!prev || (s.sequence || 0) > (prev.sequence || 0)) out.set(idOf(l.partId), s);
    }
  }
  return out;
}

/** "(1 of 2 parts shipped)" / "(1 of 2 parts delivered)" while a part-shipped line is part way. */
function partsShipNote(wfLine, stage, parcels) {
  const active = activeParts(wfLine.parts);
  const went = active.filter((p) => parcels.has(idOf(p._id))).length;
  if (stage === STAGE.SHIPPED) {
    const arrived = active.filter((p) => parcels.get(idOf(p._id))?.status === SHIPMENT_STATUS.DELIVERED).length;
    return arrived > 0 && arrived < active.length ? ` (${arrived} of ${active.length} parts delivered)` : '';
  }
  if (stage === STAGE.DELIVERED || stage === STAGE.CANCELLED) return '';
  return went > 0 ? ` (${went} of ${active.length} parts shipped)` : '';
}

/** Units of a line still owed and not yet in a parcel — what a proof upload would ship. */
export function unshippedQuantity(order, itemId) {
  const id = idOf(itemId);
  const item = (order?.items || []).find((i) => idOf(i._id) === id);
  if (!item) return 0;
  const shipped = shippedQuantityByItem(order).get(id) || 0;
  const cancelled = cancelledQuantityByItem(order).get(id) || 0;
  return Math.max(0, (item.quantity || 0) - shipped - cancelled);
}

/**
 * Every line with its stage, plus the order-level picture: which teams still have
 * work, and whether the order belongs in the open queue at all.
 */
export function workflowView(order, { returnRefund = RETURN_REFUND.UNKNOWN } = {}) {
  const wf = order?.workflow;
  if (!wf?.enteredAt) return null;

  const quantities = {
    shipped: shippedQuantityByItem(order),
    delivered: deliveredQuantityByItem(order),
    cancelled: cancelledQuantityByItem(order),
  };
  // Counted once per order, and only if some line ships part by part.
  let committed = null;
  const tally = () => (committed ??= committedTally(order));
  const finished = FINISHED_ORDER_STATUSES.has(order.status);
  const returned = order.status === 'returned';
  // A cancelled line's label says where ITS refund stands; the order's one pill says the
  // least-settled of them.
  const cancelStates = [];
  const labelOf = (stage, itemId) => {
    if (stage === STAGE.RETURNED) return returnedLabel(returnRefund);
    if (stage === STAGE.CANCELLED) {
      return cancelledLabel(itemId === undefined ? worstCancelRefund(cancelStates) : cancelRefundState(order, itemId));
    }
    return STAGE_LABELS[stage];
  };

  const lines = (wf.lines || []).map((l) => {
    let stage = lineStage(order, l, quantities);
    if (finished) {
      // A finished order has no open work. A whole-order cancel predates or bypasses
      // per-line records, so its lines read as cancelled. A delivered or returned
      // order keeps genuinely cancelled lines; everything else on it was delivered
      // (including legacy orders marked delivered with no parcels at all) — and, on
      // a returned order, then sent back. A return is NOT a cancellation: the goods
      // reached the customer, so the journey up to Delivered stays.
      if (order.status === 'cancelled') stage = STAGE.CANCELLED;
      else if (stage !== STAGE.CANCELLED) stage = returned ? STAGE.RETURNED : STAGE.DELIVERED;
    }
    if (stage === STAGE.CANCELLED) cancelStates.push(cancelRefundState(order, l.itemId));
    const split = isSplit(l) && !finished;
    const parts = split ? partsState(l.parts) : null;
    const byPart = shipsByPart(l);
    // How far a part-shipped line's parcels have got wins; else "(1 of 2 parts ordered)".
    const parcels = byPart ? partParcels(order, l.itemId) : null;
    const shipNote = byPart && !finished ? partsShipNote(l, stage, parcels) : '';
    const partsNote = shipNote || (parts && parts.active.length > 1 && [STAGE.PAYMENT_PENDING, STAGE.TO_SHIP].includes(stage)
      ? ` (${parts.active.length - parts.waiting.length} of ${parts.active.length} parts ordered)` : '');
    let partNo = 0;
    return {
      ...l,
      itemId: idOf(l.itemId),
      stage,
      stageLabel: `${labelOf(stage, l.itemId)}${partsNote}${stage === STAGE.WITH_SUPPLIER && supplierUnpaid(l) ? ' — not paid yet' : ''}`,
      supplierUnpaid: supplierUnpaid(l),
      split: isSplit(l),
      shipByPart: byPart,
      supplierParts: partsView(l).map((p) => {
        if (!byPart || p.status !== 'active') return p;
        partNo += 1;
        const parcel = parcels.get(p.id);
        return {
          ...p,
          partNo,
          // Units of this part still to dispatch (0 once its parcel has gone).
          unshipped: finished ? 0 : remainingForPart(order, l.itemId, p.id, { tally: tally(), cancelled: quantities.cancelled }),
          parcel: parcel ? {
            id: idOf(parcel._id),
            sequence: parcel.sequence,
            status: parcel.status,
            courier: parcel.carrier?.name || '',
            trackingNumber: parcel.trackingNumber || '',
            shippedAt: parcel.shippedAt || null,
            deliveredAt: parcel.deliveredAt || null,
          } : null,
        };
      }),
      // A split line ships only once EVERY active part is paid: what it still waits for.
      // Not for a part-shipped line: each paid part goes on its own meanwhile.
      partsWaiting: !byPart && parts && !parts.allOrdered && [STAGE.TO_SHIP, STAGE.PAYMENT_PENDING].includes(stage) ? waitingText(l.parts) || 'a supplier part' : '',
    };
  });

  const inTransit = finished ? [] : (order.shipments || []).filter((s) => s.status === SHIPMENT_STATUS.SHIPPED);

  const needs = new Set();
  for (const l of lines) {
    const team = STAGE_TEAM[l.stage];
    if (team) needs.add(team);
  }
  if (inTransit.length) needs.add('operations');

  return {
    lines,
    needs: [...needs],
    inTransitShipmentIds: inTransit.map((s) => idOf(s._id)),
    open: needs.size > 0,
    summary: summarise(lines, inTransit.length, labelOf),
    summaryStage: summaryStage(lines, inTransit.length).stage,
    // Only meaningful on a returned order: whether its refund has gone out.
    returnRefund: returned ? returnRefund : null,
  };
}

/** One short phrase for a list row: the most urgent thing about the order. */
/** The stage that best describes the whole order — what its one pill shows (and is coloured by). */
function summaryStage(lines, inTransit) {
  const order = [
    STAGE.PRE_ORDER_WAIT, STAGE.STOCK_CHECK, STAGE.CUSTOMER_DECISION, STAGE.CUSTOMER_PAYMENT, STAGE.ACCOUNTS_APPROVAL,
    STAGE.OWN_STOCK, STAGE.TO_SHIP, STAGE.PAYMENT_PENDING, STAGE.WITH_SUPPLIER,
  ];
  for (const stage of order) {
    const n = lines.filter((l) => l.stage === stage).length;
    if (n) return { stage, n };
  }
  if (inTransit) return { stage: STAGE.SHIPPED };
  if (lines.some((l) => l.stage === STAGE.RETURNED)) return { stage: STAGE.RETURNED };
  if (lines.length && lines.every((l) => l.stage === STAGE.CANCELLED)) return { stage: STAGE.CANCELLED };
  if (lines.some((l) => l.stage === STAGE.DELIVERED)) return { stage: STAGE.DELIVERED };
  return { stage: STAGE.SHIPPED };
}

function summarise(lines, inTransit, labelOf = (stage) => STAGE_LABELS[stage]) {
  const { stage, n } = summaryStage(lines, inTransit);
  return n && lines.length > 1 ? `${labelOf(stage)} (${n} of ${lines.length})` : labelOf(stage);
}
