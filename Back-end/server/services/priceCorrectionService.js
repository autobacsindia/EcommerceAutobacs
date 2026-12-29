/**
 * Price corrections — money sent back on a LIVE order because one product was charged
 * too much (the offer was not applied, the price was wrong). The customer keeps the
 * product; only what they finally paid for it goes down.
 *
 * Example: order ₹11,950, the offer on one product was missed by ₹800. Staff raise a
 * correction of ₹800 on that line, Accounts approve it, the money is sent by bank/UPI
 * and the reference is recorded. The order still says it was charged ₹11,950; the
 * correction says ₹800 went back; every "final amount" is derived from the two.
 *
 * ── THE RULES ───────────────────────────────────────────────────────────────────────
 *  - The order is never rewritten (Order.priceCorrections has the reasons).
 *  - The amount is the client's REQUEST. The ceiling is computed here, from the order:
 *    what the customer paid for the units of that line they still have, less earlier
 *    corrections on it, and never more than the order still has left to refund.
 *  - Three steps, each one compare-and-set, so a double click or two people at once
 *    change a record only once:
 *      raise    waiting for approval — commits no money
 *      approve  MONEY: from here it counts against every other refund on the order
 *               (refundMathService), claimed on the refund fence like any refund
 *      pay      records how the money went back (method + reference). Nothing is sent
 *               to the gateway from here.
 *  - Paid by bank/UPI/cash only for now. The Razorpay path, and undoing a payout
 *    recorded by mistake, are separate changes.
 *
 *  - Maker-checker: a staff member never approves a correction they raised themselves.
 *    The admin (the owner's login) is the one exception.
 *
 * `pay` and the Payment row. The correction turning `paid` and the Payment row's refunded
 * total going up are ONE transaction (the record, its `paymentIncremented` mark and the
 * $inc), so a crash can never leave one without the other. If that transaction itself
 * cannot run, the record is still written alone — the money has already moved and must
 * never go unrecorded — the failure is reported, and `settlePaymentRecord` (mark + $inc,
 * again one transaction) puts the Payment row right when the same payout is sent again.
 * An order paid in several Razorpay payments has no single Payment row the money belongs
 * to, so its row is left alone; the order's own records carry the correction.
 *
 * Customer messages, Roav Points, lifetime spend and reports read the record in later
 * changes.
 */
import mongoose from 'mongoose';
import * as Sentry from '@sentry/node';
import orderRepository from '../repositories/orderRepository.js';
import paymentRepository from '../repositories/paymentRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import auditLogger from './auditLogger.js';
import { syncOrderPaymentStatus } from './orderPaymentStatusService.js';
import AppError from '../utils/AppError.js';
import { matchOrderLine, refundableForLines, remainingRefundable } from './refundMathService.js';
import { liveQuantityByItem } from '../utils/orderCancellation.js';
import { committedCorrectionsPaise, committedFeeCorrectionsPaise, isFeeCorrection, payoutDateProblem } from '../utils/priceCorrection.js';
import { knownGatewayRefundIds } from '../utils/refundReconcile.js';
import { gstSplitPaise } from '../utils/extraCharge.js';
import { isSplitPaid } from '../utils/splitPayment.js';
import { toPaise, fromPaise } from '../utils/money.js';
import { STAFF_TEAMS } from '../config/staff.js';
import {
  CLIENT_KEY_PATTERN, CORRECTION_ELIGIBLE_ORDER_STATUSES, CORRECTION_GST_RATE, CORRECTION_REASONS,
  CORRECTION_STATUS as S, CORRECTION_PAYOUT_METHODS, CORRECTION_PAYOUT_RAZORPAY,
  DELIVERY_FEE_GST_RATE, DELIVERY_FEE_REASON, LINE_CORRECTION_REASONS, RAZORPAY_REFUND_ID_PATTERN,
  correctionPayoutLabel, MAX_CORRECTIONS_PER_ORDER, MAX_CORRECTION_NOTE_CHARS,
  MAX_CORRECTION_REFERENCE_CHARS, MAX_CREDIT_NOTE_CHARS, MIN_CORRECTION_NOTE_CHARS,
} from '../config/priceCorrection.js';
import { PRODUCT_CHANGE_REASON } from '../config/productChange.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

const RACE = 'This changed while you were looking at it. Reload the order and try again.';
const REFUND_RACE = 'Another refund on this order just went through. Reload the order and check the amount again.';
const SELF_APPROVAL = 'You raised this correction, so someone else in Accounts or the admin has to approve it.';
const PAYMENT_REASON = 'price_correction_offline';
const QUEUE_PAGE = 25;
/** Refund states of a return that have already drawn on the order (as refundMathService counts them). */
const RETURN_COMMITTED = ['processing', 'completed'];

// ── Who ──────────────────────────────────────────────────────────────────────────────
const isAdmin = (u) => u?.role === 'admin';
const onTeam = (u, team) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === team;
const isHeadOf = (u, team) => onTeam(u, team) && u.staff.isHead === true;

export const can = {
  /** Sees corrections on an order: the people who raise or decide them, and the sales head. */
  view: (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS)
    || isHeadOf(u, STAFF_TEAMS.MARKETING) || isHeadOf(u, STAFF_TEAMS.SALES),
  /** Asks for one on a PRODUCT: admin, Accounts, the Marketing head. Delivery fees: `accounts` only. */
  raise: (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS) || isHeadOf(u, STAFF_TEAMS.MARKETING),
  accounts: (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS),
  /**
   * May send the customer money back: anyone in Accounts, member or head, at any amount,
   * and the admin (owner, 2026-12-11 — was a ₹25,000 member limit). The amount is kept in
   * the signature so every refund path asks the same question.
   */
  send: (u, _amountRupees) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS),
};
const actorId = (u) => idOf(u?._id ?? u?.id);
/** Maker-checker: whoever raised a correction does not approve it. The admin is exempt. */
const raisedBySelf = (c, u) => !isAdmin(u) && Boolean(actorId(u)) && idOf(c?.raisedBy) === actorId(u);
const LIMIT_MESSAGE = () => 'Only the accounts team or an admin can send customer refunds.';

// ── Reading ──────────────────────────────────────────────────────────────────────────
const findCorrection = (order, correctionId) => (order?.priceCorrections || [])
  .find((c) => idOf(c._id) === String(correctionId));

async function loadOrder(orderId) {
  const order = await orderRepository.findById(orderId);
  if (!order) throw fail('Order not found.', 404);
  return order;
}

/** The returns and the payment row every ceiling on this order is computed against. */
async function loadMoneyContext(order) {
  const [returns, payment] = await Promise.all([
    returnRequestRepository.find({ order: order._id }).select('refund items').lean(),
    order.payment ? paymentRepository.findById(order.payment) : null,
  ]);
  return { returns, payment };
}

/** Units of each line already returned AND refunded (or being refunded): they are no longer the customer's. */
function refundedReturnUnits(order, returns) {
  const gone = new Map();
  for (const rr of returns || []) {
    if (!RETURN_COMMITTED.includes(rr?.refund?.status)) continue;
    for (const it of rr.items || []) {
      const line = matchOrderLine(order.items || [], { itemId: it.orderItemId, product: it.product, variantId: it.variantId });
      if (!line?._id) continue;
      const key = idOf(line._id);
      gone.set(key, (gone.get(key) || 0) + (Number(it.quantity) || 0));
    }
  }
  return gone;
}

/**
 * MONEY: what each line can still be corrected by, in paise.
 *
 *   units    = ordered − cancelled − returned-and-refunded   (what the customer still has)
 *   paid     = what they paid for those units, after the order's discounts and after
 *              earlier approved/paid corrections on the line (refundMathService)
 *   ceiling  = min(paid, what the whole order still has left to refund)
 *
 * @returns {{ lines: Array, remainingPaise: number }}
 */
function lineCeilings(order, { returns, payment }) {
  const headroom = remainingRefundable(order, returns, null, payment);
  const remainingPaise = toPaise(headroom.remainingRupees);
  const live = liveQuantityByItem(order);
  const returned = refundedReturnUnits(order, returns);
  const lines = (order.items || []).map((item) => {
    const id = idOf(item._id);
    const units = Math.max(0, (live.get(id) || 0) - (returned.get(id) || 0));
    const paidPaise = units > 0
      ? toPaise(refundableForLines(order, [{ itemId: item._id, quantity: units }]).netRupees)
      : 0;
    return {
      lineId: id, name: item.name || '', units, paidPaise, ceilingPaise: Math.min(paidPaise, remainingPaise),
    };
  });
  return { lines, remainingPaise };
}

/** What one line can still be sent back, in paise (services/productChangeService.js asks before it raises one). */
export async function lineCeilingPaise(order, lineId) {
  const { lines } = lineCeilings(order, await loadMoneyContext(order));
  return lines.find((l) => l.lineId === idOf(lineId))?.ceilingPaise || 0;
}

const assertOpenOrder = (order) => {
  if (order.paymentStatus !== 'paid') {
    throw fail(`This order is not paid (payment status "${order.paymentStatus || 'pending'}"), so there is nothing to send back.`, 422);
  }
  if (!CORRECTION_ELIGIBLE_ORDER_STATUSES.includes(order.status)) {
    throw fail(`A price correction is for an order the customer is keeping. This order is "${order.status}" — use its refund instead.`, 409);
  }
};

/** Throws unless `amountPaise` fits on the line right now. */
function assertFits(order, context, lineId, amountPaise) {
  const { lines, remainingPaise } = lineCeilings(order, context);
  const line = lines.find((l) => l.lineId === String(lineId));
  if (!line) throw fail('That product is not on this order.', 400);
  if (line.units <= 0) throw fail(`"${line.name}" was cancelled or returned — there is nothing left on it to correct.`, 409);
  if (amountPaise > line.ceilingPaise) {
    // Say WHICH limit was hit: the product's own value, or what the order has left.
    throw fail(
      amountPaise > line.paidPaise
        ? `${rupees(fromPaise(amountPaise))} is more than the ${rupees(fromPaise(line.paidPaise))} the customer paid for "${line.name}".`
        : `${rupees(fromPaise(amountPaise))} is more than the ${rupees(fromPaise(remainingPaise))} still refundable on this order.`,
      422,
    );
  }
  return line;
}

/** The order's delivery fees as charged (GST included), in paise. */
const wholePaise = (n) => Math.max(0, Math.floor(Number(n) || 0));
// shippingCost is the fee figure inside totalAmount (the same one return refunds share out).
const feesChargedPaise = (order) => wholePaise(toPaise(order?.shippingCost ?? order?.deliveryFees?.total ?? 0));

/**
 * MONEY: what the order's DELIVERY FEES can still be corrected by, in paise.
 *
 *   fees     = the delivery fees the order charged (its snapshot, GST included)
 *   less       fee corrections already approved or paid
 *   less       the fee share already refunded with an our-fault return
 *   ceiling  = min(that, what the whole order still has left to refund)
 *
 * @returns {{ chargedPaise: number, leftPaise: number, ceilingPaise: number, remainingPaise: number }}
 */
function feeCeiling(order, { returns, payment }) {
  const remainingPaise = toPaise(remainingRefundable(order, returns, null, payment).remainingRupees);
  const chargedPaise = feesChargedPaise(order);
  const returnedPaise = (returns || [])
    .filter((rr) => RETURN_COMMITTED.includes(rr?.refund?.status))
    .reduce((sum, rr) => sum + wholePaise(toPaise(rr.refund?.shippingShare || 0)), 0);
  const leftPaise = Math.max(0, chargedPaise - committedFeeCorrectionsPaise(order) - returnedPaise);
  return { chargedPaise, leftPaise, ceilingPaise: Math.min(leftPaise, remainingPaise), remainingPaise };
}

/** Throws unless `amountPaise` fits in the order's delivery fees right now. */
function assertFeeFits(order, context, amountPaise) {
  const fee = feeCeiling(order, context);
  if (fee.chargedPaise <= 0) throw fail('This order charged no delivery fees, so there are none to send back.', 409);
  if (amountPaise > fee.ceilingPaise) {
    throw fail(
      amountPaise > fee.leftPaise
        ? `${rupees(fromPaise(amountPaise))} is more than the ${rupees(fromPaise(fee.leftPaise))} of delivery fees not yet sent back.`
        : `${rupees(fromPaise(amountPaise))} is more than the ${rupees(fromPaise(fee.remainingPaise))} still refundable on this order.`,
      422,
    );
  }
  return fee;
}

/**
 * GST rate inside the order's delivery fees, as a FRACTION (0.18): its own snapshot
 * (`gstOnFeesPercent`, a percent) else the standard rate.
 */
const feeGstRate = (order) => {
  const percent = Number(order?.deliveryFees?.gstOnFeesPercent);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent / 100 : DELIVERY_FEE_GST_RATE;
};

/** The right ceiling for a correction: its product line, or the delivery fees. */
const assertCorrectionFits = (order, context, c) => (isFeeCorrection(c)
  ? assertFeeFits(order, context, c.amountPaise)
  : assertFits(order, context, c.lineId, c.amountPaise));

// ── Shaping ──────────────────────────────────────────────────────────────────────────
function shape(c, actor) {
  const amount = fromPaise(c.amountPaise);
  const waiting = c.status === S.AWAITING_APPROVAL;
  const approved = c.status === S.APPROVED;
  return {
    id: idOf(c._id),
    sequence: c.sequence,
    lineId: isFeeCorrection(c) ? null : idOf(c.lineId),
    lineName: isFeeCorrection(c) ? 'Delivery fees' : c.lineName || '',
    deliveryFee: isFeeCorrection(c),
    amount,
    taxable: fromPaise(c.taxablePaise || 0),
    gst: fromPaise(c.gstPaise || 0),
    gstRate: c.gstRate || 0,
    reason: c.reason,
    reasonLabel: CORRECTION_REASONS[c.reason] || c.reason,
    note: c.note || '',
    status: c.status,
    raisedByName: c.raisedByName || '',
    raisedAt: c.raisedAt || null,
    decidedByName: c.decidedByName || '',
    decidedAt: c.decidedAt || null,
    decisionNote: c.decisionNote || '',
    payout: c.status === S.PAID ? {
      method: c.payoutMethod, methodLabel: correctionPayoutLabel(c.payoutMethod), reference: c.payoutReference || '',
      paidAt: c.paidAt || null, recordedByName: c.payoutRecordedByName || '', recordedAt: c.payoutRecordedAt || null,
    } : null,
    creditNoteNo: c.creditNoteNo || '',
    cancelledByName: c.cancelledByName || '',
    cancelledAt: c.cancelledAt || null,
    cancelReason: c.cancelReason || '',
    can: {
      approve: waiting && can.send(actor, amount) && !raisedBySelf(c, actor),
      reject: waiting && can.accounts(actor),
      pay: approved && can.send(actor, amount),
      cancel: (waiting && (can.accounts(actor) || idOf(c.raisedBy) === actorId(actor)))
        || (approved && can.accounts(actor)),
    },
  };
}

/** The order's corrections plus the server's figures for the form. */
function view(order, context, actor) {
  const { lines, remainingPaise } = lineCeilings(order, context);
  const fee = feeCeiling(order, context);
  const corrections = (order.priceCorrections || []).map((c) => shape(c, actor));
  const paidPaise = (order.priceCorrections || []).filter((c) => c.status === S.PAID)
    .reduce((sum, c) => sum + c.amountPaise, 0);
  const committedPaise = committedCorrectionsPaise(order);
  const open = CORRECTION_ELIGIBLE_ORDER_STATUSES.includes(order.status) && order.paymentStatus === 'paid';
  return {
    corrections,
    lines: lines.map((l) => ({
      lineId: l.lineId, name: l.name, units: l.units, paid: fromPaise(l.paidPaise), maxCorrection: fromPaise(l.ceilingPaise),
    })),
    // The order's delivery fees: charged, and what a fee correction can still be.
    deliveryFees: { charged: fromPaise(fee.chargedPaise), maxCorrection: fromPaise(fee.ceilingPaise) },
    summary: {
      orderTotal: Number(order.totalAmount) || 0,
      sentBack: fromPaise(paidPaise),
      toSend: fromPaise(committedPaise - paidPaise),
      stillRefundable: fromPaise(remainingPaise),
    },
    // Reasons for a product line; a delivery-fee correction takes `delivery_fee` (no line).
    reasons: LINE_CORRECTION_REASONS.map((value) => ({ value, label: CORRECTION_REASONS[value] })),
    payoutMethods: CORRECTION_PAYOUT_METHODS.map((value) => ({ value, label: correctionPayoutLabel(value) })),
    canRaise: can.raise(actor) && open && (order.priceCorrections || []).length < MAX_CORRECTIONS_PER_ORDER,
    // Delivery fee refunds: Accounts only (and the admin, as overseer).
    canRaiseFees: can.accounts(actor) && open && (order.priceCorrections || []).length < MAX_CORRECTIONS_PER_ORDER,
  };
}

const audit = (req, orderId, change, details) => auditLogger
  .logAction(req, 'UPDATE', 'Order', orderId, { change, ...details })
  .catch((err) => console.error(`[PriceCorrection] audit ${change} failed: ${err.message}`));

// ── The Payment row ──────────────────────────────────────────────────────────────────
async function inTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let out;
    // withTransaction re-runs the callback on a write conflict, so `out` is set per attempt.
    await session.withTransaction(async () => { out = await work(session); });
    return out;
  } finally {
    await session.endSession();
  }
}

/** The Payment row a correction on this order is counted on — none for an order paid in parts. */
const paymentRowOf = (order) => (order?.payment && !isSplitPaid(order) ? order.payment : null);

async function addToPaymentRow(paymentId, amountPaise, session) {
  const row = await paymentRepository.recordRefund(paymentId, fromPaise(amountPaise), PAYMENT_REASON, session);
  // Throwing aborts the transaction, so the mark is never left on without the $inc.
  if (!row) throw new Error(`Payment row ${paymentId} not found`);
}

/**
 * MONEY: count a PAID correction on the Payment row exactly once. The once-only mark and
 * the $inc are one transaction, so they land together or not at all, and calling this
 * again is always safe: the mark decides.
 *
 * @returns {Promise<boolean>} true when THIS call did the $inc
 */
async function settlePaymentRecord(order, correctionId, amountPaise) {
  const paymentId = paymentRowOf(order);
  if (!paymentId) return false;
  return inTransaction(async (session) => {
    if (!(await orderRepository.claimPriceCorrectionPaymentRecord(order._id, correctionId, session))) return false;
    await addToPaymentRow(paymentId, amountPaise, session);
    return true;
  });
}

function reportPaymentRecordFailure(orderId, correctionId, err) {
  console.error(`[PriceCorrection] order ${orderId} correction ${correctionId}: payment record failed — ${err.message}`);
  if (!process.env.SENTRY_DSN) return;
  Sentry.withScope((scope) => {
    scope.setContext('price_correction', { orderId: String(orderId), correctionId: String(correctionId), step: 'payment record' });
    scope.setTag('payment_action', 'price_correction');
    scope.setTag('severity', 'high');
    Sentry.captureException(err);
  });
}

/** A payout sent again: finish the Payment row if an earlier attempt could not. */
async function healPaymentRecord(order, c) {
  if (c.paymentIncremented === true || !paymentRowOf(order)) return [];
  try {
    await settlePaymentRecord(order, c._id, c.amountPaise);
    return [];
  } catch (err) {
    reportPaymentRecordFailure(order._id, c._id, err);
    return ['payment record'];
  }
}

// ── Actions ──────────────────────────────────────────────────────────────────────────

/** GET: the corrections on one order and what each line can still take. */
export async function listForOrder(actor, orderId) {
  if (!can.view(actor)) throw fail('You do not have access to price corrections.', 403);
  const order = await loadOrder(orderId);
  return view(order, await loadMoneyContext(order), actor);
}

/**
 * Ask for a correction. Idempotent on `clientKey`: the same form sent twice gives the
 * same record back (`created: false`).
 *
 * @returns {Promise<{ correction: object, created: boolean }>}
 */
export async function raise(actor, orderId, body = {}, req) {
  if (!can.raise(actor)) throw fail('Only the admin, Accounts or the Marketing head can ask for a price correction.', 403);

  const clientKey = String(body.clientKey ?? '');
  if (!CLIENT_KEY_PATTERN.test(clientKey)) throw fail('The form key is missing. Reload the page and try again.', 400);
  if (body.reason !== DELIVERY_FEE_REASON && !LINE_CORRECTION_REASONS.includes(body.reason)) throw fail('Choose a reason.', 400);
  // A delivery-fee correction is about the order's fees, never a product; every other
  // reason is about one product line.
  const forFees = body.reason === DELIVERY_FEE_REASON;
  const lineId = forFees ? '' : String(body.lineId ?? '');
  if (forFees && body.lineId) throw fail('A delivery fee refund is not for a product — leave the product empty.', 400);
  // Delivery fee refunds are created by Accounts (the admin may too, as overseer).
  if (forFees && !can.accounts(actor)) throw fail('Only Accounts can record a delivery fee refund.', 403);
  if (!forFees && !mongoose.Types.ObjectId.isValid(lineId)) throw fail('Choose the product this correction is for.', 400);
  const note = clean(body.note, MAX_CORRECTION_NOTE_CHARS);
  if (note.length < MIN_CORRECTION_NOTE_CHARS) throw fail('Add a short note saying what went wrong.', 400);
  const amountPaise = toPaise(body.amount);
  if (!Number.isFinite(amountPaise) || amountPaise < 100) throw fail('The amount must be at least ₹1.', 400);

  // Two attempts: the second only after someone else changed the list under us.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const order = await loadOrder(orderId);
    const existing = (order.priceCorrections || []).find((c) => c.clientKey === clientKey);
    if (existing) return { correction: shape(existing, actor), created: false };

    assertOpenOrder(order);
    const count = (order.priceCorrections || []).length;
    if (count >= MAX_CORRECTIONS_PER_ORDER) {
      throw fail(`An order can have at most ${MAX_CORRECTIONS_PER_ORDER} price corrections.`, 409);
    }
    const context = await loadMoneyContext(order);
    const line = forFees ? null : assertFits(order, context, lineId, amountPaise);
    if (forFees) assertFeeFits(order, context, amountPaise);
    const gstRate = forFees ? feeGstRate(order) : CORRECTION_GST_RATE;
    const split = gstSplitPaise(amountPaise, gstRate);
    const record = {
      _id: new mongoose.Types.ObjectId(),
      sequence: count + 1,
      clientKey,
      ...(forFees ? { lineName: 'Delivery fees' } : {
        lineId: new mongoose.Types.ObjectId(lineId),
        lineName: line.name,
        units: line.units,
      }),
      amountPaise,
      gstRate,
      taxablePaise: split.taxable,
      gstPaise: split.gst,
      reason: body.reason,
      note,
      status: S.AWAITING_APPROVAL,
      raisedBy: actor._id ?? actor.id,
      raisedByName: actor.name || '',
      raisedAt: new Date(),
    };
    const updated = await orderRepository.pushPriceCorrection(order._id, record, count);
    if (updated) {
      audit(req, order._id, 'price_correction_raised', {
        correctionId: String(record._id), lineId: lineId || null, amount: fromPaise(amountPaise), reason: body.reason,
      });
      return { correction: shape(findCorrection(updated, record._id), actor), created: true };
    }
  }
  throw fail(RACE, 409);
}

/** Accounts / admin: approve. From here the money is owed and counts against every other refund. */
export async function approve(actor, orderId, correctionId, body = {}, req) {
  if (!can.accounts(actor)) throw fail('Only Accounts or the admin can approve a price correction.', 403);
  const order = await loadOrder(orderId);
  const c = findCorrection(order, correctionId);
  if (!c) throw fail('Price correction not found.', 404);
  if (c.status === S.APPROVED || c.status === S.PAID) return { correction: shape(c, actor), changed: false };
  if (c.status !== S.AWAITING_APPROVAL) throw fail(`This correction was ${c.status} — it can no longer be approved.`, 409);
  if (raisedBySelf(c, actor)) throw fail(SELF_APPROVAL, 403);
  if (!can.send(actor, fromPaise(c.amountPaise))) throw fail(LIMIT_MESSAGE(), 403);

  assertOpenOrder(order);
  // Recomputed NOW: a cancellation, a return or another correction may have used the room since it was raised.
  assertCorrectionFits(order, await loadMoneyContext(order), c);

  const updated = await orderRepository.approvePriceCorrection(order._id, c._id, {
    refundSeq: order.refundSeq,
    userId: actor._id ?? actor.id,
    userName: actor.name || '',
    note: clean(body.note, MAX_CORRECTION_NOTE_CHARS),
  });
  if (!updated) {
    const fresh = findCorrection(await loadOrder(orderId), correctionId);
    if (fresh && (fresh.status === S.APPROVED || fresh.status === S.PAID)) return { correction: shape(fresh, actor), changed: false };
    throw fail(fresh?.status === S.AWAITING_APPROVAL ? REFUND_RACE : RACE, 409);
  }
  audit(req, order._id, 'price_correction_approved', { correctionId: String(c._id), amount: fromPaise(c.amountPaise) });
  return { correction: shape(findCorrection(updated, c._id), actor), changed: true };
}

/** Accounts / admin: send it back to whoever raised it, with a note. */
export async function reject(actor, orderId, correctionId, body = {}, req) {
  if (!can.accounts(actor)) throw fail('Only Accounts or the admin can reject a price correction.', 403);
  const note = clean(body.note, MAX_CORRECTION_NOTE_CHARS);
  if (note.length < MIN_CORRECTION_NOTE_CHARS) throw fail('Add a note saying why it is rejected.', 400);
  const updated = await orderRepository.movePriceCorrection(orderId, correctionId, [S.AWAITING_APPROVAL], {
    status: S.REJECTED,
    decidedBy: actor._id ?? actor.id,
    decidedByName: actor.name || '',
    decidedAt: new Date(),
    decisionNote: note,
  });
  if (!updated) throw await gone(orderId, correctionId, 'rejected');
  audit(req, orderId, 'price_correction_rejected', { correctionId: String(correctionId) });
  return { correction: shape(findCorrection(updated, correctionId), actor) };
}

/**
 * Withdraw a correction before any money moves: whoever raised it while it waits, and
 * Accounts / admin until it is paid. Frees the amount for other refunds again.
 */
export async function cancel(actor, orderId, correctionId, body = {}, req) {
  const order = await loadOrder(orderId);
  const c = findCorrection(order, correctionId);
  if (!c) throw fail('Price correction not found.', 404);
  if (c.status === S.PAID) throw fail('The money has already been sent — this correction can no longer be cancelled.', 409);
  if (c.status === S.CANCELLED || c.status === S.REJECTED) throw fail(`This correction is already ${c.status}.`, 409);
  if (!shape(c, actor).can.cancel) throw fail('You cannot cancel this price correction.', 403);
  const reason = clean(body.reason, MAX_CORRECTION_NOTE_CHARS);
  if (reason.length < MIN_CORRECTION_NOTE_CHARS) throw fail('Add a note saying why it is cancelled.', 400);
  // Leave only the state this person was allowed to cancel from.
  const updated = await orderRepository.movePriceCorrection(orderId, correctionId, [c.status], {
    status: S.CANCELLED,
    cancelledBy: actor._id ?? actor.id,
    cancelledByName: actor.name || '',
    cancelledAt: new Date(),
    cancelReason: reason,
  });
  if (!updated) throw await gone(orderId, correctionId, 'cancelled');
  audit(req, orderId, 'price_correction_cancelled', { correctionId: String(correctionId), from: c.status });
  return { correction: shape(findCorrection(updated, correctionId), actor) };
}

/**
 * Record that the money went back (bank transfer, UPI, cash, cheque) with its
 * reference. Sends nothing anywhere. Idempotent: the same reference recorded twice
 * gives the same record back (`changed: false`); a different one is refused.
 */
export async function pay(actor, orderId, correctionId, body = {}, req) {
  if (!can.accounts(actor)) throw fail('Only Accounts or the admin can record this payout.', 403);
  if (!CORRECTION_PAYOUT_METHODS.includes(body.method)) throw fail(`Choose how the money was sent (${CORRECTION_PAYOUT_METHODS.join(', ')}).`, 400);
  const reference = clean(body.reference, MAX_CORRECTION_REFERENCE_CHARS);
  if (!reference) throw fail('A reference (UTR, cheque or receipt number) is required.', 400);
  const viaRazorpay = body.method === CORRECTION_PAYOUT_RAZORPAY;
  if (viaRazorpay && !RAZORPAY_REFUND_ID_PATTERN.test(reference)) {
    throw fail('For a Razorpay refund, the reference is the Razorpay refund id (it starts with rfnd_).', 400);
  }
  const paidAt = body.paidAt ? new Date(body.paidAt) : new Date();
  if (payoutDateProblem(paidAt, null)) throw fail('The payout date is not valid, or is in the future.', 400);
  const creditNoteNo = clean(body.creditNoteNo, MAX_CREDIT_NOTE_CHARS);

  const order = await loadOrder(orderId);
  const c = findCorrection(order, correctionId);
  if (!c) throw fail('Price correction not found.', 404);
  const sameAgain = (rec) => rec.status === S.PAID && rec.payoutReference === reference && rec.payoutMethod === body.method;
  if (sameAgain(c)) return { correction: shape(c, actor), changed: false, warnings: await healPaymentRecord(order, c) };
  if (c.status !== S.APPROVED) {
    throw fail(c.status === S.PAID
      ? `This correction is already recorded as paid (reference ${c.payoutReference}).`
      : c.status === S.AWAITING_APPROVAL ? 'Approve this correction before recording the payout.'
        : `This correction was ${c.status} — there is nothing to pay.`, 409);
  }
  if (!can.send(actor, fromPaise(c.amountPaise))) throw fail(LIMIT_MESSAGE(), 403);
  // Money cannot have gone back before the order existed: a day before it is a typing
  // mistake. Compared by IST calendar day, so a payout dated the order's own day is fine.
  if (payoutDateProblem(paidAt, order.createdAt) === 'before_order') {
    throw fail('The payout date is before this order was placed. Check the date.', 400);
  }
  // One payout, one record: the same reference on another correction of this order is a second entry of the same money.
  const reused = (order.priceCorrections || []).find((o) => idOf(o._id) !== idOf(c._id)
    && o.status === S.PAID && String(o.payoutReference || '').toLowerCase() === reference.toLowerCase());
  if (reused) throw fail(`Reference ${reference} is already on correction ${reused.sequence} of this order.`, 409);
  // MONEY: a Razorpay refund id already recorded against this order (a cancellation, a
  // return, the whole-order refund) is money already counted — recording it here too
  // would count the same refund twice.
  if (viaRazorpay) {
    const others = { ...order.toObject?.() ?? order, priceCorrections: [] };
    const returns = await returnRequestRepository.find({ order: order._id }).select('refund').lean();
    if (knownGatewayRefundIds(others, returns).has(reference)) {
      throw fail(`Razorpay refund ${reference} is already recorded on this order (a cancellation, return or order refund).`, 409);
    }
  }

  const paidFields = {
    status: S.PAID,
    payoutMethod: body.method,
    payoutReference: reference,
    paidAt,
    payoutRecordedBy: actor._id ?? actor.id,
    payoutRecordedByName: actor.name || '',
    payoutRecordedAt: new Date(),
    ...(creditNoteNo ? { creditNoteNo } : {}),
  };
  const warnings = [];
  const paymentId = paymentRowOf(order);
  let updated = null;
  let recordAlone = !paymentId;
  if (paymentId) {
    try {
      // MONEY: the record, its once-only mark and the Payment row — together or not at all.
      updated = await inTransaction(async (session) => {
        const moved = await orderRepository.movePriceCorrection(
          orderId, correctionId, [S.APPROVED], { ...paidFields, paymentIncremented: true }, session,
        );
        if (moved) await addToPaymentRow(paymentId, c.amountPaise, session);
        return moved;
      });
    } catch (err) {
      // The money has already left the bank: record it regardless, and say the Payment
      // row is behind. Sending the same payout again finishes it (healPaymentRecord).
      reportPaymentRecordFailure(orderId, correctionId, err);
      warnings.push('payment record');
      recordAlone = true;
    }
  }
  if (recordAlone) updated = await orderRepository.movePriceCorrection(orderId, correctionId, [S.APPROVED], paidFields);
  if (!updated) {
    const freshOrder = await loadOrder(orderId);
    const fresh = findCorrection(freshOrder, correctionId);
    if (fresh && sameAgain(fresh)) {
      return { correction: shape(fresh, actor), changed: false, warnings: await healPaymentRecord(freshOrder, fresh) };
    }
    throw fail(RACE, 409);
  }

  // A paid correction can be the last rupee of the order going back (the rest already
  // refunded): the order's payment status follows the money. Idempotent, never throws.
  await syncOrderPaymentStatus(orderId);
  if (c.reason === PRODUCT_CHANGE_REASON) await refreshRoavPoints(orderId);
  audit(req, orderId, 'price_correction_paid', {
    correctionId: String(correctionId), amount: fromPaise(c.amountPaise), method: body.method, reference, paidAt,
  });
  return { correction: shape(findCorrection(updated, correctionId), actor), changed: true, warnings };
}

/**
 * The seller's points follow the lower price at once. The money is already recorded, so
 * a failure here never fails the payout: the points sweep does the same work later.
 */
async function refreshRoavPoints(orderId) {
  try {
    const { processOrderById } = await import('./incentives/ledgerService.js');
    await processOrderById(orderId);
  } catch (err) {
    console.error('[PriceCorrection] points refresh failed (ignored):', err.message);
    Sentry.captureException(err, { extra: { orderId: String(orderId) } });
  }
}

/** Why a compare-and-set found nothing: the record is missing, or it moved on. */
async function gone(orderId, correctionId, verb) {
  const order = await orderRepository.findById(orderId);
  if (!order) return fail('Order not found.', 404);
  const c = findCorrection(order, correctionId);
  if (!c) return fail('Price correction not found.', 404);
  return fail(`This correction is already ${c.status.replace('_', ' ')} — it cannot be ${verb}.`, 409);
}

/**
 * The Accounts queue: orders with a correction waiting for approval (`tab=approval`)
 * or approved and waiting for the money to be sent (`tab=to_pay`). Keyset on the order
 * id, newest first, bounded.
 */
export async function listQueue(actor, { tab = 'approval', cursor = null } = {}) {
  if (!can.accounts(actor)) throw fail('Only Accounts or the admin can see this list.', 403);
  const status = tab === 'to_pay' ? S.APPROVED : S.AWAITING_APPROVAL;
  const after = cursor && mongoose.Types.ObjectId.isValid(cursor) ? cursor : null;
  const orders = await orderRepository.findWithPriceCorrections([status], { after, limit: QUEUE_PAGE + 1 });
  const page = orders.slice(0, QUEUE_PAGE);
  return {
    rows: page.map((o) => ({
      orderId: String(o._id),
      orderTotal: Number(o.totalAmount) || 0,
      orderStatus: o.status,
      customerName: o.shippingAddress?.fullName || '',
      corrections: (o.priceCorrections || []).filter((c) => c.status === status).map((c) => shape(c, actor)),
    })),
    nextCursor: orders.length > QUEUE_PAGE ? String(page[page.length - 1]._id) : null,
  };
}

export default { can, listForOrder, raise, approve, reject, cancel, pay, listQueue };
